const enabled = document.getElementById('enabled')
const indicator = document.getElementById('indicator')
const connection = document.getElementById('connection')

async function start() {
  const values = await chrome.storage.local.get({ enabled: true })
  enabled.checked = values.enabled !== false
  enabled.addEventListener('change', () => chrome.storage.local.set({ enabled: enabled.checked }))
  document.getElementById('options').addEventListener('click', () => chrome.runtime.openOptionsPage())
  document.getElementById('demo').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('demo.html') }))
  const response = await chrome.runtime.sendMessage({ type: 'health.check' }).catch(() => null)
  if (response?.ok) {
    indicator.className = 'indicator ok'
    connection.textContent = `Harness 已连接 · ${response.health.model}`
  } else {
    indicator.className = 'indicator error'
    connection.textContent = 'Harness 未连接 · 点击设置'
  }
}

void start()
