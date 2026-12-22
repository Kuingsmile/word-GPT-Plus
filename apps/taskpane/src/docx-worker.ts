import { unzipSync } from 'fflate'

// Read the main document part only. All other members, including media, macros and relationships,
// are ignored. Never resolve a filename from the archive on the filesystem.
globalThis.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const documentPath = 'word/document.xml'
    let entries = 0
    let expectedSize = 0
    const parts = unzipSync(new Uint8Array(data), {
      filter({ name, size, originalSize, compression }) {
        if (++entries > 1024) throw new Error('archive_size')
        if (name !== documentPath) return false
        if (
          expectedSize ||
          !originalSize ||
          originalSize > 2_097_152 ||
          size > data.byteLength ||
          (compression === 0 && originalSize !== size)
        )
          throw new Error('document_part')
        expectedSize = originalSize
        return true
      },
    })
    const xml = parts[documentPath]
    if (!xml || xml.length !== expectedSize) throw new Error('document_part')
    globalThis.postMessage(xml)
  } catch {
    globalThis.postMessage(null)
  }
}
