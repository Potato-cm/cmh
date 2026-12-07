/** SIM protocol and service behavior against a bounded fake backend. */
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AuthorizationService from '@deepseek-ai/dsh-authorization'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import { credentialKey, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { MobileworkAccount, type ResolvedConfig } from '../src/index.ts'
import { headlessInteraction } from '../src/interaction.ts'
import {
  finishLogin, getRemainTokenCount, getUsagePageUrl, maskPhone, pollResult, probeSession,
  remoteLogout, SimProtocolError, triggerPush, validateBaseUrl,
} from '../src/protocol.ts'

const KEY = credentialKey('mobilework-account', 'default')
const sliderCaptcha = {
  type: 'SLIDER', backgroundImage: 'data:image/jpeg;base64,bg', templateImage: 'data:image/png;base64,tpl',
  templateImageWidth: 110, templateImageHeight: 360,
}
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
  vi.restoreAllMocks()
})

function config(overrides: Partial<ResolvedConfig> = {}): ResolvedConfig {
  return {
    baseUrl: 'https://mw.example/rbac/api', clientId: 'client', clientType: 'MOBILEWORK',
    clientVersion: '1.0', pollIntervalMs: 1_000, waitTimeoutMs: 3_000,
    requestTimeoutMs: 1_000, packageLegitimacyEnforce: false,
    oidcClientId: '', usageRedirectUri: '', sessionProbeIntervalMs: 60_000,
    sessionProbeTimeoutMs: 1_000, logoutTimeoutMs: 1_000, balanceTimeoutMs: 1_000, ...overrides,
  }
}

function envelope(code: number, data: unknown = null, message = ''): Response {
  return new Response(JSON.stringify({ code, data, message }), { status: 200 })
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (typeof input !== 'string') throw new Error('expected a URL string')
    if (init?.signal?.aborted === true) throw init.signal.reason
    return handler(input, init)
  })
}

async function fixture(options: Partial<ResolvedConfig> = config(), seed?: unknown) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-mobilework-'))
  cleanups.push(() => rm(home, { recursive: true, force: true }))
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(LocalCredentialProvider, { path: join(home, 'credentials.yaml'), watch: false })
  await ctx.plugin(AuthorizationService)
  if (seed !== undefined) await ctx.credentials.modifyRecord(KEY, () => Promise.resolve(seed as CredentialRecord))
  await ctx.plugin(MobileworkAccount, options)
  return { ctx, account: ctx.mobileworkAccount }
}

function simBackend(code: number): void {
  mockFetch((url) => {
    if (url.endsWith('/www/auth/login/sim')) return envelope(code, code === 4006 ? { id: 'slide', captcha: sliderCaptcha } : 'state')
    if (url.endsWith('/www/auth/login/sim/result')) return envelope(200, {
      token: 'Bearer raw-token', tokenHead: 'Bearer ',
      user: { realName: '黄臻卿', userName: 'huang', phoneNumber: '15005059523', orgName: 'Org' },
    })
    if (url.endsWith('/gm/user/mw/info')) return envelope(200, { user: {} })
    return envelope(200, {})
  })
}

it('masks phone numbers and validates configured URLs', () => {
  expect(maskPhone('13800138000')).toBe('138***8000')
  expect(maskPhone('1380')).toBe('138***')
  expect(maskPhone('12')).toBe('***')
  expect(validateBaseUrl('', 'baseUrl')).toBe('')
  expect(validateBaseUrl('https://mw.example/rbac/api/', 'baseUrl')).toBe('https://mw.example/rbac/api')
  expect(() => validateBaseUrl('not-a-url', 'baseUrl')).toThrow(SimProtocolError)
  expect(() => validateBaseUrl('ftp://mw.example', 'baseUrl')).toThrow(SimProtocolError)
  expect(() => validateBaseUrl('https://user@pw@mw.example', 'baseUrl')).toThrow(SimProtocolError)
})

it('parses push outcomes and reports bounded invalid responses', async () => {
  const cfg = config()
  const controller = new AbortController()
  mockFetch((_url, init) => {
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-MW-Version': '1.0' })
    const body = JSON.parse((typeof init?.body === 'string' ? init.body : '{}')) as { cat?: string }
    if (body.cat === 'slider') return envelope(4006, { id: 'slide', captcha: sliderCaptcha })
    if (body.cat === 'missing') return envelope(302, null)
    if (body.cat === 'broken') return envelope(4006, { id: 1 })
    if (body.cat === 'huge') return new Response('x'.repeat(300_000), { status: 200 })
    if (body.cat === 'json') return new Response('not json', { status: 200 })
    if (body.cat === 'array') return new Response('[]', { status: 200 })
    if (body.cat === 'httpfail') return new Response('down', { status: 503 })
    return envelope(302, 'state')
  })
  expect(await triggerPush(cfg, '13800138000', undefined, controller.signal)).toEqual({ kind: 'state', state: 'state' })
  expect(await triggerPush(cfg, '13800138000', { ant: 'a', dog: { x: 1 } }, controller.signal)).toEqual({ kind: 'state', state: 'state' })
  expect(await triggerPush(cfg, 'slider', undefined, controller.signal)).toEqual({ kind: 'slider', slider: { id: 'slide', captcha: sliderCaptcha } })
  expect(await triggerPush(cfg, 'missing', undefined, controller.signal)).toMatchObject({ kind: 'error' })
  expect(await triggerPush(cfg, 'broken', undefined, controller.signal)).toMatchObject({ kind: 'error' })
  expect(await triggerPush(cfg, 'huge', undefined, controller.signal)).toMatchObject({ kind: 'error' })
  expect(await triggerPush(cfg, 'json', undefined, controller.signal)).toMatchObject({ kind: 'error' })
  expect(await triggerPush(cfg, 'array', undefined, controller.signal)).toMatchObject({ kind: 'error' })
  expect(await triggerPush(cfg, 'httpfail', undefined, controller.signal)).toMatchObject({ kind: 'error' })

  const aborted = new AbortController()
  aborted.abort()
  await expect(triggerPush(cfg, '13800138000', undefined, aborted.signal)).rejects.toBeDefined()
})

it('polls through transient states and rejects invalid, terminal, and timed-out results', async () => {
  const cfg = config({ waitTimeoutMs: 5_000 })
  const timeoutCfg = config({ waitTimeoutMs: 1_000 })
  const controller = new AbortController()
  let calls = 0
  mockFetch(() => {
    calls++
    if (calls === 1) return envelope(302)
    if (calls === 2) throw new Error('offline')
    return envelope(200, { token: 'Bearer ok', tokenHead: 'Bearer ', user: { id: 1 } })
  })
  expect(await pollResult(cfg, '13800138000', 'state', controller.signal)).toMatchObject({ kind: 'token', data: { token: 'ok' } })

  mockFetch(() => envelope(200, {}))
  expect(await pollResult(cfg, '13800138000', 'state', controller.signal)).toMatchObject({ kind: 'error' })
  mockFetch(() => envelope(200, null))
  expect(await pollResult(cfg, '13800138000', 'state', controller.signal)).toMatchObject({ kind: 'error' })
  mockFetch(() => envelope(401, null, 'denied'))
  expect(await pollResult(cfg, '13800138000', 'state', controller.signal)).toEqual({ kind: 'error', message: 'denied' })
  mockFetch(() => envelope(302))
  await expect(pollResult(timeoutCfg, '13800138000', 'state', controller.signal)).rejects.toMatchObject({ code: 'timeout' })

  const aborted = new AbortController()
  mockFetch(() => envelope(302))
  const pending = pollResult(timeoutCfg, '13800138000', 'state', aborted.signal)
  setTimeout(() => { aborted.abort() }, 10)
  await expect(pending).rejects.toBeDefined()
})

it('finishes login fail-closed while treating the encrypted profile as best-effort', async () => {
  const controller = new AbortController()
  mockFetch((url, init) => {
    if (url.includes('webversion')) {
      expect(init?.method).toBe('POST')
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer token' })
      return envelope(0, {})
    }
    if (init?.method === 'POST') throw new Error('encrypted profile unavailable')
    return envelope(200, { id: 1 })
  })
  await expect(finishLogin(config({ packageLegitimacyEnforce: true }), { token: 'token' }, controller.signal)).resolves.toBe('Bearer token')

  mockFetch(url => url.includes('webversion') ? envelope(403) : envelope(200, { beta: true }))
  await expect(finishLogin(config({ packageLegitimacyEnforce: true }), { token: 'token' }, controller.signal)).resolves.toBe('Bearer token')

  mockFetch(url => url.includes('webversion') ? envelope(500, null, '服务器异常') : envelope(200, {}))
  await expect(finishLogin(config({ packageLegitimacyEnforce: true }), { token: 'token' }, controller.signal)).resolves.toBe('Bearer token')

  mockFetch(() => envelope(403, null, 'no profile'))
  await expect(finishLogin(config(), { token: 'token' }, controller.signal)).rejects.toMatchObject({ code: 'rejected' })
  mockFetch(url => url.includes('webversion') ? envelope(403, null, 'not allowed') : envelope(200, {}))
  await expect(finishLogin(config({ packageLegitimacyEnforce: true }), { token: 'token' }, controller.signal)).rejects.toMatchObject({ code: 'rejected' })
  mockFetch(url => url.includes('webversion') ? new Response('down', { status: 503 }) : envelope(200, {}))
  await expect(finishLogin(config({ packageLegitimacyEnforce: true }), { token: 'token' }, controller.signal)).resolves.toBe('Bearer token')

  const aborted = new AbortController()
  aborted.abort()
  await expect(finishLogin(config(), { token: 'token' }, aborted.signal)).rejects.toBeDefined()
})

it('accepts the raw authorization shape when the normalized token is rejected', async () => {
  const controller = new AbortController()
  let userinfoCalls = 0
  mockFetch((url, init) => {
    if (url.includes('/gm/user/mw/info') && init?.method === 'GET') {
      userinfoCalls += 1
      return userinfoCalls === 1 ? envelope(401, null, 'token expired') : envelope(200, { id: 1 })
    }
    return envelope(0, {})
  })
  await expect(finishLogin(config(), {
    token: 'token', rawToken: 'bearer token', tokenHead: 'Bearer',
  }, controller.signal)).resolves.toBe('bearer token')
  expect(userinfoCalls).toBe(2)
})

it('stores a validated grant after a complete SIM login', async () => {
  simBackend(302)
  const { ctx, account } = await fixture()
  const state = await account.startSimSignIn('13800138000')
  expect(state.status).toBe('credential-stored')
  expect(state.attempt?.phase).toBe('succeeded')
  const record = await ctx.credentials.readRecord(KEY)
  expect(record?.kind).toBe('grant')
  expect(record?.kind === 'grant' ? record.payload : undefined)
    .toMatchObject({ version: 1, token: 'raw-token', issuer: 'https://mw.example/rbac/api' })
  expect(state.user).toEqual({
    realName: '黄臻卿', userName: 'huang', phoneNumber: '150***9523', orgName: 'Org',
  })
})

it('exposes slider challenges and cancels an attempt without writing a grant', async () => {
  simBackend(4006)
  const { ctx, account } = await fixture()
  expect((await account.startSimSignIn('13800138000')).attempt?.phase).toBe('slider-required')
  expect((await account.startSimSignIn('13800138000', { ant: 'a', dogJson: '{"x":1}' })).attempt?.phase).toBe('slider-required')
  expect(await ctx.credentials.readRecord(KEY)).toBeUndefined()

  mockFetch(async (url) => {
    await new Promise((resolve) => { setTimeout(resolve, 50) })
    if (url.endsWith('/www/auth/login/sim')) return envelope(302, 'state')
    if (url.endsWith('/www/auth/login/sim/result')) return envelope(200, { token: 'Bearer raw-token' })
    return envelope(200, {})
  })
  const pending = account.startSimSignIn('13800138000')
  await new Promise((resolve) => { setTimeout(resolve, 10) })
  await account.cancelSimSignIn()
  expect((await pending).attempt?.phase).toBe('cancelled')
  expect(await ctx.credentials.readRecord(KEY)).toBeUndefined()
  expect((await account.cancelSimSignIn()).attempt).toBeNull()
})

it('reports configuration, invalid slider, and empty phone failures', async () => {
  const { account } = await fixture()
  expect((await account.startSimSignIn('')).attempt?.errorCode).toBe('rejected')
  const invalid = await fixture({ clientId: '' })
  expect((await invalid.account.startSimSignIn('13800138000')).attempt?.errorCode).toBe('config')
  await expect(account.startSimSignIn('13800138000', { ant: 'a', dogJson: '{' })).rejects.toThrow()
})

it('refuses SIM sign-in while a DeepSeek grant exists', async () => {
  const { ctx, account } = await fixture()
  const deepseekKey = credentialKey('deepseek-account-platform', 'default')
  await ctx.credentials.modifyRecord(deepseekKey, () => Promise.resolve({
    kind: 'grant',
    payload: { version: 1, token: 'deepseek-token', issuer: 'https://api-dsx.deepseek.com' },
  } as CredentialRecord))
  const view = await account.startSimSignIn('13800138000')
  expect(view.attempt).toMatchObject({ phase: 'failed', errorCode: 'conflict' })
  expect(await ctx.credentials.readRecord(KEY)).toBeUndefined()
})

it('signs out and validates persisted grants', async () => {
  simBackend(302)
  const { ctx, account } = await fixture()
  await account.startSimSignIn('13800138000')
  expect((await account.signOut()).status).toBe('signed-out')
  expect(await ctx.credentials.readRecord(KEY)).toBeUndefined()
  expect((await account.getState()).status).toBe('signed-out')

  await expect(fixture({}, { kind: 'grant', payload: { version: 2, token: 'bad' } })).rejects.toThrow()
  await expect(fixture({}, { kind: 'reference', payload: {} })).rejects.toThrow()
  const valid = await fixture({}, { kind: 'grant', payload: { version: 1, token: 'ok', issuer: 'https://mw.example/rbac/api' } })
  expect((await valid.account.getState()).status).toBe('credential-stored')
})

it('exposes headless authorization callbacks', async () => {
  expect(() => { headlessInteraction.notify() }).not.toThrow()
  await expect(headlessInteraction.prompt()).rejects.toBeDefined()
})

it('covers protocol fallbacks for malformed and transient responses', async () => {
  const controller = new AbortController()
  mockFetch((_url, init) => {
    expect(init?.headers).not.toHaveProperty('X-MW-Version')
    return new Response('null', { status: 200 })
  })
  expect(await triggerPush(config({ clientVersion: '' }), '13800138000', undefined, controller.signal))
    .toMatchObject({ kind: 'error' })

  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce('offline')
  expect(await triggerPush(config(), '13800138000', undefined, controller.signal))
    .toMatchObject({ kind: 'error', message: 'SIM push failed' })

  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('network down'))
  expect(await triggerPush(config(), '13800138000', undefined, controller.signal))
    .toEqual({ kind: 'error', message: 'SIM push failed' })

  mockFetch(() => envelope(200, { token: 'plain-token' }))
  expect(await pollResult(config(), '13800138000', 'state', controller.signal))
    .toMatchObject({ kind: 'token', data: { token: 'plain-token' } })
  mockFetch(() => envelope(200, { token: '  bearer  spaced-token  ' }))
  expect(await pollResult(config(), '13800138000', 'state', controller.signal))
    .toMatchObject({ kind: 'token', data: { token: 'spaced-token' } })
  mockFetch(() => envelope(401))
  expect(await pollResult(config(), '13800138000', 'state', controller.signal))
    .toEqual({ kind: 'error', message: 'SIM login was rejected' })

  mockFetch(url => url.includes('webversion') ? envelope(403) : envelope(200))
  await expect(finishLogin(config({ packageLegitimacyEnforce: true }), { token: 'token' }, controller.signal))
    .rejects.toMatchObject({ code: 'rejected' })
  mockFetch(() => { throw new Error('down') })
  await expect(finishLogin(config(), { token: 'token' }, controller.signal)).rejects.toMatchObject({ code: 'network' })

  const aborted = new AbortController()
  aborted.abort()
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(302))
  await expect(pollResult(config(), '13800138000', 'state', aborted.signal)).rejects.toBeDefined()
})

it('covers service failure branches and concurrent attempts', async () => {
  mockFetch((_url, init) => {
    const body = JSON.parse((typeof init?.body === 'string' ? init.body : '{}')) as { cat?: string; phoneNumber?: string }
    const phone = body.cat ?? body.phoneNumber
    if (phone === 'pushfail') return envelope(401, null, 'denied')
    if (phone === 'pollfail') {
      if (_url.endsWith('/www/auth/login/sim')) return envelope(302, 'state')
      return envelope(403, null, 'rejected')
    }
    if (_url.endsWith('/www/auth/login/sim')) return envelope(302, 'state')
    if (_url.endsWith('/www/auth/login/sim/result')) return envelope(200, { token: 'Bearer ok', user: { id: 1 } })
    return envelope(200, {})
  })
  const { ctx, account } = await fixture()
  expect((await account.startSimSignIn('pushfail')).attempt?.errorCode).toBe('rejected')
  expect((await account.startSimSignIn('pollfail')).attempt?.errorCode).toBe('rejected')

  const withUser = await fixture()
  await withUser.account.startSimSignIn('13800138000')
  expect(await ctx.credentials.readRecord(KEY)).toBeUndefined()
  expect(await withUser.ctx.credentials.readRecord(KEY)).toMatchObject({ payload: { user: { id: 1 } } })

  expect((await account.signOut()).status).toBe('signed-out')
  const stored = await fixture({}, { kind: 'grant', payload: { version: 1, token: 'ok', issuer: 'https://mw.example/rbac/api' } })
  expect((await stored.account.startSimSignIn('')).status).toBe('credential-stored')

  const broken = await fixture()
  vi.spyOn(broken.ctx.credentials, 'modifyRecord').mockRejectedValueOnce(new Error('disk full'))
  expect((await broken.account.startSimSignIn('13800138000')).attempt?.errorCode).toBe('network')

  mockFetch(async (_url, init) => {
    await new Promise((resolve) => { setTimeout(resolve, 50) })
    if (init?.signal?.aborted === true) throw init.signal.reason
    if (_url.endsWith('/www/auth/login/sim/result')) return envelope(200, { token: 'Bearer ok' })
    return envelope(302, 'state')
  })
  const concurrent = await fixture()
  const first = concurrent.account.startSimSignIn('11111111111')
  await new Promise((resolve) => { setTimeout(resolve, 10) })
  const second = concurrent.account.startSimSignIn('22222222222')
  await Promise.all([first, second])
  expect((await concurrent.account.getState()).attempt).not.toBeNull()
})

it('rejects a flow without an attempt and invalid stored state', async () => {
  const { ctx, account } = await fixture()
  await expect(ctx.authorization.begin({ key: KEY, method: 'sim', interaction: headlessInteraction }))
    .rejects.toBeDefined()
  await ctx.credentials.modifyRecord(KEY, () => Promise.resolve({ kind: 'grant', payload: { version: 2, token: 'bad' } }))
  await expect(account.getState()).rejects.toThrow()
  await expect((await fixture()).account.signOut()).resolves.toMatchObject({ status: 'signed-out' })
})

it('probes session liveness and clears only explicitly expired grants', async () => {
  const signal = AbortSignal.any([])
  mockFetch((_url, init) => {
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer token', 'Cache-Control': 'no-cache' })
    return envelope(200, null)
  })
  expect(await probeSession(config(), 'token', signal)).toBe('active')
  mockFetch(() => new Response('', { status: 401 }))
  expect(await probeSession(config(), 'token', signal)).toBe('expired')
  mockFetch(() => new Response('', { status: 503 }))
  expect(await probeSession(config(), 'token', signal)).toBe('unknown')

  mockFetch(url => url.endsWith('/gm/client/ping') ? new Response('', { status: 401 }) : envelope(200, null))
  const stored = await fixture({}, { kind: 'grant', payload: { version: 1, token: 'token', issuer: 'https://mw.example/rbac/api' } })
  expect(await stored.account.probeSession()).toBe('expired')
  expect(await stored.ctx.credentials.readRecord(KEY)).toBeUndefined()
})

it('keeps a newer grant when an in-flight expired probe targets an older token', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  mockFetch(async (url) => {
    if (url.endsWith('/gm/client/ping')) await gate
    return url.endsWith('/gm/client/ping') ? new Response('', { status: 401 }) : envelope(200, null)
  })
  const stored = await fixture({}, { kind: 'grant', payload: { version: 1, token: 'old-token', issuer: 'https://mw.example/rbac/api' } })
  const probe = stored.account.probeSession()
  await stored.ctx.credentials.modifyRecord(KEY, () => Promise.resolve({
    kind: 'grant', payload: { version: 1, token: 'new-token', issuer: 'https://mw.example/rbac/api' },
  }))
  release()
  expect(await probe).toBe('expired')
  expect(await stored.ctx.credentials.readRecord(KEY)).toMatchObject({ payload: { token: 'new-token' } })
})

it('calls remote logout best-effort and always clears the local grant', async () => {
  const logout = vi.fn(() => new Response('', { status: 503 }))
  mockFetch(url => url.includes('/gm/user/logout') ? logout() : envelope(200, null))
  await expect(remoteLogout(config(), 'token', AbortSignal.any([]))).resolves.toBeUndefined()
  expect(logout).toHaveBeenCalledOnce()
  const stored = await fixture({}, { kind: 'grant', payload: { version: 1, token: 'token', issuer: 'https://mw.example/rbac/api' } })
  expect((await stored.account.signOut()).status).toBe('signed-out')
  expect(await stored.ctx.credentials.readRecord(KEY)).toBeUndefined()
})

it('parses balance values and builds the authenticated usage page URL', async () => {
  const signal = AbortSignal.any([])
  mockFetch(url => url.endsWith('getRemainTokenCount') ? envelope(200, 14529548691) : envelope(200, null))
  expect(await getRemainTokenCount(config(), 'token', signal)).toEqual({ ok: true, balance: 14529548691 })
  mockFetch(url => url.endsWith('getRemainTokenCount') ? envelope(200, '12.5') : envelope(200, null))
  expect(await getRemainTokenCount(config(), 'token', signal)).toEqual({ ok: true, balance: 12.5 })
  mockFetch(url => url.endsWith('getRemainTokenCount') ? envelope(500, null) : envelope(200, null))
  expect(await getRemainTokenCount(config(), 'token', signal)).toEqual({ ok: false, error: 'balance request failed' })

  let sentState = ''
  mockFetch((url, init) => {
    if (url.endsWith('/gm/oauth/code')) {
      const body = JSON.parse((typeof init?.body === 'string' ? init.body : '{}')) as { state: string }
      sentState = body.state
      return envelope(200, { state: 'server-echo', code: 'c', grant_type: 'authorization_code' })
    }
    return envelope(200, null)
  })
  const result = await getUsagePageUrl(config({ oidcClientId: 'oidc' }), 'token', signal)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  const url = new URL(result.url)
  expect(`${url.origin}${url.pathname}`).toBe('https://mw.example/mw2yunxi/bbsweb/')
  expect(url.hash.startsWith('#/agentCenter/myUsage?')).toBe(true)
  const query = new URLSearchParams(url.hash.slice(url.hash.indexOf('?') + 1))
  expect(query.get('platform')).toBe('mobilework')
  expect(query.get('code')).toBe('c')
  expect(sentState).not.toBe('')
  expect(query.get('state')).toBe(sentState)
  expect(query.get('state')).not.toBe('server-echo')
  expect(query.get('code_verifier')).not.toBe('')
})
