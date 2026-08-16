import { describe, expect, it } from 'vitest'
import { StreamingSegmenter } from '../src/segmenter.js'

const config = { idleFlushMs: 850, maxWaitMs: 3_500, minWords: 4, maxWords: 32, maxChars: 220 }

function input(seq: number, text: string, nowMs: number, extra: Partial<Parameters<StreamingSegmenter['ingest']>[0]> = {}) {
  return { epoch: 0, seq, text, nowMs, mediaMs: nowMs, flush: false, gap: false, ...extra }
}

describe('StreamingSegmenter', () => {
  it('repairs a growing half-word instead of duplicating it', () => {
    const engine = new StreamingSegmenter(config)
    engine.ingest(input(0, 'captions become eas', 0))
    const growing = engine.ingest(input(1, 'captions become easier to follow today', 300))
    expect(growing.pendingSource).toBe('captions become easier to follow today')
    const flushed = engine.ingest(input(2, 'captions become easier to follow today', 1_200, { flush: true }))
    expect(flushed.candidates).toHaveLength(1)
    expect(flushed.candidates[0]?.source).toBe('captions become easier to follow today')
  })

  it('deduplicates rolling visible-caption overlap', () => {
    const engine = new StreamingSegmenter(config)
    engine.ingest(input(0, 'automatic captions change', 0))
    const update = engine.ingest(input(1, 'captions change during playback', 300))
    expect(update.pendingSource).toBe('automatic captions change during playback')
  })

  it('ignores repeated DOM snapshots', () => {
    const engine = new StreamingSegmenter(config)
    engine.ingest(input(0, 'one two three four', 0))
    for (let seq = 1; seq < 10; seq += 1) engine.ingest(input(seq, 'one two three four', seq * 50))
    const flushed = engine.ingest(input(10, 'one two three four', 1_000, { flush: true }))
    expect(flushed.candidates.map(candidate => candidate.source)).toEqual(['one two three four'])
  })

  it('flushes the old thought when a caption gap is detected', () => {
    const engine = new StreamingSegmenter(config)
    engine.ingest(input(0, 'first thought', 0))
    const update = engine.ingest(input(1, 'a completely different idea', 700))
    expect(update.candidates[0]).toMatchObject({ source: 'first thought', boundary: 'gap' })
    expect(update.pendingSource).toBe('a completely different idea')
  })

  it('commits immediately on source terminal punctuation', () => {
    const engine = new StreamingSegmenter(config)
    const update = engine.ingest(input(0, 'This is complete.', 100))
    expect(update.candidates[0]).toMatchObject({ source: 'This is complete.', boundary: 'source-terminal' })
    expect(update.pendingSource).toBe('')
  })

  it('forces a bounded segment for very long unpunctuated speech', () => {
    const engine = new StreamingSegmenter(config)
    const text = Array.from({ length: 33 }, (_, index) => `word${index}`).join(' ')
    const update = engine.ingest(input(0, text, 100))
    expect(update.candidates[0]?.boundary).toBe('forced')
  })

  it('does not emit a second result for a stale sequence', () => {
    const engine = new StreamingSegmenter(config)
    engine.ingest(input(2, 'new words arrive here', 100))
    const stale = engine.ingest(input(1, 'stale words should vanish', 2_000, { flush: true }))
    expect(stale.candidates).toEqual([])
    expect(stale.pendingSource).toBe('new words arrive here')
  })
})
