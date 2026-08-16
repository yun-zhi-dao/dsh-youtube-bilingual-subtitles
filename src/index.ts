import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-llm'
import { BridgeHttpRoute, SubtitleBridge } from './route.js'
import { DshSubtitleTranslator } from './translator.js'

export const name = 'youtube-bilingual-subtitles'
export const inject = ['webServer', 'llm']

export interface Config {
  provider: string
  model: string
  routePrefix: string
  extensionOrigin: string
  requestTimeoutMs: number
  maxOutputTokens: number
  maxBodyBytes: number
  maxSessions: number
  cacheEntries: number
  idleFlushMs: number
  maxWaitMs: number
  minWords: number
  maxWords: number
  maxChars: number
}

export const Config: Schema<Config> = Schema.object({
  provider: Schema.string().default('deepseek-official'),
  model: Schema.string().default('deepseek-v4-flash'),
  routePrefix: Schema.string().default('/youtube-bilingual/v1'),
  extensionOrigin: Schema.string().default('chrome-extension://kpfjmkjdcamgkgcdphonkhpaihbmlojm'),
  requestTimeoutMs: Schema.number().default(8_000),
  maxOutputTokens: Schema.number().default(1_200),
  maxBodyBytes: Schema.number().default(16_384),
  maxSessions: Schema.number().default(32),
  cacheEntries: Schema.number().default(256),
  idleFlushMs: Schema.number().default(850),
  maxWaitMs: Schema.number().default(3_500),
  minWords: Schema.number().default(4),
  maxWords: Schema.number().default(32),
  maxChars: Schema.number().default(220),
})

function assertConfig(config: Config): void {
  if (!/^\/[A-Za-z0-9/_-]+$/.test(config.routePrefix) || config.routePrefix.endsWith('/')) {
    throw new Error('youtube-bilingual-subtitles: routePrefix must be an absolute path without a trailing slash')
  }
  if (!/^chrome-extension:\/\/[a-p]{32}$/.test(config.extensionOrigin)) {
    throw new Error('youtube-bilingual-subtitles: extensionOrigin must be one exact Chrome extension origin')
  }
  const positive = [
    config.requestTimeoutMs,
    config.maxOutputTokens,
    config.maxBodyBytes,
    config.maxSessions,
    config.cacheEntries,
    config.idleFlushMs,
    config.maxWaitMs,
    config.minWords,
    config.maxWords,
    config.maxChars,
  ]
  if (positive.some(value => !Number.isSafeInteger(value) || value <= 0)) {
    throw new Error('youtube-bilingual-subtitles: numeric config values must be positive safe integers')
  }
  if (config.minWords > config.maxWords || config.idleFlushMs > config.maxWaitMs) {
    throw new Error('youtube-bilingual-subtitles: segmentation thresholds are inconsistent')
  }
}

export function apply(ctx: Context, config: Config): void {
  assertConfig(config)
  if (ctx.webServer.host !== '127.0.0.1') {
    throw new Error('youtube-bilingual-subtitles refuses to load unless the Harness Web server is loopback-only')
  }
  const translator = new DshSubtitleTranslator(ctx, {
    provider: config.provider,
    model: config.model,
    timeoutMs: config.requestTimeoutMs,
    maxOutputTokens: config.maxOutputTokens,
    cacheEntries: config.cacheEntries,
  })
  const options = {
    routePrefix: config.routePrefix,
    extensionOrigin: config.extensionOrigin,
    provider: config.provider,
    model: config.model,
    maxBodyBytes: config.maxBodyBytes,
    maxSessions: config.maxSessions,
    segmenter: {
      idleFlushMs: config.idleFlushMs,
      maxWaitMs: config.maxWaitMs,
      minWords: config.minWords,
      maxWords: config.maxWords,
      maxChars: config.maxChars,
    },
  }
  const bridge = new SubtitleBridge(translator, options)
  const route = new BridgeHttpRoute(bridge, options)
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: config.routePrefix, handler: route.handle }),
    'youtube-bilingual-subtitles: HTTP bridge',
  )
}

export { BridgeHttpRoute, SubtitleBridge } from './route.js'
export { StreamingSegmenter } from './segmenter.js'
export { DshSubtitleTranslator, parseModelTranslation } from './translator.js'
export * from './protocol.js'
