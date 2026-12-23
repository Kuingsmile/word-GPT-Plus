import { limits } from '@word-gpt-plus/core'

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

/** Read WordprocessingML paragraph text. Never insert document nodes into the pane or follow a link.
 * This is an editable excerpt, not a rendering of Word's layout, fields or style inheritance.
 */
function docxText(xml: string): string {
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
  let visited = 0
  function visit(element: Element, depth: number) {
    if (++visited > 100_000 || depth > 64) throw new Error('document_size')
    if (element.namespaceURI !== ns) return
    const name = element.localName
    if (name === 't') {
      if (element.childElementCount === 0) text.push(element.textContent ?? '')
      return
    }
    if (name === 'tab') text.push('\t')
    if (name === 'br' || name === 'cr') text.push('\n')
    // Deleted text, field instructions, run properties, drawings and embedded objects are outside this allowlist.
    if (!containers.has(name)) return
    if (
      name === 'r' &&
      (element.getElementsByTagNameNS(ns, 'vanish').length || element.getElementsByTagNameNS(ns, 'webHidden').length)
    )
      return
    for (const child of element.children) visit(child, depth + 1)
    if (name === 'p') text.push('\n')
  }
  visit(body, 0)
  return text.join('').replace(/\n$/, '')
}

export function splitReferenceText(value: string): string[] {
  if (!value.trim() || value.includes('\0')) throw new Error('unreadable_text')
  const text = value.replace(/\r\n?/g, '\n')
  const parts: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(text.length, start + limits.excerpt)
    if (end < text.length) {
      const paragraph = text.lastIndexOf('\n', end - 1)
      if (paragraph >= start + limits.excerpt / 2) end = paragraph + 1
      else if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
    }
    parts.push(text.slice(start, end))
    start = end
  }
  return parts
}

export async function readReferenceFile(file: File, signal: AbortSignal): Promise<string[]> {
  const word = /\.docx$/i.test(file.name)
  if (!word && !/\.(?:txt|md|markdown)$/i.test(file.name)) throw new Error('unsupported_file')
  if (!word && file.size > 1_048_576) throw new Error('file_size')
  const bytes = word ? (await readDocx(file, 'reference', signal))['word/document.xml']! : await file.arrayBuffer()
  if (signal.aborted) throw new Error('cancelled')
  const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  return splitReferenceText(word ? docxText(content) : content)
}
