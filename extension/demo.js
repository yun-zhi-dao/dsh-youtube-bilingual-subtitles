const samples = [
  ["Today we're building a useful plugin for YouTube.", '今天，我们要为 YouTube 开发一个实用插件。'],
  ['Instead of translating every broken fragment, it waits for the meaning to become clear.', '它不会逐个翻译破碎片段，而是等句意清晰后再处理。'],
  ['Your API key stays safely inside DeepSeek Harness.', '你的 API Key 会安全地留在 DeepSeek Harness 中。'],
]

const subtitles = document.getElementById('subtitles')
const source = document.getElementById('source')
const target = document.getElementById('target')
let index = 0

setInterval(() => {
  subtitles.classList.add('swap')
  setTimeout(() => {
    index = (index + 1) % samples.length
    source.textContent = samples[index][0]
    target.textContent = samples[index][1]
    subtitles.classList.remove('swap')
  }, 180)
}, 4_200)
