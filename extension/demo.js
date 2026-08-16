const samples = [
  ['This project adds natural bilingual captions to YouTube.', '本项目为 YouTube 添加自然的双语字幕。'],
  ['Caption fragments are stabilized before translation.', '字幕碎片会先经过稳定处理，再进入翻译。'],
  ['API credentials remain inside DeepSeek Harness.', 'API 凭据始终保留在 DeepSeek Harness 中。'],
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
