export const PROTOCOL_SCHEMA = 'youtube-bilingual-v1' as const
export const PLUGIN_VERSION = '0.1.0-alpha.1' as const

export const targetLanguages = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
} as const

export type TargetLanguage = keyof typeof targetLanguages
export type BoundaryReason = 'source-terminal' | 'gap' | 'idle' | 'forced'

export interface IngestRequest {
  schema: typeof PROTOCOL_SCHEMA
  sessionId: string
  epoch: number
  seq: number
  videoId?: string
  mediaMs: number
  text: string
  flush: boolean
  gap: boolean
  sourceLanguage: 'en'
  targetLanguage: TargetLanguage
}

export interface BilingualCue {
  cueId: string
  revision: number
  source: string
  target?: string
  state: 'final' | 'final-source'
  boundary: BoundaryReason
  startMediaMs: number
  endMediaMs: number
  provenance: 'deepseek' | 'cache' | 'fallback'
}

export interface BridgeWarning {
  code: string
  message: string
  retryable: boolean
}

export interface IngestResponse {
  schema: typeof PROTOCOL_SCHEMA
  sessionId: string
  epoch: number
  seq: number
  status: 'collecting' | 'translated' | 'source-only' | 'stale'
  pendingSource: string
  cues: BilingualCue[]
  warning?: BridgeWarning
}

export class ProtocolError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = 'INVALID_REQUEST',
  ) {
    super(message)
    this.name = 'ProtocolError'
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ProtocolError('request body must be a JSON object')
  }
  return value as Record<string, unknown>
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ProtocolError(`${field} must be a finite number`)
  }
  return value
}

function safeInteger(value: unknown, field: string): number {
  const number = finiteNumber(value, field)
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new ProtocolError(`${field} must be a non-negative safe integer`)
  }
  return number
}

function booleanOr(value: unknown, fallback: boolean, field: string): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new ProtocolError(`${field} must be a boolean`)
  return value
}

function cleanCaptionText(value: unknown): string {
  if (typeof value !== 'string') throw new ProtocolError('text must be a string')
  if (value.length > 2_000) throw new ProtocolError('text exceeds 2000 characters', 413, 'BODY_TOO_LARGE')
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseIngestRequest(value: unknown): IngestRequest {
  const body = recordOf(value)
  if (body.schema !== PROTOCOL_SCHEMA) {
    throw new ProtocolError(`schema must be ${PROTOCOL_SCHEMA}`)
  }
  if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9._:-]{1,96}$/.test(body.sessionId)) {
    throw new ProtocolError('sessionId contains unsupported characters or is too long')
  }
  if (body.videoId !== undefined
    && (typeof body.videoId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(body.videoId))) {
    throw new ProtocolError('videoId contains unsupported characters or is too long')
  }
  if (body.sourceLanguage !== 'en') {
    throw new ProtocolError('sourceLanguage must be en in this release')
  }
  if (typeof body.targetLanguage !== 'string' || !(body.targetLanguage in targetLanguages)) {
    throw new ProtocolError('targetLanguage is not supported')
  }

  const parsed: IngestRequest = {
    schema: PROTOCOL_SCHEMA,
    sessionId: body.sessionId,
    epoch: safeInteger(body.epoch, 'epoch'),
    seq: safeInteger(body.seq, 'seq'),
    mediaMs: Math.max(0, finiteNumber(body.mediaMs, 'mediaMs')),
    text: cleanCaptionText(body.text),
    flush: booleanOr(body.flush, false, 'flush'),
    gap: booleanOr(body.gap, false, 'gap'),
    sourceLanguage: 'en',
    targetLanguage: body.targetLanguage as TargetLanguage,
  }
  if (body.videoId !== undefined) parsed.videoId = body.videoId as string
  return parsed
}

export function parseResetRequest(value: unknown): { sessionId: string; epoch: number } {
  const body = recordOf(value)
  if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9._:-]{1,96}$/.test(body.sessionId)) {
    throw new ProtocolError('invalid sessionId')
  }
  return { sessionId: body.sessionId, epoch: safeInteger(body.epoch, 'epoch') }
}
