import { zipSync } from 'fflate'

import { type DocxJob, unpackDocx } from './docx-archive.ts'

globalThis.onmessage = ({ data }: MessageEvent<DocxJob>) => {
  try {
    if (data.input === 'pack') {
      const bytes = zipSync(data.parts, { level: 6 })
      globalThis.postMessage(bytes, { transfer: [bytes.buffer] })
    } else {
      const parts = unpackDocx(data.buffer, data.input)
      globalThis.postMessage(parts, { transfer: Object.values(parts).map(part => part.buffer) })
    }
  } catch {
    globalThis.postMessage(null)
  }
}
