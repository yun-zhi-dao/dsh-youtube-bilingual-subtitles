const DEFAULTS = Object.freeze({
  enabled: true,
  endpoint: 'http://127.0.0.1:3080',
  targetLanguage: 'zh-CN',
  showSource: true,
  fontScale: 1,
})

const ALLOWED_LANGUAGES = new Set(['zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de'])
const TOKEN_KEY = 'dshCaptionBridgeToken'
let memoryToken = null

function senderAllowed(sender) {
  if (sender.id !== chrome.runtime.id) return false
  if (sender.url == null) return true
  return sender.url.startsWith('https://www.youtube.com/')
    || sender.url.startsWith(`chrome-extension://${chrome.runtime.id}/`)
}

function normalizedEndpoint(value) {
  const url = new URL(typeof value === 'string' ? value : DEFAULTS.endpoint)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw new Error('Harness 地址必须是 http://127.0.0.1:端口')
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Harness 地址不能包含路径、查询参数或片段')
  }
  return url.origin
}

async function settings() {
  const stored = await chrome.storage.local.get(DEFAULTS)
  return {
    enabled: stored.enabled !== false,
    endpoint: normalizedEndpoint(stored.endpoint),
    targetLanguage: ALLOWED_LANGUAGES.has(stored.targetLanguage) ? stored.targetLanguage : DEFAULTS.targetLanguage,
    showSource: stored.showSource !== false,
    fontScale: Math.min(1.5, Math.max(0.75, Number(stored.fontScale) || 1)),
  }
}

async function sessionGet(key) {
  if (chrome.storage.session == null) return undefined
  const value = await chrome.storage.session.get(key)
  return value[key]
}

async function sessionSet(key, value) {
  if (chrome.storage.session != null) await chrome.storage.session.set({ [key]: value })
}

async function tokenFor(endpoint, force = false) {
  const key = `${TOKEN_KEY}:${endpoint}`
  if (!force) {
    const stored = await sessionGet(key)
    if (typeof stored === 'string' && stored.length > 20) return stored
    if (typeof memoryToken === 'string') return memoryToken
  }
  const response = await fetch(`${endpoint}/youtube-bilingual/v1/pair`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(3_000),
  })
  if (!response.ok) {
    if (response.status === 403) throw new Error('扩展身份校验失败；请使用同一 Release 中的插件包与 Chrome 扩展')
    throw new Error(`Harness 配对失败（HTTP ${response.status}）`)
  }
  const payload = await response.json()
  if (typeof payload.token !== 'string' || payload.token.length < 20) throw new Error('Harness 返回了无效配对令牌')
  memoryToken = payload.token
  await sessionSet(key, payload.token)
  return payload.token
}

async function bridgeFetch(path, init = {}, retry = true) {
  const current = await settings()
  const token = await tokenFor(current.endpoint)
  const response = await fetch(`${current.endpoint}/youtube-bilingual/v1/${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status === 401 && retry) {
    await tokenFor(current.endpoint, true)
    return bridgeFetch(path, init, false)
  }
  const payload = await response.json().catch(() => ({ ok: false, message: `HTTP ${response.status}` }))
  if (!response.ok) {
    if (response.status === 403) throw new Error('扩展来源校验失败；请使用同一 Release 中的插件包与 Chrome 扩展')
    throw new Error(payload.message || `Harness 请求失败（HTTP ${response.status}）`)
  }
  return payload
}

function validSnapshot(value) {
  return value != null
    && typeof value === 'object'
    && value.schema === 'youtube-bilingual-v1'
    && typeof value.sessionId === 'string'
    && /^[A-Za-z0-9._:-]{1,96}$/.test(value.sessionId)
    && Number.isSafeInteger(value.epoch)
    && value.epoch >= 0
    && Number.isSafeInteger(value.seq)
    && value.seq >= 0
    && typeof value.text === 'string'
    && value.text.length <= 2_000
    && Number.isFinite(value.mediaMs)
    && typeof value.flush === 'boolean'
    && typeof value.gap === 'boolean'
}

async function handleMessage(message) {
  if (message?.type === 'settings.get') return { ok: true, settings: await settings() }
  if (message?.type === 'health.check') {
    const payload = await bridgeFetch('health', { method: 'GET' })
    return { ok: true, health: payload }
  }
  if (message?.type === 'caption.ingest') {
    if (!validSnapshot(message.payload)) throw new Error('字幕消息格式无效')
    const current = await settings()
    if (!current.enabled) return { ok: true, disabled: true }
    const payload = {
      ...message.payload,
      sourceLanguage: 'en',
      targetLanguage: current.targetLanguage,
    }
    return { ok: true, result: await bridgeFetch('ingest', { method: 'POST', body: JSON.stringify(payload) }) }
  }
  if (message?.type === 'caption.reset') {
    const payload = message.payload
    if (payload == null || typeof payload.sessionId !== 'string' || !Number.isSafeInteger(payload.epoch)) {
      throw new Error('重置消息格式无效')
    }
    return { ok: true, result: await bridgeFetch('reset', { method: 'POST', body: JSON.stringify(payload) }) }
  }
  throw new Error('未知扩展消息')
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!senderAllowed(sender)) {
    sendResponse({ ok: false, error: '消息来源被拒绝' })
    return false
  }
  handleMessage(message)
    .then(sendResponse)
    .catch(error => sendResponse({ ok: false, error: error instanceof Error ? error.message : '请求失败' }))
  return true
})
