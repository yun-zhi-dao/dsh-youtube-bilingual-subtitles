import { describe, expect, it } from 'vitest'
import { ProtocolError, parseIngestRequest } from '../src/protocol.js'

function valid(): Record<string, unknown> {
  return {
    schema: 'youtube-bilingual-v1',
    sessionId: 'yt-test:1',
    epoch: 0,
    seq: 1,
    videoId: 'abc_123-def',
    mediaMs: 1234,
    text: '  hello   world  ',
    flush: false,
    gap: false,
    sourceLanguage: 'en',
    targetLanguage: 'zh-CN',
  }
}

describe('parseIngestRequest', () => {
  it('normalizes a valid caption snapshot', () => {
    expect(parseIngestRequest(valid())).toMatchObject({ text: 'hello world', targetLanguage: 'zh-CN' })
  })

  it.each([
    ['wrong schema', { schema: 'v0' }],
    ['bad session', { sessionId: '../secret' }],
    ['negative sequence', { seq: -1 }],
    ['unknown language', { targetLanguage: 'xx' }],
    ['wrong source', { sourceLanguage: 'auto' }],
  ])('rejects %s', (_name, override) => {
    expect(() => parseIngestRequest({ ...valid(), ...override })).toThrow(ProtocolError)
  })

  it('strips control characters instead of forwarding them', () => {
    expect(parseIngestRequest({ ...valid(), text: 'hello\u0000 world' }).text).toBe('hello world')
  })
})
