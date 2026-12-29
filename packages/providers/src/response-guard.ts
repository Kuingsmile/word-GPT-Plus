import type { EndpointProfile } from '@word-gpt-plus/core'

import { ProviderFailure, streamFailure } from './shared.ts'

function cancelOnAbort(reader: ReadableStreamDefaultReader<Uint8Array>, signal?: AbortSignal) {
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  return () => signal?.removeEventListener('abort', cancel)
}

/** Read a small error envelope, never HTML or an unbounded error body. */
export async function checkResponseStatus(response: Response, signal?: AbortSignal): Promise<void> {
  if (response.ok && !response.redirected) return
  const status = response.status
  if (response.redirected || (status >= 300 && status < 400)) {
    await response.body?.cancel().catch(() => undefined)
    throw new ProviderFailure('forbidden', status || undefined)
  }
  let code: ProviderFailure['code'] =
    status === 401
      ? 'auth'
      : status === 403
        ? 'forbidden'
        : status === 404
          ? 'unavailable_model'
          : status === 429
            ? 'rate_limited'
            : status === 402
              ? 'quota'
              : status >= 400 && status < 500
                ? 'invalid_request'
                : 'network'
  let message: unknown
  if (response.body) {
    const reader = response.body.getReader()
    const detach = cancelOnAbort(reader, signal)
    try {
      const decoder = new TextDecoder()
      let text = ''
      while (true) {
        const next = await reader.read()
        if (next.done) break
        if (text.length + next.value.length > 65536) throw new Error('large_error_body')
        text += decoder.decode(next.value, { stream: true })
      }
      text += decoder.decode()
      try {
        const payload = JSON.parse(text)
        const error = payload?.error ?? payload
        const known = streamFailure(error?.code ?? error?.type)
        if (known !== 'protocol') code = known
        message = typeof error === 'string' ? error : (error?.message ?? payload?.detail)
      } catch {
        if (/^text\/plain/i.test(response.headers.get('content-type') ?? '') && !text.includes('<')) message = text
      }
    } catch {
      // Keep the HTTP status if the error envelope is unreadable.
    } finally {
      detach()
      void reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
  }
  throw new ProviderFailure(code, status || undefined, message)
}

// Some compatible gateways emit empty data lines between tokens. Others ignore
// stream=true and send one JSON object. Detect the actual envelope independently
// of Content-Type and keep the SDK's streaming and tool-call validation intact.
function chatFrames() {
  const encoder = new TextEncoder()
  let pending = ''
  let json: boolean | undefined
  return (chunk: string, done = false) => {
    if (json === undefined && chunk.trimStart()) json = chunk.trimStart().startsWith('{')
    if (json) {
      pending += chunk
      if (!done) return
      return encoder.encode('data: ' + JSON.stringify(JSON.parse(pending)) + '\n\n')
    }
    const end = done ? chunk.length : Math.max(chunk.lastIndexOf('\n'), chunk.lastIndexOf('\r')) + 1
    if (!end && !done) {
      pending += chunk
      return
    }
    const lines = pending + chunk.slice(0, end)
    pending = chunk.slice(end)
    return encoder.encode(lines.replace(/^data:[ \t]*(?:null)?[ \t]*\r?$/gm, ''))
  }
}

/** SDKs receive valid UTF-8 only. Some gateways label SSE as JSON, plain text or binary. */
export async function guardProviderResponse(
  response: Response,
  protocol: EndpointProfile['protocol'],
  activity?: () => void,
  signal?: AbortSignal,
): Promise<Response> {
  activity?.()
  await checkResponseStatus(response, signal)
  if (!response.body || /^(?:text\/html|application\/xhtml)/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel().catch(() => undefined)
    throw new ProviderFailure('protocol')
  }
  const mime = protocol === 'ollama' ? 'application/x-ndjson' : 'text/event-stream'
  const chat = ['chat_completions', 'azure_dated_chat', 'azure_v1_chat'].includes(protocol) ? chatFrames() : undefined
  const reader = response.body.getReader(),
    validator = new TextDecoder('utf-8', { fatal: true })
  const detach = cancelOnAbort(reader, signal)
  let ended = false
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          while (!ended) {
            const next = await reader.read()
            if (ended) return
            if (next.done) {
              const last = validator.decode()
              const tail = chat?.(last, true)
              if (tail?.length) controller.enqueue(tail)
              ended = true
              detach()
              controller.close()
              reader.releaseLock()
              return
            }
            if (next.value.byteLength) activity?.()
            const decoded = validator.decode(next.value, { stream: true })
            const bytes = chat ? chat(decoded) : next.value
            if (bytes?.length) {
              controller.enqueue(bytes)
              return
            }
          }
        } catch (error) {
          if (ended) return
          ended = true
          detach()
          controller.error(error instanceof ProviderFailure ? error : new ProviderFailure('protocol'))
          await reader.cancel().catch(() => undefined)
          reader.releaseLock()
        }
      },
      async cancel() {
        if (!ended) {
          ended = true
          detach()
          await reader.cancel().catch(() => undefined)
          reader.releaseLock()
        }
      },
    }),
    { headers: { 'Content-Type': mime } },
  )
}
