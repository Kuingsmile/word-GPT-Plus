import { type ContextBlock, ContextFailure, contextLimits } from '@word-gpt-plus/core'

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const packageNamespace = 'http://schemas.microsoft.com/office/2006/xmlPackage'
const word2010Namespace = 'http://schemas.microsoft.com/office/word/2010/wordml'
const drawingNamespace = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const drawing2010Namespace = 'http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing'

/** Word keeps adjacent punctuation in a Han run. This hint names no font. */
export function isNativeHanFontHint(properties: Element, text: string): boolean {
  const attributes = (element: Element) =>
    [...element.attributes].filter(a => a.namespaceURI !== 'http://www.w3.org/2000/xmlns/')
  const font = properties.children[0]
  const hint = font && attributes(font)
  return (
    /^[\p{Script_Extensions=Han} ，。；：、！？（）…“”‘’《》【】—]+$/u.test(text) &&
    /\p{Script=Han}/u.test(text) &&
    properties.namespaceURI === wordNamespace &&
    properties.localName === 'rPr' &&
    attributes(properties).length === 0 &&
    properties.children.length === 1 &&
    ![...properties.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim()) &&
    font!.namespaceURI === wordNamespace &&
    font!.localName === 'rFonts' &&
    font!.children.length === 0 &&
    !font!.textContent?.trim() &&
    hint!.length === 1 &&
    hint![0]!.namespaceURI === wordNamespace &&
    hint![0]!.localName === 'hint' &&
    hint![0]!.value === 'eastAsia'
  )
}
/** On Windows Word adds this exact fallback to some newly typed emoji.
 * Never grant plain-text editing permission on an existing named font.
 */
export function isInsertedEmojiFont(properties: Element, text: string): boolean {
  if (
    !/^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]+$/u.test(text) ||
    !/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(text)
  )
    return false
  const font = properties.firstElementChild
  if (
    properties.namespaceURI !== wordNamespace ||
    properties.localName !== 'rPr' ||
    properties.attributes.length ||
    properties.childNodes.length !== 1 ||
    font?.namespaceURI !== wordNamespace ||
    font.localName !== 'rFonts' ||
    font.childNodes.length ||
    font.attributes.length !== 3
  )
    return false
  return ['ascii', 'hAnsi', 'cs'].every(key => font.getAttributeNS(wordNamespace, key) === 'Segoe UI Emoji')
}
/** Serialization identity is never a targeting or plain-content proof by itself. */
export function isParagraphIdentityAttribute(element: Element, attribute: Attr): boolean {
  const validId = (value: string | null) =>
    value !== null && /^[0-7][\da-f]{7}$/i.test(value) && Number.parseInt(value, 16) > 0
  return (
    element.namespaceURI === wordNamespace &&
    element.localName === 'p' &&
    attribute.namespaceURI === word2010Namespace &&
    ['paraId', 'textId'].includes(attribute.localName) &&
    validId(attribute.value) &&
    validId(element.getAttributeNS(word2010Namespace, 'paraId'))
  )
}
/** Read-only inventory. Never returns XML, relationship URLs, binary assets, or reconstruction instructions. */
export function contextMarkupRoot(xml: string): Element {
  if (xml.length > contextLimits.markup || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ContextFailure('context_limit')
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (
    document.getElementsByTagName('parsererror').length ||
    !document.getElementsByTagNameNS(wordNamespace, '*').length
  )
    throw new ContextFailure('context_unavailable')
  let root: Element = document.documentElement
  if (root.namespaceURI === packageNamespace && root.localName === 'package') {
    // getOoxml may include related notes/comments/assets. They are never the selected range's content.
    const main = [...root.children].filter(
      node =>
        node.namespaceURI === packageNamespace &&
        node.localName === 'part' &&
        node.getAttributeNS(packageNamespace, 'name') === '/word/document.xml',
    )
    if (main.length !== 1) throw new ContextFailure('context_unavailable')
    const data = [...main[0]!.children].filter(
      node => node.namespaceURI === packageNamespace && node.localName === 'xmlData',
    )
    if (data.length !== 1 || data[0]!.children.length !== 1) throw new ContextFailure('context_unavailable')
    root = data[0]!.children[0]!
  }
  if (root.namespaceURI !== wordNamespace) throw new ContextFailure('context_unavailable')
  if (root.localName === 'document') {
    const bodies = [...root.children].filter(node => node.namespaceURI === wordNamespace && node.localName === 'body')
    if (bodies.length !== 1) throw new ContextFailure('context_unavailable')
    root = bodies[0]!
  }
  if (!['body', 'p', 'tbl', 'hdr', 'ftr', 'footnote', 'endnote'].includes(root.localName))
    throw new ContextFailure('context_unavailable')
  return root
}

/** A native range package can carry the enclosing section after its one content paragraph. */
export function contextMarkupParagraph(xml: string): Element | null {
  const root = contextMarkupRoot(xml)
  const children = root.localName === 'p' ? [root] : [...root.children]
  const last = children.at(-1)
  if (root.localName === 'body' && last?.namespaceURI === wordNamespace && last.localName === 'sectPr') children.pop()
  return children.length === 1 && children[0]!.namespaceURI === wordNamespace && children[0]!.localName === 'p'
    ? children[0]!
    : null
}
export function inspectContextMarkup(xml: string): Pick<ContextBlock, 'objects' | 'cells'> {
  const root = contextMarkupRoot(xml)
  const elements = [root, ...root.getElementsByTagNameNS(wordNamespace, '*')]
  const has = (name: string) => elements.some(node => node.localName === name)
  const objects: ContextBlock['objects'] = []
  for (const [tag, kind] of [
    ['drawing', 'drawing'],
    ['pict', 'drawing'],
    ['object', 'drawing'],
    ['fldChar', 'field'],
    ['fldSimple', 'field'],
    ['hyperlink', 'hyperlink'],
    ['bookmarkStart', 'bookmark'],
    ['sdt', 'content_control'],
    ['ins', 'revision'],
    ['del', 'revision'],
    ['commentRangeStart', 'comment'],
    ['footnoteReference', 'note'],
    ['endnoteReference', 'note'],
    ['tbl', 'table'],
  ] as const)
    if (has(tag) && !objects.includes(kind)) objects.push(kind)
  if (root.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'blip').length)
    objects.push('image')
  const cells: string[][] = []
  const tables = elements.filter(node => node.localName === 'tbl')
  if (tables.length) {
    const rows = tables[0]!.getElementsByTagNameNS(wordNamespace, 'tr')
    if (tables.length !== 1 || rows.length > 40 || has('gridSpan') || has('vMerge') || has('hMerge'))
      objects.push('complex_table')
    else {
      for (const row of rows) {
        const values = [...row.getElementsByTagNameNS(wordNamespace, 'tc')].map(cell => {
          const parts: string[] = []
          for (const node of cell.getElementsByTagNameNS(wordNamespace, '*')) {
            if (node.localName === 't') parts.push(node.textContent ?? '')
            if (node.localName === 'tab') parts.push('\t')
            if (node.localName === 'br') parts.push('\n')
          }
          return parts.join('')
        })
        if (values.length > 20 || values.some(value => value.length > 4096)) {
          objects.push('complex_table')
          break
        }
        cells.push(values)
      }
    }
  }
  return { objects, cells: objects.includes('complex_table') ? [] : cells }
}

export async function contextFingerprint(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return `sha256:${[...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('')}`
}

/** Read-only range-package proof. Word regenerates these serialization IDs even without an edit. */
export async function contextMarkupFingerprint(xml: string): Promise<string> {
  return contextRootFingerprint(contextMarkupRoot(xml))
}

export async function contextRootFingerprint(main: Element): Promise<string> {
  const volatile = new Set<Attr>()
  const hex = (value: string) => /^[\da-f]{8}$/i.test(value)
  for (const element of [main, ...main.getElementsByTagNameNS(wordNamespace, '*')]) {
    for (const attribute of element.attributes) {
      if (
        (attribute.localName === 'paraId' && isParagraphIdentityAttribute(element, attribute)) ||
        (attribute.namespaceURI === wordNamespace &&
          hex(attribute.value) &&
          ((element.localName === 'p' && ['rsidR', 'rsidRDefault', 'rsidP'].includes(attribute.localName)) ||
            (element.localName === 'tr' && ['rsidR', 'rsidTr'].includes(attribute.localName)) ||
            (element.localName === 'sectPr' && ['rsidR', 'rsidSect'].includes(attribute.localName))))
      )
        volatile.add(attribute)
    }
  }
  // Inline drawing identities change when the containing paragraph mark is included.
  // Relationships, image bytes, alt text, geometry and the drawing's real ID stay bound.
  for (const frame of main.getElementsByTagNameNS(drawingNamespace, 'inline')) {
    for (const name of ['anchorId', 'editId']) {
      const id = frame.getAttributeNodeNS(drawing2010Namespace, name)
      if (id && hex(id.value)) volatile.add(id)
    }
  }
  const document = main.ownerDocument
  const omitted = new Set<Node>()
  // Word can alternate between an omitted view and an explicit default view.
  // Revision IDs/authors/dates, relationships, assets and other settings remain in the proof.
  for (const part of document.getElementsByTagNameNS(packageNamespace, 'part')) {
    if (
      part.getAttributeNS(packageNamespace, 'name') !== '/word/settings.xml' ||
      part.getAttributeNS(packageNamespace, 'contentType') !==
        'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml'
    )
      continue
    const data = [...part.children].find(e => e.namespaceURI === packageNamespace && e.localName === 'xmlData')
    const settings = data?.children.length === 1 ? data.children[0] : null
    if (settings?.namespaceURI !== wordNamespace || settings.localName !== 'settings') continue
    const views = [...settings.children].filter(e => e.namespaceURI === wordNamespace && e.localName === 'view')
    const view = views[0]
    if (
      views.length === 1 &&
      view &&
      !view.childNodes.length &&
      view.attributes.length === 1 &&
      view.getAttributeNS(wordNamespace, 'val') === 'normal'
    )
      omitted.add(view)
    for (const inventory of settings.children) {
      if (inventory.namespaceURI !== wordNamespace || inventory.localName !== 'rsids') continue
      for (const entry of inventory.children) {
        if (entry.namespaceURI !== wordNamespace || !['rsid', 'rsidRoot'].includes(entry.localName)) continue
        const value = entry.getAttributeNodeNS(wordNamespace, 'val')
        if (value && hex(value.value)) volatile.add(value)
      }
    }
  }
  const canonical = (node: Node): unknown => {
    if (node.nodeType !== 1) return [node.nodeType, node.nodeName, node.nodeValue]
    const element = node as Element
    return [
      element.namespaceURI,
      element.nodeName,
      [...element.attributes]
        .map(attribute => [
          attribute.namespaceURI,
          attribute.name,
          // A typed marker cannot collide with an invalid literal metadata value.
          volatile.has(attribute) ? ['serialization'] : ['literal', attribute.value],
        ])
        .sort((a, b) => JSON.stringify(a.slice(0, 2)).localeCompare(JSON.stringify(b.slice(0, 2)))),
      [...element.childNodes].filter(child => !omitted.has(child)).map(canonical),
    ]
  }
  return await contextFingerprint(JSON.stringify(canonical(document.documentElement)))
}
