import { ProviderFailure, record, streamFailure } from './shared.ts'

function cancelOnAbort(reader: ReadableStreamDefaultReader<Uint8Array>, signal?: AbortSignal) {
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  return () => signal?.removeEventListener('abort', cancel)
}

/** SDKs receive bounded, valid UTF-8 only. Raw error bodies never enter SDK exceptions/loggers. */
export async function guardProviderResponse(
  response: Response,
  ollama: boolean,
  activity?: () => void,
  signal?: AbortSignal,
): Promise<Response> {
  activity?.()
  if (!response.ok || response.redirected) {
    if ([400, 422, 429].includes(response.status) && !response.redirected && response.body) {
      const reader = response.body.getReader(),
        decoder = new TextDecoder('utf-8', { fatal: true })
      const detach = cancelOnAbort(reader, signal)
      let text = '',
        bytes = 0,
        code: ProviderFailure['code'] = response.status === 429 ? 'rate_limited' : 'invalid_request'
      try {
        while (true) {
          const next = await reader.read()
          if (next.done) {
            text += decoder.decode()
            break
          }
          bytes += next.value.byteLength
          if (bytes > 16384) {
            text = ''
            break
          }
          text += decoder.decode(next.value, { stream: true })
        }
        const error = record(record(JSON.parse(text) as unknown).error)
        const known = streamFailure(error.code ?? error.type)
        if (known !== 'protocol') code = known
      } catch {
        /* Fall back to the status code. Never display upstream error messages. */
      } finally {
        detach()
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
      }
      throw new ProviderFailure(code)
    }
    await response.body?.cancel().catch(() => undefined)
    const status = response.status
    throw new ProviderFailure(
      response.redirected || (status >= 300 && status < 400)
        ? 'forbidden'
        : status === 401
          ? 'auth'
          : status === 403
            ? 'forbidden'
            : status === 404
              ? 'unavailable_model'
              : status === 429
                ? 'rate_limited'
                : status === 402
                  ? 'quota'
                  : status === 400 || status === 422
                    ? 'invalid_request'
                    : 'network',
    )
  }
  const mime = response.headers.get('content-type') ?? ''
  if (
    !response.body ||
    !(ollama ? /^application\/(?:x-ndjson|json)(?:;|$)/i : /^text\/event-stream(?:;|$)/i).test(mime)
  ) {
    await response.body?.cancel().catch(() => undefined)
    throw new ProviderFailure('protocol')
  }
  const reader = response.body.getReader(),
    validator = new TextDecoder('utf-8', { fatal: true })
  const detach = cancelOnAbort(reader, signal)
  let bytes = 0,
    ended = false
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read()
          if (ended) return
          if (next.done) {
            validator.decode()
            ended = true
            detach()
            controller.close()
            reader.releaseLock()
            return
          }
          bytes += next.value.byteLength
          if (bytes > 1048576) throw new ProviderFailure('protocol')
          if (next.value.byteLength) activity?.()
          validator.decode(next.value, { stream: true })
          controller.enqueue(next.value)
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
