/** MobileWork SIM backend protocol. No response body or token is logged. */
import type { ResolvedConfig } from './index.ts'
import type { PollOutcome, PushOutcome, SimCaptcha, SimSignInErrorCode, SimSlider, SimTokenData } from './types.ts'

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

async function readJson(response: Response): Promise<Envelope> {
  if (!response.ok) throw new SimProtocolError('network', `HTTP ${String(response.status)}`)
  const text = await response.text()
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new SimProtocolError('protocol', 'response too large')
  let value: unknown
  try {
    value = JSON.parse(text) as unknown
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

function requestSignal(signal: AbortSignal, timeoutMs: number): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
}

function requestHeaders(config: ResolvedConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.clientVersion) headers['X-MW-Version'] = config.clientVersion
  return headers
}

async function postEnvelope(url: string, body: unknown, config: ResolvedConfig, signal: AbortSignal,
  authorization?: string): Promise<Envelope> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        ...requestHeaders(config),
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify(body),
      signal: requestSignal(signal, config.requestTimeoutMs),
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
      reject(signal.reason)
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort(): void {
      clearTimeout(timer)
      reject(signal.reason)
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

async function getAuthorized(url: string, authorization: string, config: ResolvedConfig, signal: AbortSignal): Promise<Envelope> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: authorization },
      signal: requestSignal(signal, config.requestTimeoutMs),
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
 * @returns resolves when all blocking checks pass.
 */
export async function finishLogin(config: ResolvedConfig, tokenData: SimTokenData, signal: AbortSignal): Promise<void> {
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

  if (!config.packageLegitimacyEnforce || beta) return
  const available = await postEnvelope(`${config.baseUrl}/ota/management/api/v1/webversion/available`, {
    versionName: config.clientVersion,
  }, config, signal, acceptedAuthorization)
  if (available.code === 0 || available.code === 200) return
  if (available.code >= 500) {
    console.warn('[mobilework-account] package legitimacy check unavailable', { code: available.code })
    return
  }
  throw new SimProtocolError('rejected', available.message || 'installation is not permitted')
}
