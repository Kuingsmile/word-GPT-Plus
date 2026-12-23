import type { Unzipped } from 'fflate'

import type { DocxInput, DocxJob } from './docx-archive.ts'

function runWorker<T>(job: DocxJob, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'))
    const worker = new Worker(new URL('./docx-worker.ts', import.meta.url), { type: 'module' })
    const cancel = () => finish(null)
    const timeout = setTimeout(cancel, 10_000)
    function finish(result: T | null) {
      signal.removeEventListener('abort', cancel)
      clearTimeout(timeout)
      worker.terminate()
      if (result) resolve(result)
      else reject(new Error('unreadable_document'))
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onmessage = event => finish(event.data)
    worker.onmessageerror = cancel
    worker.onerror = event => {
      event.preventDefault()
      cancel()
    }
    try {
      const transfer = job.input === 'pack' ? Object.values(job.parts).map(part => part.buffer) : [job.buffer]
      worker.postMessage(job, transfer)
    } catch {
      cancel()
    }
  })
}

export async function readDocx(file: File, input: DocxInput, signal: AbortSignal): Promise<Unzipped> {
  if (!/\.docx$/i.test(file.name)) throw new Error('unsupported_file')
  if (file.size > 8_388_608) throw new Error('file_size')
  return runWorker({ input, buffer: await file.arrayBuffer() }, signal)
}

export function packDocx(parts: Unzipped, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  return runWorker({ input: 'pack', parts }, signal)
}
