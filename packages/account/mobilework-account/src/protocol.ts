/** MobileWork SIM backend protocol. No response body or token is logged. */
import { createHash, randomBytes } from 'node:crypto'
import type { ResolvedConfig } from './index.ts'
import type {
  PollOutcome, PushOutcome, SimBalanceResult, SimCaptcha, SimProbeStatus,
  SimSignInErrorCode, SimSlider, SimTokenData, SimUsageUrlResult,
} from './types.ts'

/** Bounded protocol failure with a client-safe classification. */
export class SimProtocolError extends Error {
  constructor(readonly code: SimSignInErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SimProtocolError'
  }
}

const MAX_BODY_BYTES = 256 * 1024
const BEARER = 'Bearer '

/** Phone logging keeps only the first three and last four digits.
 * @param phone - full phone number submitted by the caller.
 * @returns masked phone number safe for client views.
 */
export function maskPhone(phone: string): string {
  const value = phone.trim()
  if (value.length >= 7) return `${value.slice(0, 3)}***${value.slice(-4)}`
  if (value.length >= 3) return `${value.slice(0, 3)}***`
  return '***'
}

/** Accept an HTTP(S) base URL with an optional mount path and no credentials.
 * @param value - configured URL, possibly empty when the deployment is unconfigured.
 * @param field - config field name used in error messages.
 * @returns normalized URL without a trailing slash.
 */
export function validateBaseUrl(value: string, field: 'baseUrl'): string {
  if (!value.trim()) return ''
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new SimProtocolError('config', `${field} must be an absolute URL`, { cause: error })
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SimProtocolError('config', `${field} must use HTTP(S)`)
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new SimProtocolError('config', `${field} must not contain credentials, query or fragment`)
  }
  return url.href.replace(/\/+$/, '')
}

interface Envelope {
  readonly code: number
  readonly data: unknown
  readonly message: string
}

async function readEnvelope(response: Response): Promise<Envelope> {
  const text = await response.text()
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new SimProtocolError('protocol', 'response too large')
  let value: unknown
  try {
    const parsed: unknown = JSON.parse(text)
    value = parsed
  } catch (error) {
    throw new SimProtocolError('protocol', 'invalid JSON response', { cause: error })
  }
  if (typeof value !== 'object' || value === null) throw new SimProtocolError('protocol', 'invalid response envelope')
  const record = value as Record<string, unknown>
  return {
    code: Number(record.code),
    data: record.data,
    message: typeof record.message === 'string' ? record.message : '',
  }
}

async function readJson(response: Response): Promise<Envelope> {
  if (!response.ok) throw new SimProtocolError('network', `HTTP ${String(response.status)}`)
  return readEnvelope(response)
}

function requestSignal(signal: AbortSignal, timeoutMs: number): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
}

function requestHeaders(config: ResolvedConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.clientVersion) headers['X-MW-Version'] = config.clientVersion
  return headers
}

async function postEnvelope(url: string, body: unknown, config: ResolvedConfig, signal: AbortSignal,
  authorization?: string, timeoutMs = config.requestTimeoutMs): Promise<Envelope> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        ...requestHeaders(config),
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify(body),
      signal: requestSignal(signal, timeoutMs),
      redirect: 'error',
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new SimProtocolError('network', 'SIM request failed', { cause: error })
  }
  return readJson(response)
}

/** Submit the SIM push, including an optional completed slider challenge.
 * @param config - resolved deployment configuration.
 * @param phone - full MobileWork phone number.
 * @param challenge - optional completed slider answer.
 * @param signal - caller cancellation signal.
 * @returns state, slider challenge, or a client-safe error.
 */
export async function triggerPush(config: ResolvedConfig, phone: string,
  challenge: { ant?: string | undefined; dog?: unknown } | undefined, signal: AbortSignal): Promise<PushOutcome> {
  const body: Record<string, unknown> = { cat: phone }
  if (challenge?.ant) body.ant = challenge.ant
  if (challenge?.dog !== undefined) body.dog = challenge.dog
  let envelope: Envelope
  try {
    envelope = await postEnvelope(`${config.baseUrl}/www/auth/login/sim`, body, config, signal)
  } catch (error) {
    if (signal.aborted) throw error
    return { kind: 'error', message: 'SIM push failed' }
  }
  if (envelope.code === 302) {
    const state = typeof envelope.data === 'string' ? envelope.data.trim() : ''
    return state ? { kind: 'state', state } : { kind: 'error', message: 'SIM push response is missing state' }
  }
  if (envelope.code === 4006) {
    const record = envelope.data as { id?: unknown; captcha?: unknown } | null
    const value = record?.captcha
    if (typeof record?.id !== 'string' || typeof value !== 'object' || value === null) {
      return { kind: 'error', message: 'SIM slider response is invalid' }
    }
    const captcha = value as Partial<SimCaptcha>
    if (typeof captcha.type !== 'string' || typeof captcha.backgroundImage !== 'string'
      || typeof captcha.templateImage !== 'string') {
      return { kind: 'error', message: 'SIM slider response is invalid' }
    }
    const slider: SimSlider = {
      id: record.id,
      captcha: {
        type: captcha.type,
        backgroundImage: captcha.backgroundImage,
        templateImage: captcha.templateImage,
        ...(typeof captcha.backgroundImageTag === 'string' ? { backgroundImageTag: captcha.backgroundImageTag } : {}),
        ...(typeof captcha.templateImageTag === 'string' ? { templateImageTag: captcha.templateImageTag } : {}),
        ...(typeof captcha.backgroundImageWidth === 'number' ? { backgroundImageWidth: captcha.backgroundImageWidth } : {}),
        ...(typeof captcha.backgroundImageHeight === 'number' ? { backgroundImageHeight: captcha.backgroundImageHeight } : {}),
        ...(typeof captcha.templateImageWidth === 'number' ? { templateImageWidth: captcha.templateImageWidth } : {}),
        ...(typeof captcha.templateImageHeight === 'number' ? { templateImageHeight: captcha.templateImageHeight } : {}),
      },
    }
    return { kind: 'slider', slider }
  }
  return { kind: 'error', message: envelope.message || 'SIM push was rejected' }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort(): void {
      clearTimeout(timer)
      reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function parseToken(data: unknown): SimTokenData | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as Record<string, unknown>
  if (typeof record.token !== 'string') return null
  const raw = record.token.trim()
  if (!raw) return null
  const match = /^bearer\s+(.+)$/i.exec(raw)
  const token = match?.[1]?.trim() || raw
  if (!token) return null
  const user = typeof record.user === 'object' && record.user !== null
    ? record.user as Record<string, string | number | boolean | null>
    : undefined
  return {
    token,
    rawToken: raw,
    ...(typeof record.tokenHead === 'string' ? { tokenHead: record.tokenHead } : {}),
    ...(user === undefined ? {} : { user }),
  }
}

/** Poll until the phone confirms, a terminal code arrives, or the deadline expires.
 * @param config - resolved deployment configuration.
 * @param phone - full MobileWork phone number.
 * @param state - one-time state returned by the push endpoint.
 * @param signal - caller cancellation signal.
 * @returns token data or a client-safe error.
 */
export async function pollResult(config: ResolvedConfig, phone: string, state: string, signal: AbortSignal): Promise<PollOutcome> {
  const body = {
    phoneNumber: phone,
    captcha: 'LOGIN',
    clientId: config.clientId,
    clientType: config.clientType,
    state,
  }
  const url = `${config.baseUrl}/www/auth/login/sim/result`
  const deadline = Date.now() + config.waitTimeoutMs
  while (Date.now() < deadline) {
    let envelope: Envelope
    try {
      envelope = await postEnvelope(url, body, config, signal)
    } catch (error) {
      if (signal.aborted) throw error
      await sleep(config.pollIntervalMs, signal)
      continue
    }
    if (envelope.code === 200) {
      const data = parseToken(envelope.data)
      return data ? { kind: 'token', data } : { kind: 'error', message: 'SIM result response is missing token' }
    }
    if (envelope.code === 302) {
      await sleep(config.pollIntervalMs, signal)
      continue
    }
    return { kind: 'error', message: envelope.message || 'SIM login was rejected' }
  }
  throw new SimProtocolError('timeout', 'SIM confirmation timed out')
}

async function getAuthorized(url: string, authorization: string, config: ResolvedConfig, signal: AbortSignal,
  timeoutMs = config.requestTimeoutMs): Promise<Envelope> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: authorization },
      signal: requestSignal(signal, timeoutMs),
      redirect: 'error',
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new SimProtocolError('network', 'SIM profile request failed', { cause: error })
  }
  return readJson(response)
}

/** Fail-closed profile and installation checks shared by every login channel.
 * @param config - resolved deployment configuration.
 * @param tokenData - normalized token plus its original shape.
 * @param signal - caller cancellation signal.
 * @returns the Authorization header accepted by the plaintext profile check.
 */
export async function finishLogin(config: ResolvedConfig, tokenData: SimTokenData, signal: AbortSignal): Promise<string> {
  const candidates = [`${BEARER}${tokenData.token}`]
  if (tokenData.rawToken !== undefined && !candidates.includes(tokenData.rawToken)) candidates.push(tokenData.rawToken)
  if (tokenData.tokenHead !== undefined) {
    const composed = `${tokenData.tokenHead.trim()} ${tokenData.token}`
    if (!candidates.includes(composed)) candidates.push(composed)
  }
  let info: Envelope | undefined
  let acceptedAuthorization: string | undefined
  let lastError: unknown
  for (const [index, candidate] of candidates.entries()) {
    try {
      const response = await getAuthorized(`${config.baseUrl}/gm/user/mw/info`, candidate, config, signal)
      if (response.code === 200) {
        info = response
        acceptedAuthorization = candidate
        console.info('[mobilework-account] userinfo token shape accepted', { candidate: index + 1 })
        break
      }
      lastError = new SimProtocolError('rejected', response.message || 'profile request was rejected')
    } catch (error) {
      if (signal.aborted) throw error
      lastError = error
    }
  }
  if (info === undefined) {
    if (lastError instanceof Error) throw lastError
    throw new SimProtocolError('rejected', 'profile request was rejected')
  }
  const profile = info.data as { beta?: unknown } | null
  const beta = profile?.beta === true

  try {
    await postEnvelope(`${config.baseUrl}/gm/user/mw/info`, {}, config, signal, acceptedAuthorization)
  } catch (_encryptedProfileFailed) {
    // The encrypted profile is best-effort; the plaintext profile already established the identity.
  }

  if (!config.packageLegitimacyEnforce || beta) return acceptedAuthorization ?? `${BEARER}${tokenData.token}`
  let available: Envelope
  try {
    available = await postEnvelope(`${config.baseUrl}/ota/management/api/v1/webversion/available`, {
      versionName: config.clientVersion,
    }, config, signal, acceptedAuthorization)
  } catch (error) {
    // A 5xx from the entitlement service is an outage, not a rejection: let the user in.
    if (error instanceof SimProtocolError && error.code === 'network' && error.message.startsWith('HTTP 5')) {
      console.warn('[mobilework-account] package legitimacy check unavailable', { status: error.message })
      return acceptedAuthorization ?? `${BEARER}${tokenData.token}`
    }
    throw error
  }
  if (available.code === 0 || available.code === 200) return acceptedAuthorization ?? `${BEARER}${tokenData.token}`
  if (available.code >= 500) {
    console.warn('[mobilework-account] package legitimacy check unavailable', { code: available.code })
    return acceptedAuthorization ?? `${BEARER}${tokenData.token}`
  }
  throw new SimProtocolError('rejected', available.message || 'installation is not permitted')
}

/** Probe the stored session without destroying it on a transient outage.
 * @param config - resolved deployment configuration.
 * @param token - normalized MobileWork access token.
 * @param signal - caller cancellation signal.
 * @param authorization - precomputed bearer header for the caller's MobileWork session.
 * @returns `active`, `expired`, or `unknown` for transport and server faults.
 */
export async function probeSession(config: ResolvedConfig, token: string, signal: AbortSignal,
  authorization = `${BEARER}${token}`): Promise<SimProbeStatus> {
  let response: Response
  try {
    response = await fetch(`${config.baseUrl}/gm/client/ping`, {
      method: 'GET',
      headers: { Authorization: authorization, 'Cache-Control': 'no-cache' },
      signal: requestSignal(signal, config.sessionProbeTimeoutMs),
      redirect: 'error',
    })
  } catch (error) {
    if (signal.aborted) throw error
    return 'unknown'
  }
  if (response.status === 401 || response.status === 403) return 'expired'
  if (!response.ok) return 'unknown'
  try {
    return (await readEnvelope(response)).code === 200 ? 'active' : 'expired'
  } catch (_invalidProbeResponse) {
    return 'unknown'
  }
}

/** Best-effort server-side logout; local credential cleanup always follows.
 * @param config - resolved deployment configuration.
 * @param token - normalized MobileWork access token.
 * @param signal - caller cancellation signal.
 * @param authorization - optional bearer header override for the caller's MobileWork session.
 * @returns after the request succeeds, fails, or times out.
 */
export async function remoteLogout(config: ResolvedConfig, token: string, signal: AbortSignal,
  authorization?: string): Promise<void> {
  const url = `${config.baseUrl}/gm/user/logout?access_token=${encodeURIComponent(token)}`
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: authorization ? { Authorization: authorization } : {},
      signal: requestSignal(signal, config.logoutTimeoutMs),
      redirect: 'error',
    })
    if (!response.ok) console.warn('[mobilework-account] remote logout failed', { status: response.status })
  } catch (error) {
    if (signal.aborted) throw error
    console.warn('[mobilework-account] remote logout failed', { kind: 'network' })
  }
}

/** Read the current month's remaining token balance.
 * @param config - resolved deployment configuration.
 * @param token - normalized MobileWork access token.
 * @param signal - caller cancellation signal.
 * @param authorization - precomputed bearer header for the caller's MobileWork session.
 * @returns a client-safe balance or failure without exposing the token.
 */
export async function getRemainTokenCount(config: ResolvedConfig, token: string, signal: AbortSignal,
  authorization = `${BEARER}${token}`): Promise<SimBalanceResult> {
  try {
    const envelope = await postEnvelope(`${new URL(config.baseUrl).origin}/mw2yunxi/tokensmgr/api/tokensCheck/getRemainTokenCount`,
      {}, config, signal, authorization, config.balanceTimeoutMs)
    if (envelope.code !== 200) return { ok: false, error: envelope.message || 'balance request failed' }
    const data = envelope.data
    if (typeof data === 'number' && Number.isFinite(data)) return { ok: true, balance: data }
    if (typeof data === 'string' && data.trim()) {
      const parsed = Number(data.trim())
      if (Number.isFinite(parsed)) return { ok: true, balance: parsed }
    }
    return { ok: true, balance: null }
  } catch (error) {
    if (signal.aborted) throw error
    return { ok: false, error: 'balance request failed' }
  }
}

/** Build the authenticated "my usage" page URL through a WEB temporary code.
 * @param config - resolved deployment configuration.
 * @param token - normalized MobileWork access token.
 * @param signal - caller cancellation signal.
 * @param authorization - precomputed bearer header for the caller's MobileWork session.
 * @returns a client-safe URL that the caller opens in the appropriate browser surface.
 */
export async function getUsagePageUrl(config: ResolvedConfig, token: string, signal: AbortSignal,
  authorization = `${BEARER}${token}`): Promise<SimUsageUrlResult> {
  const clientId = config.oidcClientId || config.clientId
  if (!clientId) return { ok: false, error: 'OIDC client id is not configured' }
  const state = randomBytes(32).toString('base64url')
  const nonce = randomBytes(32).toString('base64url')
  const verifier = randomBytes(64).toString('base64url')
  const payload: Record<string, string> = {
    response_type: 'code',
    client_id: clientId,
    state,
    nonce,
    target: 'WEB',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }
  if (config.usageRedirectUri) payload.redirect_uri = config.usageRedirectUri
  try {
    const envelope = await postEnvelope(`${config.baseUrl}/gm/oauth/code`, payload, config, signal,
      authorization, config.balanceTimeoutMs)
    if (envelope.code !== 200) return { ok: false, error: envelope.message || 'WEB authorization failed' }
    const data = envelope.data
    if (typeof data !== 'object' || data === null) return { ok: false, error: 'WEB authorization response is invalid' }
    const record = data as Record<string, unknown>
    const fields = ['state', 'code', 'grant_type'] as const
    if (fields.some(field => typeof record[field] !== 'string' || record[field] === '')) {
      return { ok: false, error: 'WEB authorization response is invalid' }
    }
    const query = new URLSearchParams({
      state,
      code_verifier: verifier,
      code: record.code as string,
      grant_type: record.grant_type as string,
      platform: 'mobilework',
    })
    const url = new URL('/mw2yunxi/bbsweb/', new URL(config.baseUrl).origin)
    url.hash = `#/agentCenter/myUsage?${query.toString()}`
    return { ok: true, url: url.toString() }
  } catch (error) {
    if (signal.aborted) throw error
    return { ok: false, error: 'WEB authorization failed' }
  }
}
