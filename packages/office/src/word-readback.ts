import { pkg, w, wp } from './word-parts.ts'

const named = (element: Element, name: string) => element.namespaceURI === w && element.localName === name
function one(parent: Element, name: string): Element | undefined {
  const matches = [...parent.children].filter(child => named(child, name))
  return matches.length === 1 ? matches[0] : undefined
}

function exact(element: Element, expected: Record<string, string>, namespace: string | null = w) {
  const attrs = [...element.attributes].filter(attr => attr.namespaceURI !== 'http://www.w3.org/2000/xmlns/')
  return (
    !element.childNodes.length &&
    attrs.length === Object.keys(expected).length &&
    attrs.every(
      attr =>
        attr.namespaceURI === namespace &&
        Object.hasOwn(expected, attr.localName) &&
        expected[attr.localName] === attr.value,
    )
  )
}

function normalizeInlineImage(drawing: Element): void {
  const run = drawing.parentElement
  const format = run && named(run, 'r') && one(run, 'rPr')
  if (format && !format.attributes.length && !format.textContent?.trim() && format.children.length === 1) {
    const flag = one(format, 'noProof')
    if (flag && exact(flag, {})) format.remove()
  }
  const inline = drawing.firstElementChild
  if (inline?.namespaceURI !== wp || inline.localName !== 'inline') return
  for (const [name, expected] of [
    ['effectExtent', { l: '0', t: '0', r: '0', b: '0' }],
    ['cNvGraphicFramePr', {}],
  ] as const) {
    const matched = [...inline.children].filter(node => node.namespaceURI === wp && node.localName === name)
    if (matched.length === 1 && exact(matched[0]!, expected, null)) matched[0]!.remove()
  }
}

function margins(parent: Element, edges: string[], width: string): boolean {
  const margin = one(parent, 'tblCellMar')
  if (!margin || margin.attributes.length || margin.children.length !== edges.length || margin.textContent?.trim())
    return false
  return edges.every(edge => {
    const value = one(margin, edge)
    return !!value && exact(value, { w: width, type: 'dxa' })
  })
}

/** Only touch this private parsed readback. Accept the specific defaults Word adds to a
 * freshly inserted range. All other nodes still pass through the structural verifier.
 */
export function normalizeReadback(body: Element, endsWithTable: boolean): void {
  const packageRoot = body.ownerDocument.documentElement
  if (!named(body, 'body') || packageRoot.namespaceURI !== pkg || packageRoot.localName !== 'package') return
  // A trailing section belongs to the containing story. Section breaks in paragraphs,
  // duplicate sections and tracked section changes remain unsupported.
  const last = body.lastElementChild
  if (
    last &&
    named(last, 'sectPr') &&
    !last.textContent?.trim() &&
    [...last.children].every(
      child =>
        child.namespaceURI === w &&
        !child.childElementCount &&
        ['pgSz', 'pgMar', 'cols', 'docGrid', 'headerReference', 'footerReference', 'pgNumType', 'titlePg'].includes(
          child.localName,
        ),
    )
  ) {
    last.remove()
    // Word reserves one unformatted closing paragraph after a terminal table.
    // Never discard an intentional paragraph or any paragraph containing a run.
    const end = body.lastElementChild
    const table = end?.previousElementSibling
    if (
      endsWithTable &&
      end &&
      table &&
      named(table, 'tbl') &&
      named(end, 'p') &&
      !end.childNodes.length &&
      [...end.attributes].every(
        attribute =>
          attribute.namespaceURI === w &&
          ['rsidR', 'rsidRDefault'].includes(attribute.localName) &&
          /^[\da-f]{8}$/i.test(attribute.value),
      )
    )
      end.remove()
  }
  for (const drawing of body.getElementsByTagNameNS(w, 'drawing')) normalizeInlineImage(drawing)
  for (const paragraph of body.getElementsByTagNameNS(w, 'pPr')) {
    if (!one(paragraph, 'numPr')) continue
    const widow = one(paragraph, 'widowControl')
    const spacing = one(paragraph, 'spacing')
    const alignment = one(paragraph, 'jc')
    if (widow && exact(widow, {})) widow.remove()
    if (spacing && exact(spacing, { after: '160', line: '278', lineRule: 'auto' })) spacing.remove()
    if (alignment && exact(alignment, { val: 'left' })) alignment.remove()
  }
  for (const table of body.getElementsByTagNameNS(w, 'tblPr')) {
    if (margins(table, ['left', 'right'], '10')) one(table, 'tblCellMar')!.remove()
    const look = one(table, 'tblLook')
    if (
      look &&
      exact(look, {
        val: '04A0',
        firstRow: '1',
        lastRow: '0',
        firstColumn: '1',
        lastColumn: '0',
        noHBand: '0',
        noVBand: '1',
      })
    )
      look.remove()
  }
  for (const row of body.getElementsByTagNameNS(w, 'tr')) {
    const properties = one(row, 'tblPrEx')
    if (
      properties &&
      !properties.attributes.length &&
      properties.children.length === 1 &&
      !properties.textContent?.trim() &&
      margins(properties, ['top', 'bottom'], '0')
    )
      properties.remove()
  }
}

// Word can move a redundant direct outline level into the corresponding built-in heading style.
export function inheritedOutline(styles: Element | undefined, id: string): string | null {
  if (!styles || !/^Heading[1-6]$/.test(id)) return null
  const matches = [...styles.getElementsByTagNameNS(w, 'style')].filter(
    style => style.getAttributeNS(w, 'type') === 'paragraph' && style.getAttributeNS(w, 'styleId') === id,
  )
  const style = matches[0]
  if (matches.length !== 1 || !style || one(style, 'name')?.getAttributeNS(w, 'val') !== 'heading ' + id.slice(-1))
    return null
  const properties = one(style, 'pPr')
  return properties ? (one(properties, 'outlineLvl')?.getAttributeNS(w, 'val') ?? null) : null
}
