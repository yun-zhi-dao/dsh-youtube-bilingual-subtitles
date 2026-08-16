import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  BilingualCue,
  BridgeWarning,
  IngestRequest,
  IngestResponse,
  TargetLanguage,
} from './protocol.js'
import {
  PLUGIN_VERSION,
  PROTOCOL_SCHEMA,
  ProtocolError,
  parseIngestRequest,
  parseResetRequest,
} from './protocol.js'
import { StreamingSegmenter } from './segmenter.js'
import type { SegmenterConfig } from './segmenter.js'
import type { SubtitleTranslator, TranslationContext } from './translator.js'
import { SubtitleTranslationError } from './translator.js'

export interface BridgeOptions {
  routePrefix: string
  extensionOrigin: string
  provider: string
  model: string
  maxBodyBytes: number
  maxSessions: number
  segmenter: SegmenterConfig
}

interface SessionState {
  epoch: number
  lastSeq: number
  lastTouched: number
  segmenter: StreamingSegmenter
  previousContext?: TranslationContext
}

function json(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

async function readJson(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const contentType = req.headers['content-type']
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/json')) {
    throw new ProtocolError('content-type must be application/json', 415, 'UNSUPPORTED_MEDIA_TYPE')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > maxBytes) throw new ProtocolError('request body is too large', 413, 'BODY_TOO_LARGE')
    chunks.push(buffer)
  }
  if (size === 0) throw new ProtocolError('request body is empty')
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new ProtocolError('request body is not valid JSON')
  }
}

function warningOf(error: unknown): BridgeWarning {
  if (error instanceof SubtitleTranslationError) {
    return { code: error.code, message: error.message, retryable: error.retryable }
  }
  return {
    code: 'TRANSLATION_FAILED',
    message: error instanceof Error ? error.message : 'translation failed',
    retryable: true,
  }
}

function targetName(language: TargetLanguage): string {
  return language
}

export class SubtitleBridge {
  private readonly sessions = new Map<string, SessionState>()

  constructor(
    private readonly translator: SubtitleTranslator,
    private readonly options: BridgeOptions,
  ) {}

  reset(sessionId: string, epoch: number): void {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return
    if (epoch >= session.epoch) this.sessions.delete(sessionId)
  }

  async ingest(request: IngestRequest, nowMs = Date.now()): Promise<IngestResponse> {
    const session = this.sessionFor(request, nowMs)
    if (request.epoch < session.epoch || (request.epoch === session.epoch && request.seq <= session.lastSeq)) {
      return {
        schema: PROTOCOL_SCHEMA,
        sessionId: request.sessionId,
        epoch: request.epoch,
        seq: request.seq,
        status: 'stale',
        pendingSource: '',
        cues: [],
      }
    }
    if (request.epoch > session.epoch) {
      session.epoch = request.epoch
      session.lastSeq = -1
      delete session.previousContext
      session.segmenter.reset(request.epoch)
    }
    session.lastSeq = request.seq
    session.lastTouched = nowMs

    const update = session.segmenter.ingest({
      epoch: request.epoch,
      seq: request.seq,
      text: request.text,
      nowMs,
      mediaMs: request.mediaMs,
      flush: request.flush,
      gap: request.gap,
    })
    const cues: BilingualCue[] = []
    let warning: BridgeWarning | undefined

    for (const candidate of update.candidates) {
      try {
        const translation = await this.translator.translate({
          source: candidate.source,
          targetLanguage: request.targetLanguage,
          ...(session.previousContext === undefined ? {} : { previousContext: session.previousContext }),
        })
        const sliceMs = Math.max(1, candidate.endMediaMs - candidate.startMediaMs) / translation.segments.length
        translation.segments.forEach((segment, index) => {
          cues.push({
            cueId: `${request.sessionId}:${String(request.epoch)}:${String(candidate.id)}:${String(index)}`,
            revision: candidate.revision,
            source: segment.source,
            target: segment.target,
            state: 'final',
            boundary: candidate.boundary,
            startMediaMs: candidate.startMediaMs + sliceMs * index,
            endMediaMs: candidate.startMediaMs + sliceMs * (index + 1),
            provenance: translation.provenance,
          })
          session.previousContext = { source: segment.source, target: segment.target }
        })
      } catch (error) {
        warning ??= warningOf(error)
        cues.push({
          cueId: `${request.sessionId}:${String(request.epoch)}:${String(candidate.id)}:0`,
          revision: candidate.revision,
          source: candidate.source,
          state: 'final-source',
          boundary: candidate.boundary,
          startMediaMs: candidate.startMediaMs,
          endMediaMs: candidate.endMediaMs,
          provenance: 'fallback',
        })
      }
    }

    const response: IngestResponse = {
      schema: PROTOCOL_SCHEMA,
      sessionId: request.sessionId,
      epoch: request.epoch,
      seq: request.seq,
      status: cues.length === 0
        ? 'collecting'
        : cues.some(cue => cue.target !== undefined) ? 'translated' : 'source-only',
      pendingSource: update.pendingSource,
      cues,
    }
    if (warning !== undefined) response.warning = warning
    return response
  }

  health(): Record<string, unknown> {
    return {
      ok: true,
      schema: PROTOCOL_SCHEMA,
      version: PLUGIN_VERSION,
      provider: this.options.provider,
      model: this.options.model,
      sourceLanguage: 'en',
      targetLanguage: targetName('zh-CN'),
      sessions: this.sessions.size,
    }
  }

  private sessionFor(request: IngestRequest, nowMs: number): SessionState {
    const existing = this.sessions.get(request.sessionId)
    if (existing !== undefined) return existing
    this.pruneSessions()
    const created: SessionState = {
      epoch: request.epoch,
      lastSeq: -1,
      lastTouched: nowMs,
      segmenter: new StreamingSegmenter(this.options.segmenter),
    }
    created.segmenter.reset(request.epoch)
    this.sessions.set(request.sessionId, created)
    return created
  }

  private pruneSessions(): void {
    if (this.sessions.size < this.options.maxSessions) return
    let oldestKey: string | undefined
    let oldestTime = Number.POSITIVE_INFINITY
    for (const [key, value] of this.sessions) {
      if (value.lastTouched < oldestTime) {
        oldestKey = key
        oldestTime = value.lastTouched
      }
    }
    if (oldestKey !== undefined) this.sessions.delete(oldestKey)
  }
}

export class BridgeHttpRoute {
  private readonly accessToken = randomBytes(32).toString('base64url')

  constructor(
    private readonly bridge: SubtitleBridge,
    private readonly options: BridgeOptions,
  ) {}

  readonly handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      if (req.method === 'OPTIONS') {
        if (!this.requireExtensionOrigin(req, res)) return
        this.cors(res)
        res.writeHead(204)
        res.end()
        return
      }

      if (path === `${this.options.routePrefix}/pair` && req.method === 'POST') {
        if (!this.requireExtensionOrigin(req, res)) return
        this.cors(res)
        json(res, 200, { ok: true, token: this.accessToken, expiresOnRestart: true })
        return
      }
      // Chromium may omit Origin on host-permitted GET requests. Pairing is the
      // strict origin gate; every later request still requires its random token.
      if (!this.allowMissingGetOrExtensionOrigin(req, res)) return
      this.cors(res)
      if (!this.authorized(req)) {
        json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'pair the extension again' })
        return
      }
      if (path === `${this.options.routePrefix}/health` && req.method === 'GET') {
        json(res, 200, this.bridge.health())
        return
      }
      if (path === `${this.options.routePrefix}/ingest` && req.method === 'POST') {
        const payload = parseIngestRequest(await readJson(req, this.options.maxBodyBytes))
        json(res, 200, await this.bridge.ingest(payload))
        return
      }
      if (path === `${this.options.routePrefix}/reset` && req.method === 'POST') {
        const payload = parseResetRequest(await readJson(req, this.options.maxBodyBytes))
        this.bridge.reset(payload.sessionId, payload.epoch)
        json(res, 200, { ok: true })
        return
      }
      json(res, 404, { ok: false, code: 'NOT_FOUND' })
    } catch (error) {
      if (error instanceof ProtocolError) {
        json(res, error.status, { ok: false, code: error.code, message: error.message })
        return
      }
      json(res, 500, { ok: false, code: 'INTERNAL', message: 'caption bridge request failed' })
    }
  }

  private requireExtensionOrigin(req: IncomingMessage, res: ServerResponse): boolean {
    const origin = req.headers.origin
    if (origin === this.options.extensionOrigin) return true
    json(res, 403, { ok: false, code: 'ORIGIN_REJECTED', message: 'extension origin is not allowed' })
    return false
  }

  private allowMissingGetOrExtensionOrigin(req: IncomingMessage, res: ServerResponse): boolean {
    const origin = req.headers.origin
    if (origin === this.options.extensionOrigin || (origin === undefined && req.method === 'GET')) return true
    json(res, 403, { ok: false, code: 'ORIGIN_REJECTED', message: 'extension origin is not allowed' })
    return false
  }

  private cors(res: ServerResponse): void {
    res.setHeader('access-control-allow-origin', this.options.extensionOrigin)
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
    res.setHeader('access-control-allow-headers', 'authorization, content-type')
    res.setHeader('access-control-max-age', '600')
    res.setHeader('vary', 'Origin')
  }

  private authorized(req: IncomingMessage): boolean {
    const value = req.headers.authorization
    if (typeof value !== 'string' || !value.startsWith('Bearer ')) return false
    const provided = Buffer.from(value.slice(7), 'utf8')
    const expected = Buffer.from(this.accessToken, 'utf8')
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  }
}
