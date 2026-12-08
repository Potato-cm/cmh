/** MobileWork account service owning the default SIM sign-in flow. */
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import type { AuthorizationSession } from '@deepseek-ai/dsh-authorization'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { headlessInteraction } from './interaction.ts'
import {
  finishLogin, getRemainTokenCount, getUsagePageUrl, maskPhone, pollResult, probeSession,
  remoteLogout, SimProtocolError, triggerPush, validateBaseUrl,
} from './protocol.ts'
import type {
  MobileworkView, SimAttemptView, SimBalanceResult, SimProbeStatus,
  SimSignInChallenge, SimSignInErrorCode, SimUsageUrlResult,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    mobileworkAccount: MobileworkAccount
  }
}

const KEY = credentialKey('mobilework-account', 'default')
const DEEPSEEK_KEY = credentialKey('deepseek-account-platform', 'default')

const grant = z.object({
  version: z.literal(1),
  token: z.string().min(1),
  issuer: z.string().min(1),
  authorization: z.string().min(1).optional(),
  user: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
})

/** Validated deployment choices; no base URL has a built-in default. */
export interface Config {
  /** Full auth base including the rbacmgr mount path. */
  baseUrl: string
  /** OIDC client id sent with each SIM result poll. */
  clientId: string
  /** OIDC client type sent with each SIM result poll. */
  clientType?: string
  /** Client version forwarded as `X-MW-Version` and to the legitimacy check. */
  clientVersion?: string
  /** Delay between SIM result polls. */
  pollIntervalMs?: number
  /** Total time allowed for a phone confirmation. */
  waitTimeoutMs?: number
  /** Timeout for each individual backend request. */
  requestTimeoutMs?: number
  /** Whether a failed installation legitimacy check blocks sign-in. */
  packageLegitimacyEnforce?: boolean
  /** OIDC client id used for the WEB temporary authorization code. */
  oidcClientId?: string
  /** Optional redirect URI included in the WEB authorization request. */
  usageRedirectUri?: string
  /** Interval between session liveness probes while a grant is stored. */
  sessionProbeIntervalMs?: number
  /** Timeout for a single session liveness probe. */
  sessionProbeTimeoutMs?: number
  /** Timeout for the best-effort remote logout request. */
  logoutTimeoutMs?: number
  /** Timeout for balance and WEB authorization requests. */
  balanceTimeoutMs?: number
}

/** Runtime validation for deployment-varying SIM settings. */
const Config = Schema.object({
  baseUrl: Schema.string().default(''),
  clientId: Schema.string().default(''),
  clientType: Schema.string().default('MOBILEWORK'),
  clientVersion: Schema.string().default(''),
  pollIntervalMs: Schema.number().min(1_000).max(10_000).step(1).default(2_000),
  waitTimeoutMs: Schema.number().min(1_000).max(120_000).step(1).default(57_000),
  requestTimeoutMs: Schema.number().min(1_000).max(60_000).step(1).default(15_000),
  packageLegitimacyEnforce: Schema.boolean().default(true),
  oidcClientId: Schema.string().default(''),
  usageRedirectUri: Schema.string().default(''),
  sessionProbeIntervalMs: Schema.number().min(30_000).max(3_600_000).step(1).default(900_000),
  sessionProbeTimeoutMs: Schema.number().min(1_000).max(30_000).step(1).default(10_000),
  logoutTimeoutMs: Schema.number().min(1_000).max(30_000).step(1).default(5_000),
  balanceTimeoutMs: Schema.number().min(1_000).max(30_000).step(1).default(10_000),
})

/** Fully resolved configuration with required deployment values. */
export interface ResolvedConfig extends Config {
  readonly baseUrl: string
  readonly clientId: string
  readonly clientType: string
  readonly clientVersion: string
  readonly pollIntervalMs: number
  readonly waitTimeoutMs: number
  readonly requestTimeoutMs: number
  readonly packageLegitimacyEnforce: boolean
  readonly oidcClientId: string
  readonly usageRedirectUri: string
  readonly sessionProbeIntervalMs: number
  readonly sessionProbeTimeoutMs: number
  readonly logoutTimeoutMs: number
  readonly balanceTimeoutMs: number
}

interface Attempt {
  readonly id: string
  readonly phone: string
  readonly controller: AbortController
  view: SimAttemptView
  ant?: string | undefined
  dog?: unknown
  running: Promise<void>
  done: Promise<void>
}

/** Owns the SIM attempt, its grant, and client-safe sign-in state. */
export class MobileworkAccount extends TypertRemoteService {
  static inject = ['credentials', 'authorization']
  static Config = Config
  private readonly host: Context
  private readonly config: ResolvedConfig
  private attempt: Attempt | undefined
  private lastView: SimAttemptView | null = null

  /** @param ctx - Host with authorization and credentials services. @param config - deployment options. */
  constructor(ctx: Context, config: Config = {} as Config) {
    super(ctx, 'mobileworkAccount', { namespace: 'mobilework' })
    this.host = ctx
    const resolved = Config(config)
    this.config = { ...resolved, baseUrl: validateBaseUrl(resolved.baseUrl, 'baseUrl') }
    ctx.authorization.registerFlow({
      key: KEY,
      label: 'MobileWork',
      methods: [{ id: 'sim', label: 'SIM 快捷认证' }],
      run: (session) => {
        const attempt = this.attempt
        if (attempt === undefined) return Promise.reject(new SimProtocolError('protocol', 'no active SIM attempt'))
        attempt.running = this.perform(attempt, session)
        return attempt.running
      },
    })
    ctx.effect(() => {
      const timer = setInterval(() => { void this.probeSession().catch(() => undefined) }, this.config.sessionProbeIntervalMs)
      return () => { clearInterval(timer) }
    }, 'mobilework: periodic session probe')
  }

  async [Service.init](): Promise<void> {
    const record = await this.host.credentials.readRecord(KEY)
    if (record === undefined) return
    if (record.kind !== 'grant' || !grant.safeParse(record.payload).success) {
      throw new SimProtocolError('storage', 'stored MobileWork grant is invalid')
    }
  }

  /** Read stored-credential presence and the latest client-safe attempt.
   * @returns current credential presence and the latest attempt view.
   */
  @Remote
  async getState(): Promise<MobileworkView> {
    const record = await this.host.credentials.readRecord(KEY)
    const parsed = record?.kind === 'grant' ? grant.safeParse(record.payload) : undefined
    if (record !== undefined && (record.kind !== 'grant' || parsed?.success !== true)) {
      throw new SimProtocolError('storage', 'stored MobileWork grant is invalid')
    }
    const rawUser = parsed?.success === true ? parsed.data.user : undefined
    const user = rawUser === undefined ? undefined : {
      ...(typeof rawUser.realName === 'string' ? { realName: rawUser.realName } : {}),
      ...(typeof rawUser.userName === 'string' ? { userName: rawUser.userName } : {}),
      ...(typeof rawUser.phoneNumber === 'string' ? { phoneNumber: maskPhone(rawUser.phoneNumber) } : {}),
      ...(typeof rawUser.orgName === 'string' ? { orgName: rawUser.orgName } : {}),
    }
    return {
      status: record === undefined ? 'signed-out' : 'credential-stored',
      attempt: this.attempt?.view ?? this.lastView,
      ...(user === undefined ? {} : { user }),
    }
  }

  /** Start a SIM push, or retry the push with a completed slider challenge.
   * @param phone - full MobileWork phone number, kept on the Host side.
   * @param challenge - optional completed slider answer from the renderer.
   * @returns client-safe state after the attempt settles.
   */
  @Remote
  async startSimSignIn(phone: string, challenge?: SimSignInChallenge): Promise<MobileworkView> {
    const trimmed = phone.trim()
    if (!trimmed) return this.failedView('rejected')
    if (!this.config.baseUrl || !this.config.clientId) return this.failedView('config')
    if (await this.host.credentials.readRecord(DEEPSEEK_KEY) !== undefined) return this.failedView('conflict')
    await this.cancelSimSignIn()

    const dog = challenge ? parseDog(challenge.dogJson) : undefined
    const controller = new AbortController()
    const id = randomUUID()
    const attempt: Attempt = {
      id,
      phone: trimmed,
      controller,
      ant: challenge?.ant,
      dog,
      view: { id, phase: 'initializing', phone: maskPhone(trimmed) },
      running: Promise.resolve(),
      done: Promise.resolve(),
    }
    this.attempt = attempt
    const begin = this.host.authorization.begin({
      key: KEY,
      method: 'sim',
      signal: controller.signal,
      interaction: headlessInteraction,
    })
    attempt.done = begin.then(() => {}, () => {})
    await attempt.done
    await attempt.running
    return this.getState()
  }

  /** Cancel the active SIM attempt without writing a grant.
   * @returns client-safe state after cancellation.
   */
  @Remote
  async cancelSimSignIn(): Promise<MobileworkView> {
    const attempt = this.attempt
    if (attempt === undefined) {
      this.lastView = null
      return this.getState()
    }
    attempt.controller.abort()
    this.host.authorization.cancel(KEY)
    await attempt.done
    await attempt.running
    this.attempt = undefined
    return this.getState()
  }

  private async readGrant(): Promise<{ token: string; authorization?: string } | undefined> {
    const record = await this.host.credentials.readRecord(KEY)
    if (record?.kind !== 'grant') return undefined
    const parsed = grant.safeParse(record.payload)
    if (!parsed.success) return undefined
    return { token: parsed.data.token, ...(parsed.data.authorization ? { authorization: parsed.data.authorization } : {}) }
  }

  /** Resolve the current access token for Host-only model providers.
   * @returns the signed-in OIDC token.
   */
  async resolveAccessToken(): Promise<string> {
    const stored = await this.readGrant()
    if (stored === undefined) throw new SimProtocolError('storage', 'MobileWork is not signed in')
    return stored.token
  }

  /** Clear the grant only when the stored token still matches the probed token.
   * The token is the generation marker: a concurrent sign-in commits a different
   * token, so an in-flight expired probe must not delete the newer grant.
   * @param probedToken - token the liveness result was computed against.
   * @returns whether the grant was actually removed.
   */
  private async clearGrantIfCurrent(probedToken: string): Promise<boolean> {
    const record = await this.host.credentials.readRecord(KEY)
    if (record?.kind !== 'grant') return false
    const parsed = grant.safeParse(record.payload)
    if (!parsed.success || parsed.data.token !== probedToken) return false
    await this.host.credentials.deleteRecord(KEY)
    this.lastView = null
    return true
  }

  /** Clear the grant unconditionally for an explicit user sign-out. */
  private async clearGrant(): Promise<void> {
    const record = await this.host.credentials.readRecord(KEY)
    if (record !== undefined) await this.host.credentials.deleteRecord(KEY)
    this.lastView = null
  }

  /** Probe the stored session and clear only explicitly expired credentials.
   * @returns client-safe liveness status.
   */
  @Remote
  async probeSession(): Promise<SimProbeStatus> {
    const stored = await this.readGrant()
    if (stored === undefined) return 'expired'
    const status = await probeSession(this.config, stored.token, AbortSignal.any([]), stored.authorization)
    if (status === 'expired') await this.clearGrantIfCurrent(stored.token)
    return status
  }

  /** Read the current month's remaining token balance without exposing the token.
   * @returns client-safe balance result.
   */
  @Remote
  async getRemainTokenCount(): Promise<SimBalanceResult> {
    const stored = await this.readGrant()
    if (stored === undefined) return { ok: false, error: 'not signed in' }
    return getRemainTokenCount(this.config, stored.token, AbortSignal.any([]), stored.authorization)
  }

  /** Build the authenticated "my usage" page URL for the caller to open.
   * @returns client-safe URL result.
   */
  @Remote
  async getUsagePageUrl(): Promise<SimUsageUrlResult> {
    const stored = await this.readGrant()
    if (stored === undefined) return { ok: false, error: 'not signed in' }
    return getUsagePageUrl(this.config, stored.token, AbortSignal.any([]), stored.authorization)
  }

  /** Invalidate the server session best-effort, then remove the stored grant.
   * @returns client-safe signed-out state.
   */
  @Remote
  async signOut(): Promise<MobileworkView> {
    await this.cancelSimSignIn()
    const stored = await this.readGrant()
    if (stored !== undefined) await remoteLogout(this.config, stored.token, AbortSignal.any([]), stored.authorization)
    await this.clearGrant()
    return this.getState()
  }

  private async perform(attempt: Attempt, session: AuthorizationSession): Promise<void> {
    try {
      this.update(attempt, 'pushing')
      const pushed = await triggerPush(this.config, attempt.phone, { ant: attempt.ant, dog: attempt.dog }, session.signal)
      if (pushed.kind === 'slider') {
        this.update(attempt, 'slider-required', { slider: pushed.slider })
        return
      }
      if (pushed.kind === 'error') {
        this.update(attempt, 'failed', { errorCode: 'rejected', errorMessage: clientMessage(pushed.message) })
        return
      }
      this.update(attempt, 'waiting-confirmation')
      const polled = await pollResult(this.config, attempt.phone, pushed.state, session.signal)
      if (polled.kind === 'error') {
        this.update(attempt, 'failed', { errorCode: 'rejected', errorMessage: clientMessage(polled.message) })
        return
      }
      this.update(attempt, 'committing')
      const authorization = await finishLogin(this.config, polled.data, session.signal)
      await session.commit({
        kind: 'grant',
        payload: {
          version: 1, token: polled.data.token, issuer: this.config.baseUrl, authorization,
          ...(polled.data.user === undefined ? {} : { user: polled.data.user }),
        },
      })
      this.update(attempt, 'succeeded')
    } catch (error) {
      const code: SimSignInErrorCode = error instanceof SimProtocolError ? error.code : 'network'
      const message = error instanceof Error ? error.message : 'SIM request failed'
      console.warn('[mobilework-account] login failed', { stage: attempt.view.phase, code, message })
      this.update(attempt, attempt.controller.signal.aborted ? 'cancelled' : 'failed', {
        errorCode: code,
        ...(attempt.controller.signal.aborted ? {} : { errorMessage: clientMessage(message) }),
      })
    }
  }

  private update(attempt: Attempt, phase: SimAttemptView['phase'], extra: Partial<SimAttemptView> = {}): void {
    attempt.view = { ...attempt.view, phase, ...extra }
    this.lastView = attempt.view
  }

  private async failedView(code: SimSignInErrorCode, errorMessage?: string): Promise<MobileworkView> {
    const record = await this.host.credentials.readRecord(KEY)
    return {
      status: record === undefined ? 'signed-out' : 'credential-stored',
      attempt: {
        id: randomUUID(),
        phase: 'failed',
        phone: '***',
        errorCode: code,
        ...(errorMessage ? { errorMessage } : {}),
      },
    }
  }
}

function clientMessage(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  return trimmed.replace(/\d{11}/g, value => `${value.slice(0, 3)}***${value.slice(-4)}`).slice(0, 240)
}

function parseDog(raw: string): unknown {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed
  } catch (error) {
    throw new SimProtocolError('protocol', 'slider trace is not valid JSON', { cause: error })
  }
}

export default MobileworkAccount
