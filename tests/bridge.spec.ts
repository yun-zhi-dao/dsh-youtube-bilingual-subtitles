import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { BridgeHttpRoute, SubtitleBridge } from '../src/route.js'
import type { IngestRequest } from '../src/protocol.js'
import type { SubtitleTranslator, TranslationRequest, TranslationResult } from '../src/translator.js'
import { SubtitleTranslationError } from '../src/translator.js'

const options = {
  routePrefix: '/youtube-bilingual/v1',
  extensionOrigin: 'chrome-extension://kpfjmkjdcamgkgcdphonkhpaihbmlojm',
  provider: 'mock',
  model: 'mock',
  maxBodyBytes: 16_384,
  maxSessions: 4,
  segmenter: { idleFlushMs: 850, maxWaitMs: 3_500, minWords: 4, maxWords: 32, maxChars: 220 },
}

class EchoTranslator implements SubtitleTranslator {
  calls = 0
  async translate(request: TranslationRequest): Promise<TranslationResult> {
    this.calls += 1
    return { segments: [{ source: request.source, target: `译：${request.source}` }], provenance: 'deepseek' }
  }
}

function request(seq = 0): IngestRequest {
  return {
    schema: 'youtube-bilingual-v1', sessionId: 'test-session', epoch: 0, seq,
    videoId: 'video123', mediaMs: 1_000, text: 'This is a complete sentence.',
    flush: false, gap: false, sourceLanguage: 'en', targetLanguage: 'zh-CN',
  }
}

describe('SubtitleBridge', () => {
  it('translates a committed candidate and rejects stale replay', async () => {
    const translator = new EchoTranslator()
    const bridge = new SubtitleBridge(translator, options)
    const result = await bridge.ingest(request(), 1_000)
    expect(result.status).toBe('translated')
    expect(result.cues[0]?.target).toContain('This is a complete sentence.')
    expect(translator.calls).toBe(1)
    expect((await bridge.ingest(request(), 1_100)).status).toBe('stale')
    expect(translator.calls).toBe(1)
  })

  it('keeps source captions usable when the model is unavailable', async () => {
    const failing: SubtitleTranslator = {
      translate: async () => { throw new SubtitleTranslationError('missing key', 'MISSING_CREDENTIAL', false) },
    }
    const result = await new SubtitleBridge(failing, options).ingest(request(), 1_000)
    expect(result.status).toBe('source-only')
    expect(result.cues[0]).toMatchObject({ state: 'final-source', provenance: 'fallback' })
    expect(result.warning?.code).toBe('MISSING_CREDENTIAL')
  })
})

describe('BridgeHttpRoute', () => {
  const servers: ReturnType<typeof createServer>[] = []
  afterEach(async () => Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))))

  async function start() {
    const route = new BridgeHttpRoute(new SubtitleBridge(new EchoTranslator(), options), options)
    const server = createServer((req, res) => { void route.handle(req, res) })
    servers.push(server)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    return `http://127.0.0.1:${port}${options.routePrefix}`
  }

  it('pairs only the fixed extension origin and then requires its bearer token', async () => {
    const base = await start()
    const rejected = await fetch(`${base}/pair`, { method: 'POST', headers: { origin: 'https://www.youtube.com' } })
    expect(rejected.status).toBe(403)

    const paired = await fetch(`${base}/pair`, { method: 'POST', headers: { origin: options.extensionOrigin } })
    const token = (await paired.json() as { token: string }).token
    expect(token.length).toBeGreaterThan(20)

    const unauthorized = await fetch(`${base}/health`, { headers: { origin: options.extensionOrigin } })
    expect(unauthorized.status).toBe(401)
    const healthy = await fetch(`${base}/health`, {
      headers: { origin: options.extensionOrigin, authorization: `Bearer ${token}` },
    })
    expect(healthy.status).toBe(200)
    await expect(healthy.json()).resolves.toMatchObject({ ok: true, version: '0.1.0-alpha.1' })
  })
})
