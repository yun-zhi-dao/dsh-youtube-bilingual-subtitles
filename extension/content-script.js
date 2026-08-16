(() => {
  const SCHEMA = 'youtube-bilingual-v1'
  const CAPTION_SELECTOR = '.ytp-caption-segment'
  const PLAYER_SELECTOR = '.html5-video-player'
  const HOST_ID = 'dsh-youtube-bilingual-overlay'

  let settings = { enabled: true, showSource: true, fontScale: 1 }
  let player = null
  let observer = null
  let overlay = null
  let sourceLine = null
  let targetLine = null
  let statusLine = null
  let lastVideoId = ''
  let lastMediaMs = 0
  let lastText = ''
  let sessionId = freshSessionId()
  let epoch = 0
  let seq = 0
  let captureTimer = null
  let flushTimer = null
  let fadeTimer = null
  let sending = false
  let queued = null
  let pendingOnServer = false

  function freshSessionId() {
    return `yt-${crypto.randomUUID()}`
  }

  function videoId() {
    try {
      return new URL(location.href).searchParams.get('v') || 'unknown'
    } catch {
      return 'unknown'
    }
  }

  function mediaMs() {
    const video = document.querySelector('video')
    return video instanceof HTMLVideoElement && Number.isFinite(video.currentTime)
      ? Math.max(0, Math.round(video.currentTime * 1_000))
      : 0
  }

  function captionText() {
    const values = []
    for (const node of document.querySelectorAll(CAPTION_SELECTOR)) {
      if (!(node instanceof HTMLElement)) continue
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim()
      if (text && values.at(-1) !== text) values.push(text)
    }
    return values.join(' ').replace(/\s+/g, ' ').trim()
  }

  function ensureOverlay() {
    const nextPlayer = document.querySelector(PLAYER_SELECTOR)
    if (!(nextPlayer instanceof HTMLElement)) return null
    if (overlay?.isConnected && player === nextPlayer) return overlay
    document.getElementById(HOST_ID)?.remove()
    player = nextPlayer
    const host = document.createElement('div')
    host.id = HOST_ID
    host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:59;'
    const shadow = host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = `
      :host { all: initial; }
      .wrap { position:absolute; left:50%; bottom:13%; transform:translateX(-50%); width:min(86%,960px); display:flex; flex-direction:column; align-items:center; gap:6px; opacity:0; transition:opacity .18s ease; font-family:Arial,"Microsoft YaHei",sans-serif; }
      .wrap.visible { opacity:1; }
      .caption { max-width:100%; padding:7px 13px; border-radius:9px; color:white; background:rgba(8,12,22,.82); box-shadow:0 4px 18px rgba(0,0,0,.42); text-align:center; line-height:1.38; overflow-wrap:anywhere; backdrop-filter:blur(7px); }
      .source { font-size:calc(19px * var(--dsh-scale,1)); color:#f4f7ff; }
      .target { font-size:calc(23px * var(--dsh-scale,1)); font-weight:700; color:#9fe7ff; }
      .status { padding:3px 8px; border-radius:999px; color:#cbd5e1; background:rgba(15,23,42,.72); font-size:11px; letter-spacing:.02em; }
      .status:empty,.caption:empty { display:none; }
    `
    const wrap = document.createElement('div')
    wrap.className = 'wrap'
    wrap.style.setProperty('--dsh-scale', String(settings.fontScale || 1))
    sourceLine = document.createElement('div')
    sourceLine.className = 'caption source'
    targetLine = document.createElement('div')
    targetLine.className = 'caption target'
    statusLine = document.createElement('div')
    statusLine.className = 'status'
    wrap.append(sourceLine, targetLine, statusLine)
    shadow.append(style, wrap)
    nextPlayer.append(host)
    overlay = { host, wrap }
    return overlay
  }

  function render(source, target, status = '') {
    const view = ensureOverlay()
    if (!view || !settings.enabled) return
    sourceLine.textContent = settings.showSource ? source : ''
    targetLine.textContent = target
    statusLine.textContent = status
    view.wrap.style.setProperty('--dsh-scale', String(settings.fontScale || 1))
    view.wrap.classList.toggle('visible', Boolean(source || target || status))
    clearTimeout(fadeTimer)
    if (target && !pendingOnServer) {
      fadeTimer = setTimeout(() => view.wrap.classList.remove('visible'), 5_500)
    }
  }

  function resetSession(reason) {
    const old = { sessionId, epoch }
    epoch += 1
    seq = 0
    lastText = ''
    pendingOnServer = false
    clearTimeout(flushTimer)
    if (reason === 'video') sessionId = freshSessionId()
    chrome.runtime.sendMessage({ type: 'caption.reset', payload: old }).catch(() => {})
  }

  function payload(text, { flush = false, gap = false } = {}) {
    return {
      schema: SCHEMA,
      sessionId,
      epoch,
      seq: seq++,
      videoId: videoId() === 'unknown' ? undefined : videoId(),
      mediaMs: mediaMs(),
      text,
      flush,
      gap,
    }
  }

  function enqueue(next) {
    queued = next
    void drainQueue()
  }

  async function drainQueue() {
    if (sending) return
    sending = true
    try {
      while (queued) {
        const current = queued
        queued = null
        const response = await chrome.runtime.sendMessage({ type: 'caption.ingest', payload: current })
          .catch(error => ({ ok: false, error: error?.message || '无法连接扩展后台' }))
        handleResponse(response, current.text)
      }
    } finally {
      sending = false
    }
  }

  function warningText(warning) {
    if (!warning) return ''
    if (['MISSING_CREDENTIAL', 'AUTH', 'INVALID_CREDENTIAL'].includes(warning.code)) return '请在 DeepSeek Harness 中配置模型 Key'
    if (warning.code === 'RATE_LIMIT') return '请求较多，稍后自动恢复'
    if (warning.code === 'TIMEOUT') return '翻译超时，英文字幕仍可用'
    return '翻译暂不可用，英文字幕仍可用'
  }

  function handleResponse(response, fallbackSource) {
    if (!response?.ok) {
      pendingOnServer = false
      render(fallbackSource, '', response?.error || '请启动 DeepSeek Harness')
      return
    }
    if (response.disabled) {
      overlay?.wrap.classList.remove('visible')
      return
    }
    const result = response.result
    if (!result) return
    pendingOnServer = Boolean(result.pendingSource)
    const cue = result.cues?.at(-1)
    if (cue) render(cue.source, cue.target || '', cue.target ? 'DeepSeek · 智能分句' : warningText(result.warning))
    else if (result.pendingSource) render(result.pendingSource, '', '正在理解句意…')
    if (pendingOnServer) scheduleFlush()
  }

  function scheduleFlush() {
    clearTimeout(flushTimer)
    flushTimer = setTimeout(() => {
      if (!lastText || !settings.enabled) return
      enqueue(payload(lastText, { flush: true }))
    }, 1_000)
  }

  function capture() {
    const id = videoId()
    const nowMedia = mediaMs()
    if (id !== lastVideoId) {
      lastVideoId = id
      resetSession('video')
    } else if (nowMedia + 2_000 < lastMediaMs) {
      resetSession('seek')
    }
    lastMediaMs = nowMedia
    const text = captionText()
    if (text === lastText) return
    if (!text && lastText) {
      enqueue(payload('', { flush: true, gap: true }))
      lastText = ''
      return
    }
    if (!text) return
    lastText = text
    pendingOnServer = true
    render(text, '', '正在理解句意…')
    enqueue(payload(text))
    scheduleFlush()
  }

  function scheduleCapture() {
    clearTimeout(captureTimer)
    captureTimer = setTimeout(capture, 40)
  }

  function bindPlayer() {
    const nextPlayer = document.querySelector(PLAYER_SELECTOR)
    if (!(nextPlayer instanceof HTMLElement)) return
    if (player === nextPlayer && observer) return
    observer?.disconnect()
    player = nextPlayer
    ensureOverlay()
    observer = new MutationObserver(scheduleCapture)
    observer.observe(nextPlayer, { subtree: true, childList: true, characterData: true })
    scheduleCapture()
  }

  async function loadSettings() {
    const response = await chrome.runtime.sendMessage({ type: 'settings.get' }).catch(() => null)
    if (response?.ok) settings = { ...settings, ...response.settings }
    if (!settings.enabled) overlay?.wrap.classList.remove('visible')
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    if (changes.enabled) settings.enabled = changes.enabled.newValue !== false
    if (changes.showSource) settings.showSource = changes.showSource.newValue !== false
    if (changes.fontScale) settings.fontScale = Number(changes.fontScale.newValue) || 1
    if (!settings.enabled) overlay?.wrap.classList.remove('visible')
    else scheduleCapture()
  })

  void loadSettings().then(bindPlayer)
  setInterval(() => {
    bindPlayer()
    const id = videoId()
    if (id !== lastVideoId) scheduleCapture()
  }, 1_000)
})()
