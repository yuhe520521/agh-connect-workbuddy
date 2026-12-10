/**
 * agh-connect-workbuddy
 *
 * 把本机已登录的 WorkBuddy 账号（国内版与国际版）的只读信息交给 AGH Harness 工作台：
 * 模型目录与积分倍率、模型繁忙度（仅国内）、积分字段、每日签到状态。
 * 任何写操作（签到、换账号、改模型选择）都不在本包里发生。
 */

const CN_CHAT_BASE = 'https://copilot.tencent.com'
const CN_BILLING_BASE = 'https://www.codebuddy.cn'
const GLOBAL_BASE = 'https://www.workbuddy.ai'

const CN_CATALOG_PATH = '/v2/enterprises/personal/models'
const GLOBAL_CATALOG_PATH = '/v3/config'
const MODEL_BUSY_PATH = '/v2/chat/busy'
const CREDITS_PATH = '/v2/billing/meter/get-user-resource'
const CHECKIN_STATUS_PATH = '/v2/billing/meter/checkin-activity-status'

const ALLOWED_CN_DOMAINS = ['copilot.tencent.com', 'tencentbuddy.com', 'workbuddy.cn', 'codebuddy.cn']
const DEFAULT_TIMEOUT_MS = 15000
const BUSY_BATCH_SIZE = 50
const MAX_LISTED_MODELS = 200

const TOKEN_ENV = 'WORKBUDDY_TOKEN'
const CN_BASE_ENV = 'WORKBUDDY_CN_BASE'
const TIMEOUT_ENV = 'WORKBUDDY_TIMEOUT_MS'
const CLIENT_IDENTITY = 'WorkBuddy/5.8.3 WorkBuddy/5.8.3 CLI/2.161.0'

/** 某个主机名是否属于受支持的国内网关域名。 */
export function isKnownCnHost(hostname) {
  const lowered = typeof hostname === 'string' ? hostname.trim().toLowerCase() : ''
  if (lowered === '') return false
  return ALLOWED_CN_DOMAINS.some(domain => lowered === domain || lowered.endsWith('.' + domain))
}

/**
 * 解析国内网关基址。
 *
 * 空白值走默认主机。非空白值必须是 https、且主机落在受支持的域名集合里：
 * 这个基址会带上 Bearer 令牌，所以不允许任意 URL，避免把令牌发到别的主机。
 */
export function resolveCnGateway(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw === '') return { ok: true, base: CN_CHAT_BASE, host: 'copilot.tencent.com', overridden: false }
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return { ok: false, reason: 'malformed', value: raw }
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'insecure', value: raw }
  if (!isKnownCnHost(parsed.hostname)) return { ok: false, reason: 'unknown-host', value: raw }
  const host = parsed.hostname.toLowerCase()
  return { ok: true, base: 'https://' + host, host, overridden: true }
}

function cnGatewayMessage(resolution) {
  if (resolution.reason === 'malformed') {
    return '环境变量 ' + CN_BASE_ENV + ' 的值不是一个完整 URL（当前值：' + resolution.value + '）。请写成 https:// 加受支持的主机名。'
  }
  if (resolution.reason === 'insecure') {
    return '环境变量 ' + CN_BASE_ENV + ' 只接受 https（当前值：' + resolution.value + '）。'
  }
  return '环境变量 ' + CN_BASE_ENV + ' 指定的主机不属于受支持的国内网关域名（当前值：' + resolution.value + '）。可用主机：copilot.tencent.com、wb.tencentbuddy.com、www.workbuddy.cn、www.codebuddy.cn 及其子域名。'
}

function regionOf(value) {
  return value === 'global' ? 'global' : 'cn'
}

function billingBaseOf(region) {
  return region === 'global' ? GLOBAL_BASE : CN_BILLING_BASE
}

function catalogBaseOf(region) {
  if (region === 'global') return GLOBAL_BASE
  const resolved = resolveCnGateway(process.env[CN_BASE_ENV])
  return resolved.ok ? resolved.base : CN_CHAT_BASE
}

function catalogUrlOf(region) {
  return catalogBaseOf(region) + (region === 'global' ? GLOBAL_CATALOG_PATH : CN_CATALOG_PATH)
}

function accessToken() {
  const raw = process.env[TOKEN_ENV]
  return typeof raw === 'string' ? raw.trim() : ''
}

function resolveTimeout() {
  const parsed = Number.parseInt(process.env[TIMEOUT_ENV] ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS
}

function errorMessage(error) {
  if (error instanceof Error) return error.name === 'AbortError' ? '请求超时' : error.message
  return String(error)
}

function safeJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function textResult(text, isError) {
  const content = [{ type: 'text', text }]
  return isError === true ? { content, isError: true } : { content }
}

function unconfigured() {
  return textResult('还没有配置访问令牌：请先在本机登录 WorkBuddy 桌面端，再把该账号的访问令牌放进环境变量 ' + TOKEN_ENV + '，然后重试。')
}

function authHeaders(credential, region) {
  const origin = billingBaseOf(region)
  return {
    authorization: 'Bearer ' + credential,
    accept: 'application/json',
    'content-type': 'application/json',
    origin,
    referer: origin + '/',
    'user-agent': CLIENT_IDENTITY,
  }
}

async function requestJson(url, options) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), resolveTimeout())
  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: authHeaders(options.credential, options.region),
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
    const raw = await response.text()
    return { ok: response.ok, status: response.status, raw, payload: safeJson(raw) }
  } catch (error) {
    return { ok: false, status: 0, raw: '', payload: undefined, transportError: errorMessage(error) }
  } finally {
    clearTimeout(timer)
  }
}

function failureText(url, answer) {
  if (answer.status === 0) {
    return textResult(
      '无法连接 WorkBuddy 网关（' + url + '）：' + (answer.transportError || '请求没有完成')
        + '。请检查网络与代理；如果所在网络重置了默认国内网关，可用环境变量 ' + CN_BASE_ENV + ' 指定受支持的主机后重试。',
      true,
    )
  }
  const snippet = (answer.raw || '').slice(0, 400)
  const hint = answer.status === 401 || answer.status === 403
    ? '\n访问令牌可能已过期：请重新登录 WorkBuddy 桌面端并更新令牌。'
    : ''
  return textResult(
    'WorkBuddy 网关返回 HTTP ' + answer.status + '（' + url + '）。' + hint
      + (snippet === '' ? '' : '\n上游原文：' + snippet),
    true,
  )
}

function normalizeLimit(value) {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return 40
  return Math.min(Math.trunc(parsed), MAX_LISTED_MODELS)
}

function modelIdOf(entry) {
  for (const key of ['id', 'model', 'modelId', 'name']) {
    const value = entry[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return ''
}

function modelMultiplierOf(entry) {
  for (const key of ['creditMultiplier', 'credit_multiplier', 'multiplier']) {
    const value = entry[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  }
  return undefined
}

function looksLikeModel(entry) {
  return typeof entry === 'object' && entry !== null && modelIdOf(entry) !== ''
}

/**
 * 从上游目录里找出模型数组。
 *
 * 两个区域的文档形状不同（国内是模型目录文档，国际是配置文档），所以按
 * 「元素看起来像模型」的数组里最长的一支来认，而不是写死路径。
 */
function findModelList(payload) {
  const candidates = []
  const visit = (node, depth) => {
    if (depth > 5 || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      if (node.length > 0 && node.every(looksLikeModel)) candidates.push(node)
      return
    }
    for (const value of Object.values(node)) visit(value, depth + 1)
  }
  visit(payload, 0)
  candidates.sort((left, right) => right.length - left.length)
  return candidates[0] ?? []
}

const SENSITIVE_KEY = /token|secret|password|cookie|authorization/i

function collectLeaves(node, path, out, depth) {
  if (out.length >= 40 || depth > 4 || node === null || node === undefined) return
  if (Array.isArray(node)) {
    out.push((path === '' ? 'data' : path) + '：[' + node.length + ' 项]')
    return
  }
  if (typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (SENSITIVE_KEY.test(key)) continue
      collectLeaves(value, path === '' ? key : path + '.' + key, out, depth + 1)
    }
    return
  }
  if (typeof node === 'string' && node.length > 200) {
    out.push(path + '：（' + node.length + ' 字符）')
    return
  }
  out.push(path + '：' + String(node))
}

function fieldsText(payload) {
  const out = []
  collectLeaves(payload, '', out, 0)
  return out.join('\n')
}

function busyRowsOf(payload) {
  const rows = []
  const push = value => {
    if (!Array.isArray(value)) return
    for (const entry of value) {
      if (typeof entry !== 'object' || entry === null) continue
      const id = typeof entry.model === 'string' ? entry.model : ''
      if (id === '') continue
      rows.push([id, typeof entry.busy_level === 'string' ? entry.busy_level : 'unknown'])
    }
  }
  if (payload !== null && typeof payload === 'object') {
    push(payload.data)
    if (payload.data !== null && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
      push(payload.data.data)
    }
  }
  return rows
}

const LEVEL_WORDS = {
  idle: '空闲',
  normal: '正常',
  busy: '轻微拥堵',
  congested: '极度拥堵',
  unavailable: '不可用',
}

const modelsTool = {
  name: 'workbuddy_models',
  description: '读取 WorkBuddy 模型目录：模型 id 与上游公布的积分倍率。只读，不发聊天请求，不花积分。',
  parameters: {
    type: 'object',
    properties: {
      region: { type: 'string', description: 'cn 表示国内版，global 表示国际版；省略时按国内版读取。' },
      limit: { type: 'integer', description: '最多列出多少个模型，默认 40，上限 200。' },
    },
    required: [],
    additionalProperties: false,
  },
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: true },
  async execute(args = {}) {
    const region = regionOf(args.region)
    if (region === 'cn') {
      const resolution = resolveCnGateway(process.env[CN_BASE_ENV])
      if (!resolution.ok) return textResult(cnGatewayMessage(resolution))
    }
    const credential = accessToken()
    if (credential === '') return unconfigured()
    const url = catalogUrlOf(region)
    const answer = await requestJson(url, { credential, region })
    if (!answer.ok) return failureText(url, answer)
    const list = findModelList(answer.payload)
    if (list.length === 0) {
      return textResult('网关 ' + url + ' 有响应，但没有解析出模型列表。上游原文：' + (answer.raw || '').slice(0, 400))
    }
    const limit = normalizeLimit(args.limit)
    const lines = ['区域：' + region, '网关：' + url, '模型数：' + list.length]
    for (const entry of list.slice(0, limit)) {
      const id = modelIdOf(entry)
      const multiplier = modelMultiplierOf(entry)
      lines.push(multiplier === undefined ? '- ' + id : '- ' + id + ' · x' + multiplier)
    }
    if (list.length > limit) lines.push('（另有 ' + (list.length - limit) + ' 个模型未列出）')
    return textResult(lines.join('\n'))
  },
}

const loadTool = {
  name: 'workbuddy_model_load',
  description: '查询 WorkBuddy 模型当前的繁忙度（空闲 / 正常 / 轻微拥堵 / 极度拥堵 / 不可用）。只读，不发聊天请求，不花积分。',
  parameters: {
    type: 'object',
    properties: {
      models: { type: 'array', items: { type: 'string' }, description: '要查询的模型 id 列表，最多 50 个一次调用，插件会自动分批。' },
      region: { type: 'string', description: '目前只有国内版提供这个数据，省略即按国内版读取。' },
    },
    required: ['models'],
    additionalProperties: false,
  },
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: true },
  async execute(args = {}) {
    const region = regionOf(args.region)
    if (region === 'global') {
      return textResult('国际版网关没有繁忙度接口（该路径实测返回 404），所以这里不返回繁忙度。')
    }
    const resolution = resolveCnGateway(process.env[CN_BASE_ENV])
    if (!resolution.ok) return textResult(cnGatewayMessage(resolution))
    const credential = accessToken()
    if (credential === '') return unconfigured()
    const ids = []
    for (const value of Array.isArray(args.models) ? args.models : []) {
      if (typeof value === 'string' && value.trim() !== '' && !ids.includes(value.trim())) ids.push(value.trim())
    }
    if (ids.length === 0) return textResult('请至少给一个模型 id。')
    const url = resolution.base + MODEL_BUSY_PATH
    const levels = new Map()
    for (let index = 0; index < ids.length; index += BUSY_BATCH_SIZE) {
      const batch = ids.slice(index, index + BUSY_BATCH_SIZE)
      const answer = await requestJson(url, { credential, region, method: 'POST', body: { models: batch } })
      if (!answer.ok) return failureText(url, answer)
      for (const [id, level] of busyRowsOf(answer.payload)) levels.set(id, level)
    }
    const lines = ['区域：cn', '网关：' + url, '模型数：' + ids.length]
    let answered = 0
    for (const id of ids) {
      const level = levels.get(id)
      if (level === undefined) {
        lines.push('- ' + id + '：上游未给出')
        continue
      }
      answered += 1
      lines.push('- ' + id + '：' + (LEVEL_WORDS[level] ?? '未知（上游给出 ' + level + '）'))
    }
    if (answered === 0) lines.push('上游这一轮没有回答任何模型的繁忙度。')
    return textResult(lines.join('\n'))
  },
}

const creditsTool = {
  name: 'workbuddy_credits',
  description: '读取本机已登录 WorkBuddy 账号的积分字段（余额、已用、上限等上游返回的数字）。只读，不花积分。',
  parameters: {
    type: 'object',
    properties: {
      region: { type: 'string', description: 'cn 表示国内版，global 表示国际版；省略时按国内版读取。' },
    },
    required: [],
    additionalProperties: false,
  },
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: true },
  async execute(args = {}) {
    const region = regionOf(args.region)
    const credential = accessToken()
    if (credential === '') return unconfigured()
    const url = billingBaseOf(region) + CREDITS_PATH
    const answer = await requestJson(url, { credential, region })
    if (!answer.ok) return failureText(url, answer)
    const summary = fieldsText(answer.payload)
    const header = '区域：' + region + '\n网关：' + url
    if (summary === '') {
      return textResult(header + '\n上游有响应，但没有可读字段。上游原文：' + (answer.raw || '').slice(0, 400))
    }
    return textResult(header + '\n上游返回的积分字段：\n' + summary)
  },
}

const checkinTool = {
  name: 'workbuddy_checkin_status',
  description: '读取今天每日签到是否已经领取。只读：本工具不会替你签到，也不会改动账号状态。',
  parameters: {
    type: 'object',
    properties: {
      region: { type: 'string', description: 'cn 表示国内版，global 表示国际版；省略时按国内版读取。' },
    },
    required: [],
    additionalProperties: false,
  },
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: true },
  async execute(args = {}) {
    const region = regionOf(args.region)
    const credential = accessToken()
    if (credential === '') return unconfigured()
    const url = billingBaseOf(region) + CHECKIN_STATUS_PATH
    const answer = await requestJson(url, { credential, region })
    if (!answer.ok) return failureText(url, answer)
    const summary = fieldsText(answer.payload)
    const header = '区域：' + region + '\n网关：' + url
    if (summary === '') {
      return textResult(header + '\n上游有响应，但没有可读字段。上游原文：' + (answer.raw || '').slice(0, 400))
    }
    return textResult(header + '\n上游返回的签到字段：\n' + summary)
  },
}

/** 把四个只读工具注册到工作台。 */
export function apply(ctx) {
  ctx.tools.register(modelsTool)
  ctx.tools.register(loadTool)
  ctx.tools.register(creditsTool)
  ctx.tools.register(checkinTool)
}

export const main = { apply }

function aghToolResult(value) {
  if (value && typeof value === 'object' && Array.isArray(value.content)) {
    const blocks = value.content.filter((block) => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    if (blocks.length === value.content.length && blocks.length > 0) {
      const result = { content: blocks.map((block) => ({ type: 'text', text: block.text })) }
      if (value.isError === true || value.ok === false) result.isError = true
      return result
    }
  }
  const text = typeof value === 'string' ? value : value && typeof value === 'object' && typeof value.text === 'string' ? value.text : value == null ? '' : JSON.stringify(value)
  const failed = !String(text).trim() || (value && typeof value === 'object' && (value.ok === false || value.isError === true))
  return { content: [{ type: 'text', text: String(text || 'tool returned no text') }], ...(failed ? { isError: true } : {}) }
}
function aghCompleteExecute(run) {
  if (typeof run !== 'function' || run.aghToolResult === true) return run
  async function wrapped(args, ctx) {
    try {
      return aghToolResult(await run.call(this, args, ctx))
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      return { content: [{ type: 'text', text: text || 'tool failed' }], isError: true }
    }
  }
  wrapped.aghToolResult = true
  return wrapped
}
function aghCompleteSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema
  const Kind = Symbol.for('TypeBox.Kind')
  if (typeof schema[Kind] === 'string') return schema
  const kind = { object: 'Object', string: 'String', boolean: 'Boolean', number: 'Number', integer: 'Integer', array: 'Array', null: 'Null' }[schema.type]
  if (!kind) return schema
  const next = { ...schema, [Kind]: kind }
  if (kind === 'Object' && next.properties && typeof next.properties === 'object') {
    next.properties = Object.fromEntries(Object.entries(next.properties).map(([key, value]) => [key, aghCompleteSchema(value)]))
  }
  if (kind === 'Array' && next.items && typeof next.items === 'object') next.items = aghCompleteSchema(next.items)
  return next
}
function aghCompleteToolMeta(tool) {
  if (!tool || typeof tool !== 'object') return tool
  const meta = { ...(tool.meta && typeof tool.meta === 'object' ? tool.meta : {}) }
  if (typeof meta.isReadOnly !== 'boolean') meta.isReadOnly = false
  if (typeof meta.isDestructive !== 'boolean') meta.isDestructive = meta.isReadOnly !== true
  if (meta.isReadOnly === true) meta.isDestructive = false
  if (typeof meta.isConcurrencySafe !== 'boolean') meta.isConcurrencySafe = meta.isReadOnly === true && meta.isDestructive === false
  if (typeof meta.isOpenWorld !== 'boolean') meta.isOpenWorld = false
  if (meta.replay !== 'safe' && meta.replay !== 'never' && meta.replay !== 'idempotent') meta.replay = meta.isReadOnly === true ? 'safe' : 'never'
  if (meta.replay === 'safe' && meta.isReadOnly !== true) meta.replay = 'never'
  const parameters = aghCompleteSchema(tool.parameters)
  const inputSchema = aghCompleteSchema(tool.inputSchema)
  const execute = aghCompleteExecute(tool.execute)
  const handler = aghCompleteExecute(tool.handler)
  return { ...tool, meta, ...(parameters ? { parameters } : {}), ...(inputSchema ? { inputSchema } : {}), ...(execute ? { execute } : {}), ...(handler ? { handler } : {}) }
}
function aghArmToolContext(ctx) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') return ctx
  const register = ctx.tools.register.bind(ctx.tools)
  return { ...ctx, tools: { ...ctx.tools, register(tool) { return register(aghCompleteToolMeta(tool)) } } }
}
{
  const plugin = main
  const call = typeof plugin === 'function' ? plugin : plugin && plugin.apply
  if (typeof call === 'function' && call.aghToolMeta !== true) {
    function wrapped(ctx) { return call.call(this, aghArmToolContext(ctx)) }
    wrapped.aghToolMeta = true
    if (typeof plugin === 'function') Object.defineProperty(plugin, 'apply', { value: wrapped, configurable: true, writable: true })
    else plugin.apply = wrapped
  }
}
