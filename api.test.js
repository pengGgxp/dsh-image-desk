import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import dns from 'node:dns';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { listModels, generate } from './api.js';

const config = { baseURL: 'https://provider.example/v1/', apiKey: 'fake-key-only', model: 'a', prompt: 'hello', size: '1024x1024', quality: 'high' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
function mock(t, ...responses) {
  const calls = [];
  t.mock.method(https, 'request', (url, options, cb) => {
    const req = new EventEmitter();
    req.end = body => {
      calls.push({ url: url.href, ...options, body });
      const { data, status = 200, headers = {}, error } = responses.shift();
      if (error) return req.emit('error', error);
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify({ data }));
      cb(Object.assign(Readable.from([bytes]), { statusCode: status, headers }));
    };
    return req;
  });
  return calls;
}
test('GET models, remove duplicates and malformed entries', async t => {
  const calls = mock(t, { data: [{ id: 'a' }, null, { id: 'b' }, { id: 'a' }] });
  assert.deepEqual(await listModels(config), ['a','b']);
  assert.equal(calls[0].url, 'https://provider.example/v1/models');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers.Authorization, `Bearer ${config.apiKey}`);
});
test('POST one image and decode b64_json', async t => {
  const calls = mock(t, { data: [{ b64_json: png.toString('base64') }] });
  assert.deepEqual(await generate(config), { bytes: png, mimeType: 'image/png' });
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://provider.example/v1/images/generations');
  assert.deepEqual(JSON.parse(calls[0].body), { model: 'a', prompt: 'hello', size: '1024x1024', quality: 'high', n: 1 });
});
test('CDN download without credentials, guarded DNS on both requests', async t => {
  const url = 'https://cdn.example/image?token=test';
  const calls = mock(t, { data: [{ url }] }, { data: png });
  assert.deepEqual(await generate(config), { bytes: png, mimeType: 'image/png' });
  assert.equal(calls[1].url, url);
  assert.ok(!JSON.stringify(calls[1]).includes(config.apiKey));
  t.mock.method(dns, 'lookup', (_, opts, done) => done(null, [{ address: '8.8.8.8' }, { address: '10.0.0.1' }]));
  for (const call of calls) {
    assert.equal(call.agent, false);
    call.lookup('cdn.example', { all: true }, err => assert.match(err.message, /公网/));
  }
});
test('reject unsafe URLs before connecting', async t => {
  const calls = mock(t, { data: [{ url: 'https://169.254.169.254/' }] });
  for (const baseURL of ['http://example.org', 'https://127.1', 'https://[::ffff:127.0.0.1]', 'https://[fc00::1]', 'https://user:pw@example.org', 'https://192.168.1.1']) {
    await assert.rejects(listModels({ ...config, baseURL }), /公网/);
  }
  await assert.rejects(generate(config), /公网/);
  assert.equal(calls.length, 1);
});
test('block redirect, oversized response, spoofed image, sensitive errors', async t => {
  const calls = mock(t, { status: 302, headers: { location: 'https://cdn.example' } },
    { headers: { 'content-length': '999999999' } }, { data: [{ b64_json: 'YWJj' }] },
    { status: 401, data: config.apiKey }, { error: Error(config.apiKey) });
  await assert.rejects(listModels(config), /重定向/);
  await assert.rejects(listModels(config), /大小限制/);
  await assert.rejects(generate(config), /有效/);
  for (let i = 0; i < 2; i++) await assert.rejects(listModels(config), err => !err.stack.includes(config.apiKey));
  assert.equal(calls.length, 5);
});
test('abort before request does not disclose custom reason', async t => {
  const calls = mock(t);
  await assert.rejects(generate({ ...config, signal: AbortSignal.abort(Error(config.apiKey)) }), { name: 'AbortError', message: '请求已取消。' });
  assert.equal(calls.length, 0);
});
