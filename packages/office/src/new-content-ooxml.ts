import {
  imageBytesForBase64Api,
  imageDimensions,
  ImageInputSchema,
  type RichContent,
  safeContentUrl,
} from '@word-gpt-plus/core'

import { contextMarkupRoot } from './context-markup.ts'
import { a, newContentParts, pic, pkg, r, rel, w, wp } from './word-parts.ts'
import { inheritedOutline, normalizeReadback } from './word-readback.ts'

/** Flat OPC for insertion into the current document. Standalone file styles never enter this path. */
export function compileNewContent(input: RichContent): string {
  const parts = newContentParts(input).map(part => {
    const data =
      'xml' in part ? `<pkg:xmlData>${part.xml}</pkg:xmlData>` : `<pkg:binaryData>${part.base64}</pkg:binaryData>`
    return `<pkg:part pkg:name="${part.name}" pkg:contentType="${part.type}">${data}</pkg:part>`
  })
  return `<pkg:package xmlns:pkg="${pkg}">${parts.join('')}</pkg:package>`
}

const elements = (element: Element, name: string) => [...element.getElementsByTagNameNS(w, name)]
const val = (element: Element | undefined, name = 'val') => element?.getAttributeNS(w, name) ?? null
/** Semantic readback: text, runs, links, styles, real numbering definitions, cells and grid.
 * Relationship/numbering IDs and run splitting may normalize in Word. Unknown content refuses.
 */
export function newContentProof(xml: string, expectedTail?: RichContent['blocks'][number]['type']): string {
  if (xml.length > 262144) throw new Error('Inserted markup exceeds the bounded proof')
  const root = contextMarkupRoot(xml),
    document = root.ownerDocument
  normalizeReadback(root, expectedTail === 'table')
  const namedPart = (name: string) => {
    const parts = [...document.getElementsByTagNameNS(pkg, 'part')].filter(p => p.getAttributeNS(pkg, 'name') === name)
    if (parts.length > 1) throw new Error('Ambiguous inserted relationship part')
    return parts[0]
  }
  const relationships = [
    ...(namedPart('/word/_rels/document.xml.rels')?.getElementsByTagNameNS(rel, 'Relationship') ?? []),
  ]
  const numbering = namedPart('/word/numbering.xml')
  const styles = namedPart('/word/styles.xml')
  const nums = numbering ? elements(numbering, 'num') : [],
    abstracts = numbering ? elements(numbering, 'abstractNum') : []
  const imageProof = (drawing: Element) => {
    const schema: Record<string, string[]> = {
      [`${w}|drawing`]: [`${wp}|inline`],
      [`${wp}|inline`]: [`${wp}|extent`, `${wp}|docPr`, `${a}|graphic`],
      [`${a}|graphic`]: [`${a}|graphicData`],
      [`${a}|graphicData`]: [`${pic}|pic`],
      [`${pic}|pic`]: [`${pic}|nvPicPr`, `${pic}|blipFill`, `${pic}|spPr`],
      [`${pic}|nvPicPr`]: [`${pic}|cNvPr`, `${pic}|cNvPicPr`],
      [`${pic}|blipFill`]: [`${a}|blip`, `${a}|stretch`],
      [`${a}|stretch`]: [`${a}|fillRect`],
      [`${pic}|spPr`]: [`${a}|xfrm`, `${a}|prstGeom`],
      [`${a}|xfrm`]: [`${a}|off`, `${a}|ext`],
      [`${a}|prstGeom`]: [`${a}|avLst`],
    }
    const walk = (element: Element): void => {
      const children = schema[`${element.namespaceURI}|${element.localName}`] ?? []
      if (
        element.children.length !== children.length ||
        [...element.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())
      )
        throw new Error('Incomplete inserted drawing')
      const found = new Set<string>()
      for (const child of element.children) {
        const key = `${child.namespaceURI}|${child.localName}`
        if (!children.includes(key) || found.has(key)) throw new Error('Unexpected inserted drawing')
        found.add(key)
        walk(child)
      }
    }
    walk(drawing)
    const blip = drawing.getElementsByTagNameNS(a, 'blip')[0],
      extent = drawing.getElementsByTagNameNS(wp, 'extent')[0],
      properties = drawing.getElementsByTagNameNS(wp, 'docPr')[0]
    const id = blip?.getAttributeNS(r, 'embed')
    const frame = drawing.getElementsByTagNameNS(wp, 'inline')[0]!
    const graphic = drawing.getElementsByTagNameNS(a, 'graphicData')[0]!
    if (
      graphic.getAttribute('uri') !== pic ||
      ['distT', 'distL', 'distB', 'distR'].some(name => (frame.getAttribute(name) ?? '0') !== '0')
    )
      throw new Error('Unexpected inserted image layout')
    const relation = relationships.find(
      item =>
        item.getAttribute('Id') === id &&
        item.getAttribute('Type') === `${r}/image` &&
        !item.hasAttribute('TargetMode'),
    )
    const target = relation?.getAttribute('Target')
    if (
      !target ||
      !/^media\/[A-Za-z0-9._-]+\.(?:png|jpg|jpeg)$/.test(target) ||
      blip?.hasAttributeNS(r, 'link') ||
      !extent ||
      !properties
    )
      throw new Error('Missing inserted image relationship')
    const media = namedPart(`/word/${target}`),
      data = media?.getElementsByTagNameNS(pkg, 'binaryData')[0]?.textContent?.replace(/\s/g, '')
    const image = ImageInputSchema.parse({
      kind: 'base64_image',
      mime: media?.getAttributeNS(pkg, 'contentType'),
      data,
    })
    imageDimensions(image)
    const transform = drawing.getElementsByTagNameNS(a, 'xfrm')[0],
      offset = drawing.getElementsByTagNameNS(a, 'off')[0],
      geometry = drawing.getElementsByTagNameNS(a, 'prstGeom')[0],
      size = drawing.getElementsByTagNameNS(a, 'ext')[0]
    return {
      type: 'image',
      mime: image.kind === 'base64_image' ? image.mime : null,
      data: imageBytesForBase64Api(image),
      cx: extent.getAttribute('cx'),
      cy: extent.getAttribute('cy'),
      alt: properties.getAttribute('descr'),
      shape: geometry?.getAttribute('prst'),
      transform: [
        transform?.getAttribute('rot'),
        transform?.getAttribute('flipH'),
        transform?.getAttribute('flipV'),
        offset?.getAttribute('x'),
        offset?.getAttribute('y'),
        size?.getAttribute('cx'),
        size?.getAttribute('cy'),
      ],
    }
  }
  const allowed: Record<string, string[]> = {
    body: ['p', 'tbl'],
    p: ['pPr', 'r', 'hyperlink'],
    pPr: ['pStyle', 'outlineLvl', 'ind', 'numPr'],
    r: ['rPr', 't', 'tab', 'br', 'drawing'],
    rPr: ['b', 'i', 'strike', 'rFonts'],
    hyperlink: ['r'],
    numPr: ['ilvl', 'numId'],
    tbl: ['tblPr', 'tblGrid', 'tr'],
    tblPr: ['tblW', 'tblLayout'],
    tblGrid: ['gridCol'],
    tr: ['trPr', 'tc'],
    trPr: ['tblHeader'],
    tc: ['tcPr', 'p'],
    tcPr: ['tcW'],
    pStyle: [],
    outlineLvl: [],
    ind: [],
    b: [],
    i: [],
    strike: [],
    rFonts: [],
    t: [],
    tab: [],
    br: [],
    ilvl: [],
    numId: [],
    tblW: [],
    tblLayout: [],
    gridCol: [],
    tblHeader: [],
    tcW: [],
  }
  const inspect = (element: Element): void => {
    if (element.namespaceURI === w && element.localName === 'drawing') {
      imageProof(element)
      return
    }
    const permitted = allowed[element.localName]
    if (!permitted || element.namespaceURI !== w) throw new Error('Unknown inserted structure')
    if (element.localName !== 't' && [...element.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim()))
      throw new Error('Unexpected inserted literal')
    const seen = new Set<string>()
    for (const child of element.children) {
      if (
        !permitted.includes(child.localName) ||
        (seen.has(child.localName) &&
          !['p', 'r', 't', 'br', 'tab', 'hyperlink', 'tbl', 'tr', 'tc', 'gridCol'].includes(child.localName))
      )
        throw new Error('Unknown or duplicated inserted property')
      seen.add(child.localName)
      inspect(child)
    }
  }
  inspect(root)
  const listIds = new Map<string, number>()
  const runs = (parent: Element, link: string | null = null): unknown[] => {
    const output: { text: string; marks: string[]; link: string | null }[] = []
    for (const node of parent.children) {
      if (node.namespaceURI !== w) throw new Error('Unknown inserted object')
      if (node.localName === 'pPr') continue
      if (node.localName === 'hyperlink') {
        const id = node.getAttributeNS(r, 'id')
        const target = relationships
          .find(
            e =>
              e.getAttribute('Id') === id &&
              e.getAttribute('Type') === `${r}/hyperlink` &&
              e.getAttribute('TargetMode') === 'External',
          )
          ?.getAttribute('Target')
        if (!target || !safeContentUrl(target)) throw new Error('Missing inserted link relationship')
        output.push(...(runs(node, target) as typeof output))
        continue
      }
      if (node.localName !== 'r') throw new Error('Unknown inserted run')
      const properties = [...node.children].find(e => e.localName === 'rPr')
      const marks: string[] = []
      for (const property of properties?.children ?? []) {
        const mark = ({ b: 'bold', i: 'italic', strike: 'strike', rFonts: 'code' } as Record<string, string>)[
          property.localName
        ]
        if (!mark || (property.localName === 'rFonts' && val(property, 'ascii') !== 'Consolas'))
          throw new Error('Unexpected inserted formatting')
        if (!['0', 'false', 'off'].includes(val(property) ?? '')) marks.push(mark)
      }
      let value = ''
      for (const child of node.children) {
        if (child.localName === 'rPr') continue
        if (child.localName === 't') value += child.textContent
        else if (child.localName === 'tab') value += '\t'
        else if (child.localName === 'br' && !val(child, 'type')) value += '\n'
        else throw new Error('Unknown inserted text structure')
      }
      if (!value) continue
      output.push({ text: value, marks: marks.sort(), link })
    }
    const merged: typeof output = []
    for (const run of output) {
      const last = merged.at(-1)
      if (last && JSON.stringify(last.marks) === JSON.stringify(run.marks) && last.link === run.link)
        last.text += run.text
      else merged.push({ ...run })
    }
    return merged
  }
  const describeParagraph = (p: Element) => {
    const drawings = elements(p, 'drawing')
    if (drawings.length) {
      if (
        drawings.length !== 1 ||
        elements(p, 'r').length !== 1 ||
        elements(p, 't').length ||
        elements(p, 'rPr').length ||
        elements(p, 'tab').length ||
        elements(p, 'br').length ||
        elements(p, 'hyperlink').length ||
        elements(p, 'pPr').length
      )
        throw new Error('Unsupported mixed image paragraph')
      return imageProof(drawings[0]!)
    }
    const properties = [...p.children].find(e => e.localName === 'pPr')
    if (
      properties &&
      [...properties.children].some(e => !['pStyle', 'outlineLvl', 'ind', 'numPr'].includes(e.localName))
    )
      throw new Error('Unknown inserted paragraph formatting')
    const style = val(elements(p, 'pStyle')[0]) ?? 'Normal'
    const numId = val(elements(p, 'numId')[0])
    let list = null
    if (numId) {
      const num = nums.find(n => val(n, 'numId') === numId)
      const abstractId = num && val(elements(num, 'abstractNumId')[0])
      const abstract = abstracts.find(n => val(n, 'abstractNumId') === abstractId)
      const level = Number(val(elements(p, 'ilvl')[0]) ?? 0)
      const definition = abstract && elements(abstract, 'lvl').find(l => Number(val(l, 'ilvl')) === level)
      if (!definition || elements(num!, 'lvlOverride').length)
        throw new Error('Missing or changed numbering definition')
      const format = val(elements(definition, 'numFmt')[0]),
        start = Number(val(elements(definition, 'start')[0]))
      const label = val(elements(definition, 'lvlText')[0])
      if (!['bullet', 'decimal'].includes(format ?? '') || label !== (format === 'bullet' ? '•' : `%${level + 1}.`))
        throw new Error('Unexpected numbering')
      if (!listIds.has(numId)) listIds.set(numId, listIds.size + 1)
      list = { id: listIds.get(numId), level, format, start }
    }
    return {
      type: 'paragraph',
      style,
      outline: val(elements(p, 'outlineLvl')[0]) ?? inheritedOutline(styles, style),
      indent: val(elements(p, 'ind')[0], 'left'),
      list,
      runs: runs(p),
    }
  }
  const blocks = [...root.children].map(block => {
    if (block.localName === 'p') return describeParagraph(block)
    if (block.localName !== 'tbl') throw new Error('Unknown inserted block')
    const widths = elements(block, 'gridCol').map(e => Number(val(e, 'w')))
    const rows = [...block.children]
      .filter(e => e.localName === 'tr')
      .map(row =>
        [...row.children]
          .filter(e => e.localName === 'tc')
          .map(cell => {
            if (elements(cell, 'gridSpan').length || elements(cell, 'vMerge').length || elements(cell, 'tbl').length)
              throw new Error('Unexpected inserted cell shape')
            const paragraphs = [...cell.children].filter(e => e.localName === 'p')
            if (paragraphs.length !== 1) throw new Error('Unexpected inserted cell paragraphs')
            if (
              Number(val(elements(cell, 'tcW')[0], 'w')) !==
              widths[[...row.children].filter(e => e.localName === 'tc').indexOf(cell)]
            )
              throw new Error('Unexpected cell width')
            return describeParagraph(paragraphs[0]!)
          }),
      )
    if (
      !widths.length ||
      widths.some(width => !Number.isInteger(width) || width <= 0) ||
      rows.some(row => row.length !== widths.length)
    )
      throw new Error('Unexpected table widths')
    return {
      type: 'table',
      widths,
      rows,
      width: val(elements(block, 'tblW')[0], 'w'),
      layout: val(elements(block, 'tblLayout')[0], 'type'),
      headers: elements(block, 'tr').map(row => elements(row, 'tblHeader').length),
    }
  })
  return JSON.stringify(blocks)
}
