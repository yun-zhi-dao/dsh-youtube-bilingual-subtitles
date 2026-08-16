import type { BoundaryReason } from './protocol.js'

export interface SegmenterConfig {
  idleFlushMs: number
  maxWaitMs: number
  minWords: number
  maxWords: number
  maxChars: number
}

export interface SegmentInput {
  epoch: number
  seq: number
  text: string
  nowMs: number
  mediaMs: number
  flush: boolean
  gap: boolean
}

export interface SegmentCandidate {
  id: number
  revision: number
  source: string
  boundary: BoundaryReason
  startMediaMs: number
  endMediaMs: number
}

export interface SegmentUpdate {
  candidates: SegmentCandidate[]
  pendingSource: string
  revision: number
}

interface CaptionToken {
  raw: string
  norm: string
}

const TOKEN_RE = /[\p{L}\p{M}]+(?:[’'][\p{L}\p{M}]+)*(?:-[\p{L}\p{M}]+)*|\p{N}+(?:[.,]\p{N}+)*|[^\s]/gu
const WORD_RE = /[\p{L}\p{M}\p{N}]/u
const HARD_TERMINAL_RE = /^[.!?。！？]$/u
const NO_IDLE_END = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'if', 'in', 'into', 'of',
  'on', 'or', 'so', 'than', 'that', 'the', 'then', 'to', 'until', 'when', 'while',
  'with', 'without', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'can', 'could',
  'may', 'might', 'must', 'shall', 'should', 'will', 'would',
])

function normalizeToken(raw: string): string {
  return raw.normalize('NFC').replace(/[’]/g, "'").toLocaleLowerCase('en-US')
}

export function tokenizeCaption(text: string): CaptionToken[] {
  return [...text.matchAll(TOKEN_RE)].map(match => ({
    raw: match[0]!,
    norm: normalizeToken(match[0]!),
  }))
}

export function joinCaptionTokens(tokens: readonly CaptionToken[]): string {
  let output = ''
  for (const token of tokens) {
    if (output.length === 0) {
      output = token.raw
      continue
    }
    if (/^[,.;:!?%)\]}。！？，；：]$/u.test(token.raw)) output += token.raw
    else if (/^[([{]$/u.test(token.raw)) output += ` ${token.raw}`
    else output += ` ${token.raw}`
  }
  return output.trim()
}

function sameTokens(a: readonly CaptionToken[], b: readonly CaptionToken[]): boolean {
  return a.length === b.length && a.every((token, index) => token.norm === b[index]?.norm)
}

function longestCommonPrefix(a: readonly CaptionToken[], b: readonly CaptionToken[]): number {
  const max = Math.min(a.length, b.length)
  let index = 0
  while (index < max && a[index]?.norm === b[index]?.norm) index += 1
  return index
}

function suffixPrefixOverlap(a: readonly CaptionToken[], b: readonly CaptionToken[], limit = 24): number {
  const max = Math.min(a.length, b.length, limit)
  for (let size = max; size > 0; size -= 1) {
    let matches = true
    for (let index = 0; index < size; index += 1) {
      if (a[a.length - size + index]?.norm !== b[index]?.norm) {
        matches = false
        break
      }
    }
    if (matches) return size
  }
  return 0
}

function isWord(token: CaptionToken): boolean {
  return WORD_RE.test(token.raw)
}

function wordCount(tokens: readonly CaptionToken[]): number {
  return tokens.filter(isWord).length
}

function lastWord(tokens: readonly CaptionToken[]): string | undefined {
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index]
    if (token !== undefined && isWord(token)) return token.norm
  }
  return undefined
}

function isGrowingCorrection(oldToken: CaptionToken, nextToken: CaptionToken): boolean {
  if (!isWord(oldToken) || !isWord(nextToken)) return false
  if (oldToken.norm.length < 2) return false
  return nextToken.norm.startsWith(oldToken.norm) || oldToken.norm.startsWith(nextToken.norm)
}

export class StreamingSegmenter {
  private epoch = -1
  private lastSeq = -1
  private revision = 0
  private nextCandidateId = 1
  private lastVisible: CaptionToken[] = []
  private pending: CaptionToken[] = []
  private committedTail: CaptionToken[] = []
  private pendingStartedAt = -1
  private lastChangedAt = -1
  private startMediaMs = 0

  constructor(private readonly config: SegmenterConfig) {}

  reset(epoch: number): void {
    this.epoch = epoch
    this.lastSeq = -1
    this.revision += 1
    this.lastVisible = []
    this.pending = []
    this.committedTail = []
    this.pendingStartedAt = -1
    this.lastChangedAt = -1
    this.startMediaMs = 0
  }

  ingest(input: SegmentInput): SegmentUpdate {
    if (input.epoch !== this.epoch) this.reset(input.epoch)
    if (input.seq <= this.lastSeq) {
      return { candidates: [], pendingSource: joinCaptionTokens(this.pending), revision: this.revision }
    }
    this.lastSeq = input.seq
    const candidates: SegmentCandidate[] = []
    const current = tokenizeCaption(input.text)

    if (input.gap || current.length === 0) {
      this.flushInto(candidates, 'gap', input.mediaMs)
      this.lastVisible = []
      return { candidates, pendingSource: '', revision: this.revision }
    }

    const { delta, correction, gapDetected, changed } = this.align(current)
    if (gapDetected) this.flushInto(candidates, 'gap', input.mediaMs)

    if (correction !== undefined) {
      const at = this.pending.length - 1
      if (at >= 0 && this.pending[at]?.norm === correction.old.norm) {
        this.pending[at] = correction.next
        this.revision += 1
      }
    }

    if (delta.length > 0) {
      if (this.pending.length === 0) {
        this.pendingStartedAt = input.nowMs
        this.startMediaMs = input.mediaMs
      }
      this.pending.push(...delta)
      this.revision += 1
      this.lastChangedAt = input.nowMs
    } else if (changed) {
      this.lastChangedAt = input.nowMs
    }
    this.lastVisible = current

    const pendingText = joinCaptionTokens(this.pending)
    const words = wordCount(this.pending)
    const hardTerminal = HARD_TERMINAL_RE.test(this.pending.at(-1)?.raw ?? '')
    const forced = words >= this.config.maxWords
      || pendingText.length >= this.config.maxChars
      || (this.pendingStartedAt >= 0 && input.nowMs - this.pendingStartedAt >= this.config.maxWaitMs)
    const idle = input.flush
      && this.lastChangedAt >= 0
      && input.nowMs - this.lastChangedAt >= this.config.idleFlushMs
      && words >= this.config.minWords
      && !NO_IDLE_END.has(lastWord(this.pending) ?? '')

    if (hardTerminal && words > 0) this.flushInto(candidates, 'source-terminal', input.mediaMs)
    else if (forced && words > 0) this.flushInto(candidates, 'forced', input.mediaMs)
    else if (idle) this.flushInto(candidates, 'idle', input.mediaMs)

    return {
      candidates,
      pendingSource: joinCaptionTokens(this.pending),
      revision: this.revision,
    }
  }

  private align(current: CaptionToken[]): {
    delta: CaptionToken[]
    correction?: { old: CaptionToken; next: CaptionToken }
    gapDetected: boolean
    changed: boolean
  } {
    const previous = this.lastVisible
    if (previous.length === 0) {
      const overlap = suffixPrefixOverlap([...this.committedTail, ...this.pending], current)
      return { delta: current.slice(overlap), gapDetected: false, changed: current.length > overlap }
    }
    if (sameTokens(previous, current)) return { delta: [], gapDetected: false, changed: false }

    const prefix = longestCommonPrefix(previous, current)
    if (prefix === previous.length) {
      return { delta: current.slice(prefix), gapDetected: false, changed: current.length > prefix }
    }
    if (prefix === current.length) return { delta: [], gapDetected: false, changed: true }

    if (prefix === previous.length - 1) {
      const old = previous[prefix]
      const next = current[prefix]
      if (old !== undefined && next !== undefined && isGrowingCorrection(old, next)) {
        return {
          delta: current.slice(prefix + 1),
          correction: { old, next },
          gapDetected: false,
          changed: true,
        }
      }
    }

    const overlap = suffixPrefixOverlap(previous, current)
    if (overlap > 0) {
      return { delta: current.slice(overlap), gapDetected: false, changed: true }
    }
    const historyOverlap = suffixPrefixOverlap([...this.committedTail, ...this.pending], current)
    if (historyOverlap > 0) {
      return { delta: current.slice(historyOverlap), gapDetected: false, changed: true }
    }
    return { delta: current, gapDetected: this.pending.length > 0, changed: true }
  }

  private flushInto(candidates: SegmentCandidate[], boundary: BoundaryReason, mediaMs: number): void {
    if (this.pending.length === 0) return
    const source = joinCaptionTokens(this.pending)
    if (source.length === 0) return
    candidates.push({
      id: this.nextCandidateId,
      revision: this.revision,
      source,
      boundary,
      startMediaMs: this.startMediaMs,
      endMediaMs: mediaMs,
    })
    this.nextCandidateId += 1
    this.committedTail.push(...this.pending)
    if (this.committedTail.length > 40) this.committedTail.splice(0, this.committedTail.length - 40)
    this.pending = []
    this.pendingStartedAt = -1
    this.lastChangedAt = -1
    this.startMediaMs = mediaMs
    this.revision += 1
  }
}
