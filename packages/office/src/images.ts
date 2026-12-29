import type { Cancellation, ImagePart } from '@word-gpt-plus/core'

const maxEdge = 1568
const targetBytes = 1.5 * 1024 * 1024
const jpeg = 'image/jpeg'

function imageBlob(data: string, type: string) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

async function base64(blob: Blob, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  if (typeof FileReader === 'undefined') {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    signal?.throwIfAborted()
    // Encode in multiples of three bytes so only the final chunk has padding.
    const chunk = 3 * 8192
    let data = ''
    for (let i = 0; i < bytes.length; i += chunk) data += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)))
    return data
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const stop = () => reader.abort()
    signal?.addEventListener('abort', stop, { once: true })
    reader.onloadend = () => {
      signal?.removeEventListener('abort', stop)
      const encoded = typeof reader.result === 'string' && reader.result.split(',')[1]
      if (encoded) resolve(encoded)
      else reject(new Error('unreadable_image'))
    }
    reader.readAsDataURL(blob)
  })
}

async function resizedCanvas(blob: Blob, signal?: Cancellation) {
  const bitmap = await createImageBitmap(blob)
  try {
    const edge = Math.max(bitmap.width, bitmap.height)
    if (signal?.aborted || (edge <= maxEdge && blob.size <= targetBytes)) return
    const scale = Math.min(1, maxEdge / edge)
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas =
      typeof OffscreenCanvas === 'function'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height })
    const context = canvas.getContext('2d')
    if (!context) return
    // Keep transparent diagrams legible when flattening them to JPEG.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)
    return canvas
  } finally {
    // Release the full-size source before allocating any JPEG buffers.
    bitmap.close()
  }
}

async function compress(blob: Blob, signal?: Cancellation) {
  const canvas = await resizedCanvas(blob, signal)
  if (!canvas) return
  let result: Blob | null = null
  for (const quality of [0.88, 0.75, 0.6, 0.45]) {
    if (signal?.aborted) return
    result =
      'convertToBlob' in canvas
        ? await canvas.convertToBlob({ type: jpeg, quality })
        : await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, jpeg, quality))
    if (!result?.size || result.type !== jpeg) return
    if (result.size <= targetBytes) return result
  }
  // Leave space for Base64 expansion within a 4 MiB payload.
  return result && result.size <= 3 * 1024 * 1024 ? result : undefined
}

/** Share one browser-only encoding path for local files and Word's validated Base64 pictures. */
export async function prepareImage(
  mediaType: ImagePart['mediaType'],
  source: Blob | string,
  signal?: Cancellation,
): Promise<ImagePart> {
  const readerSignal = signal instanceof AbortSignal ? signal : undefined
  if (
    !signal?.aborted &&
    typeof createImageBitmap === 'function' &&
    (typeof OffscreenCanvas === 'function' || typeof document !== 'undefined')
  ) {
    try {
      const result = await compress(typeof source === 'string' ? imageBlob(source, mediaType) : source, signal)
      if (result && !signal?.aborted)
        return { type: 'image', mediaType: jpeg, data: await base64(result, readerSignal) }
    } catch {
      // Decoding and canvas support vary by host. Keep the original image on failure.
    }
  }
  return { type: 'image', mediaType, data: typeof source === 'string' ? source : await base64(source, readerSignal) }
}
