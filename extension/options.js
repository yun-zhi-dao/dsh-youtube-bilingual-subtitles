const DEFAULTS = {
  enabled: true,
  endpoint: 'http://127.0.0.1:3080',
  targetLanguage: 'zh-CN',
  showSource: true,
  fontScale: 1,
}

const element = id => document.getElementById(id)
const endpoint = element('endpoint')
const language = element('language')
const enabled = element('enabled')
const showSource = element('showSource')
const fontScale = element('fontScale')
const fontValue = element('fontValue')
const status = element('status')

function showStatus(message, kind = '') {
  status.textContent = message
  status.className = `status ${kind}`.trim()
}

function validateEndpoint(value) {
  const url = new URL(value)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('请输入 http://127.0.0.1:端口')
  }
  return url.origin
}

async function load() {
  const values = await chrome.storage.local.get(DEFAULTS)
  endpoint.value = values.endpoint
  language.value = values.targetLanguage
  enabled.checked = values.enabled !== false
  showSource.checked = values.showSource !== false
  fontScale.value = String(values.fontScale || 1)
  fontValue.textContent = `${Math.round(Number(fontScale.value) * 100)}%`
  element('extensionId').textContent = chrome.runtime.id
}

async function saveAndTest() {
  showStatus('正在保存并连接…')
  try {
    const values = {
      endpoint: validateEndpoint(endpoint.value.trim()),
      targetLanguage: language.value,
      enabled: enabled.checked,
      showSource: showSource.checked,
      fontScale: Number(fontScale.value),
    }
    await chrome.storage.local.set(values)
    const response = await chrome.runtime.sendMessage({ type: 'health.check' })
    if (!response?.ok) throw new Error(response?.error || '连接测试失败')
    showStatus(`连接成功 · ${response.health.model} · 插件 ${response.health.version}`, 'ok')
  } catch (error) {
    showStatus(error instanceof Error ? error.message : '连接失败', 'error')
  }
}

fontScale.addEventListener('input', () => {
  fontValue.textContent = `${Math.round(Number(fontScale.value) * 100)}%`
})
element('save').addEventListener('click', () => void saveAndTest())
element('demo').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('demo.html') }))
enabled.addEventListener('change', () => chrome.storage.local.set({ enabled: enabled.checked }))
showSource.addEventListener('change', () => chrome.storage.local.set({ showSource: showSource.checked }))
void load()
