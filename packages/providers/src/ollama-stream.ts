import { ProviderFailure, record } from './shared.ts'

/** Ollama 0.6.4 logs and skips invalid JSON lines. Reject them before the SDK can observe/log them.
 * Hold the terminal row until EOF so SDK early-return cannot hide a malformed/trailing stream.
 */
export async function guardOllamaResponse(response: Response): Promise<Response> {
  if (!response.ok) {
    await response.body?.cancel()
    const status = response.status
    throw new ProviderFailure(
      status === 401
        ? 'auth'
        : status === 403
          ? 'forbidden'
          : status === 404
            ? 'unavailable_model'
            : status === 429
              ? 'quota'
              : status === 400 || status === 422
                ? 'invalid_request'
                : 'network',
    )
  }
  if (!response.body || !/^application\/(?:x-ndjson|json)(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
    throw new ProviderFailure('protocol')
  const reader = response.body.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true }),
    encoder = new TextEncoder()
  let buffer = '',
    terminal = '',
    bytes = 0,
    ended = false
  const lines: string[] = []
  const parseLine = (line: string) => {
    if (!line.trim()) return
    if (terminal || line.length > 65536) throw new ProviderFailure('protocol')
    let value: Record<string, unknown>
    try {
      value = record(JSON.parse(line) as unknown)
    } catch {
      throw new ProviderFailure('protocol')
    }
    if (value.error) throw new ProviderFailure('protocol')
    if (value.done === true) terminal = line + '\n'
    else if (value.done !== false) throw new ProviderFailure('protocol')
    else lines.push(line + '\n')
  }
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          while (!lines.length && !ended) {
            const next = await reader.read()
            if (next.done) {
              buffer += decoder.decode()
              if (buffer) parseLine(buffer)
              if (!terminal) throw new ProviderFailure('protocol')
              lines.push(terminal)
              ended = true
              reader.releaseLock()
              break
            }
            bytes += next.value.byteLength
            if (bytes > 1048576) throw new ProviderFailure('protocol')
            buffer += decoder.decode(next.value, { stream: true })
            let index: number
            while ((index = buffer.indexOf('\n')) >= 0) {
              parseLine(buffer.slice(0, index))
              buffer = buffer.slice(index + 1)
            }
            if (buffer.length > 65536) throw new ProviderFailure('protocol')
          }
          if (lines.length) controller.enqueue(encoder.encode(lines.shift()!))
          else controller.close()
        } catch {
          controller.error(new ProviderFailure('protocol'))
          await reader.cancel().catch(() => undefined)
        }
      },
      async cancel() {
        if (!ended) {
          await reader.cancel().catch(() => undefined)
          reader.releaseLock()
        }
      },
    }),
    { headers: { 'Content-Type': 'application/x-ndjson' } },
  )
}
