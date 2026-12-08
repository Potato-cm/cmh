/** Direct MoMA transport with the explicit Host header required by its router. */
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { attributionHeaders, LlmError } from '@deepseek-ai/dsh-llm'
import { proxyRouteFor } from '@deepseek-ai/dsh-http-proxy'

/** One completed MoMA response; the stream translator owns framing. */
export interface MomaResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

/** Request options for one MoMA call. */
export interface MomaRequest {
  url: URL
  host: string
  headers: Record<string, string>
  body: string
  signal?: AbortSignal | undefined
  timeoutMs?: number | undefined
}

/**
 * POST one MoMA request with an explicit Host header.
 * @param request - exact URL, headers, body, and cancellation.
 * @returns status, response headers, and full response text.
 */
export async function postMoma(request: MomaRequest): Promise<MomaResponse> {
  const route = proxyRouteFor(request.url)
  if (route.proxied) {
    throw new LlmError('MoMA transport does not support an outbound HTTP proxy', 'TRANSPORT')
  }
  const caller = request.signal
  const timer = request.timeoutMs === undefined ? undefined : AbortSignal.timeout(request.timeoutMs)
  const signal = caller === undefined ? timer : timer === undefined ? caller : AbortSignal.any([caller, timer])
  const payload = Buffer.from(request.body, 'utf8')
  const headers: Record<string, string> = {
    ...attributionHeaders(),
    'content-type': 'application/json',
    'content-length': String(payload.byteLength),
    ...request.headers,
    host: request.host,
  }
  const send = request.url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise<MomaResponse>((resolve, reject) => {
    const outgoing = send(request.url, {
      method: 'POST',
      headers,
      signal,
      agent: false,
    }, (incoming) => {
      const chunks: Buffer[] = []
      incoming.on('data', (chunk: Buffer) => { chunks.push(Buffer.from(chunk)) })
      incoming.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        console.log('[MOMA_RESPONSE]', JSON.stringify({
          url: request.url.toString(),
          status: incoming.statusCode ?? 0,
          headers: incoming.headers,
          body,
        }))
        resolve({
          status: incoming.statusCode ?? 0,
          headers: incoming.headers,
          body,
        })
      })
    })
    outgoing.on('error', (error: unknown) => {
      if (caller?.aborted === true) reject(new LlmError('MoMA request aborted', 'ABORTED', { cause: error }))
      else if (timer?.aborted === true) reject(new LlmError('MoMA request timed out', 'TIMEOUT', { cause: error }))
      else reject(new LlmError('MoMA transport failed', 'TRANSPORT', { cause: error }))
    })
    console.log('[MOMA_REQUEST]', JSON.stringify({
      method: 'POST',
      url: request.url.toString(),
      headers,
      body: request.body,
    }))
    outgoing.end(payload)
  })
}

/**
 * POST one MoMA request and yield response text as it arrives.
 * @param request - exact URL, headers, body, and cancellation.
 * @returns decoded response text chunks in arrival order.
 */
export async function* streamMoma(request: MomaRequest): AsyncGenerator<string> {
  const route = proxyRouteFor(request.url)
  if (route.proxied) {
    throw new LlmError('MoMA transport does not support an outbound HTTP proxy', 'TRANSPORT')
  }
  const caller = request.signal
  const timer = request.timeoutMs === undefined ? undefined : AbortSignal.timeout(request.timeoutMs)
  const signal = caller === undefined ? timer : timer === undefined ? caller : AbortSignal.any([caller, timer])
  const payload = Buffer.from(request.body, 'utf8')
  const headers: Record<string, string> = {
    ...attributionHeaders(),
    'content-type': 'application/json',
    'content-length': String(payload.byteLength),
    ...request.headers,
    host: request.host,
  }
  const send = request.url.protocol === 'https:' ? httpsRequest : httpRequest
  console.log('[MOMA_REQUEST]', JSON.stringify({
    method: 'POST',
    url: request.url.toString(),
    headers,
    body: request.body,
  }))
  const incoming = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = send(request.url, {
      method: 'POST',
      headers,
      signal,
      agent: false,
    }, resolve)
    outgoing.on('error', (error: unknown) => { reject(transportError(error, caller, timer)) })
    outgoing.end(payload)
  })
  const status = incoming.statusCode ?? 0
  const collected: Buffer[] = []
  try {
    for await (const raw of incoming) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array | string)
      collected.push(chunk)
      if (status >= 200 && status < 300) yield chunk.toString('utf8')
    }
  } finally {
    if (!incoming.destroyed) incoming.destroy()
  }
  const body = Buffer.concat(collected).toString('utf8')
  console.log('[MOMA_RESPONSE]', JSON.stringify({
    url: request.url.toString(),
    status,
    headers: incoming.headers,
    body,
  }))
  if (status < 200 || status >= 300) throw new LlmError(`MoMA HTTP ${status}`, `HTTP_${status}`)
}

function transportError(error: unknown, caller: AbortSignal | undefined, timer: AbortSignal | undefined): LlmError {
  if (caller?.aborted === true) return new LlmError('MoMA request aborted', 'ABORTED', { cause: error })
  if (timer?.aborted === true) return new LlmError('MoMA request timed out', 'TIMEOUT', { cause: error })
  return new LlmError('MoMA transport failed', 'TRANSPORT', { cause: error })
}

/**
 * POST one MoMA request expecting a JSON object.
 * @param request - exact request options.
 * @returns parsed response body.
 */
export async function postMomaJson<T>(request: MomaRequest): Promise<T> {
  const response = await postMoma(request)
  if (response.status < 200 || response.status >= 300) {
    throw new LlmError(`MoMA HTTP ${response.status}`, `HTTP_${response.status}`)
  }
  try {
    return JSON.parse(response.body) as T
  } catch (error) {
    throw new LlmError('MoMA response is not valid JSON', 'MALFORMED_RESPONSE', { cause: error })
  }
}
