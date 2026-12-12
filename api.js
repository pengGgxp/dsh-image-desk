import https from 'node:https';
import dns from 'node:dns';
import { BlockList, isIP } from 'node:net';

const MiB = 1024 * 1024;
const imageLimit = 32 * MiB;
class ApiError extends Error {}
const blocked = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3', '168.63.129.16/32',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [ip, prefix] = cidr.split('/');
  blocked.addSubnet(ip, Number(prefix), ip.includes(':') ? 'ipv6' : 'ipv4');
}
function publicIP(ip) {
  if (isIP(ip) === 4) return !blocked.check(ip);
  return isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !ip.includes('%') && !blocked.check(ip, 'ipv6');
}
const unsafe = () => new ApiError('仅允许公网 HTTPS 地址。');
// Validate the very addresses handed to the socket, not a separate DNS preflight.
function lookup(host, options, done) {
  dns.lookup(host, { all: true }, (error, records) => {
    if (error) return done(error);
    if (!records.length || records.some(r => !publicIP(r.address))) return done(unsafe());
    if (options.all) return done(null, records);
    done(null, records[0].address, records[0].family);
  });
}
function endpoint(value, route) {
  let url;
  try { url = new URL(value); } catch { throw unsafe(); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      (isIP(host) ? !publicIP(host) : !host.includes('.') || /\.(localhost|internal|local)\.?$/i.test(host))) throw unsafe();
  if (route) {
    if (url.search) throw unsafe();
    url.pathname = (url.pathname.replace(/\/+$/, '') || '/v1') + '/' + route;
  }
  return url;
}
function request(url, signal, limit, key, body) {
  const headers = key ? { Authorization: `Bearer ${key}`, Accept: 'application/json' } : { Accept: 'image/*' };
  if (body) headers['Content-Type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: body ? 'POST' : 'GET', headers, signal, lookup, agent: false, rejectUnauthorized: true,
    }, res => {
      const status = res.statusCode;
      const stop = message => { reject(new ApiError(message)); res.destroy(); };
      res.on('error', reject);
      if (status >= 300 && status < 400) return stop('出于安全考虑，已阻止重定向。');
      if (status < 200 || status >= 300) {
        const hint = !key ? '图片下载失败，请先检查服务商记录。' : ({
          400: '请检查模型、尺寸和质量参数。', 401: '请检查 API Key 是否正确或已过期。',
          402: '请检查服务商余额。', 403: '请检查密钥权限。',
          404: '请检查 Base URL 和服务商的接口支持。', 429: '已达到限额或调用频率限制。',
        })[status] || '服务暂时不可用。';
        return stop(`请求失败（HTTP ${status}）。${hint}`);
      }
      const tooLarge = '响应超过大小限制。';
      if (Number(res.headers['content-length']) > limit) return stop(tooLarge);
      let length = 0;
      const chunks = [];
      res.on('data', chunk => {
        length += chunk.length;
        if (length > limit) return stop(tooLarge);
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function run({ baseURL, apiKey, signal }, route, payload, consume) {
  const timeout = AbortSignal.timeout(payload ? 180000 : 20000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    combined.throwIfAborted();
    if (typeof apiKey !== 'string' || !/^[!-~]+$/.test(apiKey)) throw new ApiError('请检查 API Key。');
    const url = endpoint(baseURL, route);
    const raw = await request(url, combined, payload ? 44 * MiB : 4 * MiB, apiKey, JSON.stringify(payload));
    let data;
    try { data = JSON.parse(raw.toString()).data; } catch { /* never echo upstream content */ }
    if (!Array.isArray(data)) throw new ApiError('接口响应格式不正确。');
    return await consume(data, combined);
  } catch (err) {
    if (combined.aborted) {
      if (timeout.aborted) throw new ApiError(payload ? '生图超时，服务商可能已受理。请先核对记录，避免重复扣费。' : '获取模型超时，请检查网络后重新拉取。');
      throw new DOMException('请求已取消。', 'AbortError');
    }
    if (err instanceof ApiError) throw err;
    throw new ApiError('无法连接服务，请检查网络和接口地址。');
  }
}
export async function listModels({ baseURL, apiKey, signal }) {
  return run({ baseURL, apiKey, signal }, 'models', undefined, data =>
    [...new Set(data.map(item => item?.id).filter(id => typeof id === 'string' && id.trim() && !id.includes(apiKey)))]);
}
function image(bytes) {
  if (bytes.length > imageLimit) throw new ApiError('图片超过大小限制。');
  const head = bytes.subarray(0, 12).toString('hex');
  if (head.startsWith('89504e470d0a1a0a')) return { bytes, mimeType: 'image/png' };
  if (head.startsWith('ffd8ff')) return { bytes, mimeType: 'image/jpeg' };
  if (/^52494646.{8}57454250$/.test(head)) return { bytes, mimeType: 'image/webp' };
  throw new ApiError('未收到有效的 PNG、JPEG 或 WebP 图片。');
}
export async function generate({ baseURL, apiKey, model, prompt, size, quality, signal }) {
  const payload = { model, prompt, n: 1, size, quality };
  return run({ baseURL, apiKey, signal }, 'images/generations', payload, async ([item], combined) => {
    const encoded = item?.b64_json;
    if (typeof encoded === 'string' && encoded && !/[^A-Za-z0-9+/=]/.test(encoded)) {
      const bytes = Buffer.from(encoded, 'base64');
      if (bytes.toString('base64') === encoded) return image(bytes);
    }
    if (typeof item?.url === 'string' && !item.url.includes(apiKey)) {
      return image(await request(endpoint(item.url), combined, imageLimit));
    }
    throw new ApiError('接口未返回可用图片。');
  });
}
