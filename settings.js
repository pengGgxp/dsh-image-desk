
const record = 'image-desk/connection'
export class SettingsError extends Error {}
function check(condition, message) {
  if (!condition) throw new SettingsError(message)
}
function address(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  const error = '请填写有效的 HTTPS API 地址，不含账号、查询参数或片段。'
  check(raw.length <= 2048 && /^https:\/\//i.test(raw) && !/[?#\\\s]/.test(raw) && URL.canParse(raw), error)
  const url = new URL(raw)
  check(!url.username && !url.password && url.hostname, error)
  return url.href.replace(/\/+$/, '')
}
function ids(values, key) {
  check(Array.isArray(values) && values.length <= 10000 && values.every(id =>
    typeof id === 'string' && /^[^\s\x00-\x1f\x7f]{1,512}$/u.test(id) && !id.includes(key)), '模型列表无效。')
  return [...new Set(values)]
}
async function stored(operation) {
  try { return await operation() } catch (e) {
    if (e instanceof SettingsError) throw e
    throw new SettingsError('无法读写 DSH 凭据，请检查凭据存储。')
  }
}

export function createSettings(credentials, listModels) {
  function state(row) {
    if (!row) return { baseURL: '', models: [], model: '', available: [] }
    check(row.kind === 'grant' && row.payload?.baseURL, '凭据记录格式无效。')
    return row.payload
  }
  async function read() { return state(await stored(() => credentials.readRecord(record))) }
  function visible({ baseURL, models, model, available }, key) {
    return { baseURL, hasKey: Boolean(key), models, model, available }
  }
  function candidate(input, current) {
    const baseURL = address(input?.baseURL)
    const same = baseURL === current.baseURL
    const provided = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    const apiKey = provided || (same && current.apiKey)
    check(apiKey && /^[!-~]{1,8192}$/.test(apiKey), '请为该地址填写有效的 API 密钥。')
    return { baseURL, apiKey }
  }
  return {
    async get() {
      const current = await read()
      return visible(current, current.apiKey)
    },
    async list(input) {
      const current = await read()
      const { baseURL, apiKey } = candidate(input, current)
      let models
      try { models = await listModels({ baseURL, apiKey }) } catch (error) {
        const status = String(error?.message).match(/\b(?:401|403|404|429|5\d\d)\b/)?.[0]
        const hint = ({401:'检查密钥是否有效。',403:'请检查密钥权限。',404:'检查接口地址是否包含正确的版本路径。',429:'请求受限，请稍后再试。'})[status]
        throw new SettingsError(`拉取模型失败${status ? `（${status}）` : ''}，${hint || '请检查地址、密钥和网络。'}`)
      }
      return { models: ids(models, apiKey) }
    },
    async save(input) {
      const updated = await stored(() => credentials.modifyRecord(record, async row => {
        const current = state(row)
        const { baseURL, apiKey } = candidate(input, current)
        const models = ids(input.models, apiKey)
        check(models.length && models.includes(input.model), '请勾选至少一个模型并从中选择默认模型。')
        const available = [...new Set([...ids(input.available ?? models, apiKey), ...models])]
        const payload = { baseURL, models, model: input.model, available }
        payload.apiKey = apiKey
        return { kind: 'grant', payload }
      }))
      return visible(state(updated), true)
    },
    async selection() {
      const { models, model } = await read()
      return { models, model }
    },
    async snapshot() {
      const current = await read()
      const { baseURL, apiKey } = candidate({ baseURL: current.baseURL }, current)
      const models = ids(current.models, apiKey)
      check(models.includes(current.model), '请先设置默认生图模型。')
      return { baseURL, apiKey, models, model: current.model }
    },
  }
}
