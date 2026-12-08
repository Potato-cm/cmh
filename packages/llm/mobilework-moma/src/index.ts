/** MoMA-only LLM adapter plugin. */
import type { Context } from '@deepseek-ai/cordis'
import { MomaAdapter } from './adapter.ts'
import { MomaModelCatalog } from './catalog.ts'
import type { Config, MomaProviderProfile } from './config.ts'
import { MomaPolicyClient } from './policy.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    mobileworkAccount: {
      resolveAccessToken(signal?: AbortSignal): Promise<string>
    }
  }
}

export { MomaAdapter } from './adapter.ts'
export type { MomaAdapterOptions } from './adapter.ts'
export { MomaModelCatalog } from './catalog.ts'
export { ConfigSchema, ConfigSchema as Config } from './config.ts'
export type { Config as ConfigOptions, Options, MomaProviderProfile } from './config.ts'
export { MomaPolicyClient } from './policy.ts'
export type { DecryptConfig } from './policy.ts'
export type { MomaStreamEnd, MomaTraceContext } from './trace.ts'

export const name = 'llm-mobilework-moma'
export const inject = ['llm', 'mobileworkAccount']

function routeProfile(config: Config): MomaProviderProfile {
  const providers = config.providers.get()
  const profile = providers.moma
  if (profile === undefined) throw new Error('llm-mobilework-moma: providers.moma is required')
  new URL(profile.baseURL)
  new URL(profile.catalog.url)
  return profile
}

/** Register the single MoMA provider route and own its catalog refresh loop. */
export function apply(ctx: Context, config: Config): void {
  const profile = routeProfile(config)
  const resolveToken = (signal?: AbortSignal): Promise<string> => ctx.mobileworkAccount.resolveAccessToken(signal)
  const catalog = new MomaModelCatalog(profile, resolveToken)
  const policy = new MomaPolicyClient(profile, resolveToken)
  const adapter = new MomaAdapter({ ctx, profile, resolveToken, catalog, policy })

  ctx.effect(() => ctx.llm.registerAdapter(['moma'], adapter), 'llm-mobilework-moma: register adapter')

  if (profile.catalog.refreshOnStart === true) {
    void catalog.refresh().catch((error: unknown) => {
      ctx.logger.warn('llm-mobilework-moma: initial model catalog refresh failed')
      ctx.logger.warn(error)
    })
  }
  const interval = profile.catalog.refreshIntervalMs ?? 300_000
  if (interval > 0) {
    const timer = setInterval(() => {
      void catalog.refresh().catch((error: unknown) => {
        ctx.logger.warn('llm-mobilework-moma: model catalog refresh failed')
        ctx.logger.warn(error)
      })
    }, interval)
    ctx.effect(() => () => { clearInterval(timer) }, 'llm-mobilework-moma: catalog refresh timer')
  }
}
