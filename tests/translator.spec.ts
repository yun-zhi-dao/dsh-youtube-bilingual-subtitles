import { describe, expect, it } from 'vitest'
import { SubtitleTranslationError, parseModelTranslation } from '../src/translator.js'

describe('parseModelTranslation', () => {
  it('accepts continuous token ranges and punctuation-only source restoration', () => {
    const raw = JSON.stringify({
      segments: [
        { start: 0, end: 4, source: 'Today, we test DeepSeek.', translation: '今天，我们测试 DeepSeek。' },
      ],
    })
    expect(parseModelTranslation(raw, 'today we test deepseek')).toEqual([
      { source: 'Today, we test DeepSeek.', target: '今天，我们测试 DeepSeek。' },
    ])
  })

  it('accepts fenced JSON without trusting markdown', () => {
    const raw = '```json\n{"segments":[{"start":0,"end":2,"translation":"你好，世界。"}]}\n```'
    expect(parseModelTranslation(raw, 'hello world')[0]?.target).toBe('你好，世界。')
  })

  it.each([
    ['gap', { segments: [{ start: 1, end: 2, translation: 'x' }] }],
    ['overrun', { segments: [{ start: 0, end: 9, translation: 'x' }] }],
    ['changed source', { segments: [{ start: 0, end: 4, source: 'today we ignore deepseek', translation: 'x' }] }],
    ['unsafe target', { segments: [{ start: 0, end: 4, translation: '<script>x</script>' }] }],
  ])('rejects %s', (_name, response) => {
    expect(() => parseModelTranslation(JSON.stringify(response), 'today we test deepseek'))
      .toThrow(SubtitleTranslationError)
  })
})
