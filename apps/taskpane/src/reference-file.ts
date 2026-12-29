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
  const word = /\.docx$/i.test(file.name)
  if (!word && !/\.(?:txt|md|markdown)$/i.test(file.name)) throw new Error('unsupported_file')
  const bytes = word ? (await readDocx(file, 'reference', signal))['word/document.xml']! : await file.arrayBuffer()
  if (signal.aborted) throw new Error('cancelled')
  const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const text = word ? await docxText(content, signal) : content
  if (!text.trim() || text.includes('\0')) throw new Error('unreadable_text')
  return text.replace(/\r\n?/g, '\n')
}
