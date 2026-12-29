import type { ImagePart } from '@word-gpt-plus/core'

import { readDocx } from './docx-files.ts'

const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const containers = new Set([
  'body',
  'tbl',
  'tr',
  'tc',
  'p',
  'r',
  'hyperlink',
  'sdt',
  'sdtContent',
  'smartTag',
  'ins',
  'moveTo',
  'customXml',
  'fldSimple',
])

/** Extract paragraph text locally. Yield to input while walking a long document. */
async function docxText(xml: string, signal: AbortSignal): Promise<string> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('unsupported_xml')
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  const root = document.documentElement,
    ns = root.namespaceURI
  if (
    root.localName !== 'document' ||
    !ns ||
    !wordNamespaces.has(ns) ||
    document.getElementsByTagName('parsererror').length
  )
    throw new Error('unreadable_document')
  const body = [...root.children].find(el => el.namespaceURI === ns && el.localName === 'body')
  if (!body) throw new Error('missing_body')
  const text: string[] = []
  // An explicit stack also handles deeply nested content controls.
  const pending: (Element | null)[] = [body]
  let visited = 0
  let lastYield = performance.now()
  while (pending.length) {
    if (++visited % 2048 === 0 && performance.now() - lastYield > 12) {
      await new Promise(resolve => setTimeout(resolve, 0))
      if (signal.aborted) throw new Error('cancelled')
      lastYield = performance.now()
    }
    const element = pending.pop()
    if (!element) {
      text.push('\n')
      continue
    }
    if (element.namespaceURI !== ns) continue
    const name = element.localName
    if (name === 't' && !element.childElementCount) text.push(element.textContent ?? '')
    if (name === 'tab') text.push('\t')
    if (name === 'br' || name === 'cr') text.push('\n')
    if (!containers.has(name)) continue
    if (
      name === 'r' &&
      (element.getElementsByTagNameNS(ns, 'vanish').length || element.getElementsByTagNameNS(ns, 'webHidden').length)
    )
      continue
    if (name === 'p') pending.push(null)
    for (let child = element.lastElementChild; child; child = child.previousElementSibling) pending.push(child)
  }
  return text.join('').replace(/\n$/, '')
}

export async function readReferenceFile(file: File, signal: AbortSignal): Promise<string> {
  if (/\.pdf$/i.test(file.name)) return pdfText(file, signal)
  const word = /\.docx$/i.test(file.name)
  if (!word && !/\.(?:txt|md|markdown)$/i.test(file.name)) throw new Error('unsupported_file')
  const bytes = word ? (await readDocx(file, 'reference', signal))['word/document.xml']! : await file.arrayBuffer()
  if (signal.aborted) throw new Error('cancelled')
  const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const text = word ? await docxText(content, signal) : content
  if (!text.trim() || text.includes('\0')) throw new Error('unreadable_text')
  return text.replace(/\r\n?/g, '\n')
}

async function pdfText(file: File, signal: AbortSignal) {
  const [{ getDocument, GlobalWorkerOptions }, { default: workerSrc }, bytes] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?worker&url'),
    file.arrayBuffer(),
  ])
  signal.throwIfAborted()
  GlobalWorkerOptions.workerSrc = workerSrc
  const task = getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useWorkerFetch: false,
    useWasm: false,
    verbosity: 0,
  })
  const cancel = () => {
    void task.destroy().catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const pdf = await task.promise
    const pages: string[] = []
    for (let i = 1; i <= pdf.numPages; i++) {
      signal.throwIfAborted()
      const page = await pdf.getPage(i)
      try {
        const { items } = await page.getTextContent()
        pages.push(
          items
            .map(item => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
            .join('')
            .trim(),
        )
      } finally {
        page.cleanup()
      }
    }
    const text = pages.join('\n\n').trim()
    if (!text || text.includes('\0')) throw new Error('no_pdf_text')
    return text
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!signal.aborted) await task.destroy()
  }
}

export async function readImage(file: File, signal: AbortSignal): Promise<ImagePart> {
  signal.throwIfAborted()
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const head = String.fromCharCode(...bytes)
  const mediaType = head.startsWith('\x89PNG\r\n\x1a\n')
    ? 'image/png'
    : head.startsWith('\xff\xd8\xff')
      ? 'image/jpeg'
      : head.startsWith('GIF87a') || head.startsWith('GIF89a')
        ? 'image/gif'
        : head.startsWith('RIFF') && head.endsWith('WEBP')
          ? 'image/webp'
          : undefined
  if (!mediaType) throw new Error('unsupported_image')
  signal.throwIfAborted()
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const stop = () => reader.abort()
    signal.addEventListener('abort', stop, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', stop)
      const encoded = typeof reader.result === 'string' && reader.result.split(',')[1]
      if (encoded) resolve(encoded)
      else reject(new Error('unreadable_image'))
    }
    reader.readAsDataURL(file)
  })
  return { type: 'image', mediaType, data }
}
