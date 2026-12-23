import {
  ExecutionFailure,
  type OrganizationFormat,
  type OrganizationState,
  OrganizationStyleSchema,
} from '@word-gpt-plus/core'

import {
  contextMarkupFingerprint,
  contextMarkupRoot,
  isNativeHanFontHint,
  isParagraphIdentityAttribute,
} from './context-markup.ts'

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const attributes = (e: Element) => [...e.attributes].filter(a => a.namespaceURI !== 'http://www.w3.org/2000/xmlns/')
const only = (e: Element, names: string[]) =>
  attributes(e).every(a => a.namespaceURI === w && names.includes(a.localName))
function targetRoot(xml: string): Element {
  const root = contextMarkupRoot(xml)
  if (['p', 'tbl'].includes(root.localName)) return root
  const children = [...root.children]
  const last = children.at(-1)
  if (root.localName === 'body' && last?.namespaceURI === w && last.localName === 'sectPr') children.pop()
  if (children.length !== 1 || !['p', 'tbl'].includes(children[0]!.localName)) throw new ExecutionFailure('unsupported')
  return children[0]!
}
/** Read-only finite shape proof. Section breaks, fields, rich runs, annotations and merged/nested tables refuse. */
export function inspectOrganizationMarkup(xml: string): { kind: OrganizationState['kind']; pageBreak: boolean } | null {
  try {
    const target = targetRoot(xml)
    let breaks = 0,
      seenText = false
    const allowed: Record<string, string[]> = {
      p: ['pPr', 'r'],
      pPr: ['pStyle', 'numPr', 'ind'],
      pStyle: [],
      numPr: ['ilvl', 'numId'],
      ilvl: [],
      numId: [],
      ind: [],
      r: ['rPr', 't', 'br'],
      rPr: [],
      t: [],
      br: [],
      tbl: ['tblPr', 'tblGrid', 'tr'],
      tblPr: ['tblStyle', 'tblW', 'tblLook', 'tblBorders', 'tblLayout'],
      tblStyle: [],
      tblW: [],
      tblLook: [],
      tblLayout: [],
      tblBorders: ['top', 'bottom', 'left', 'right', 'insideH', 'insideV'],
      top: [],
      bottom: [],
      left: [],
      right: [],
      insideH: [],
      insideV: [],
      tblGrid: ['gridCol'],
      gridCol: [],
      tr: ['tc'],
      tc: ['tcPr', 'p'],
      tcPr: ['tcW'],
      tcW: [],
    }
    const inspect = (e: Element): boolean => {
      if (e.namespaceURI !== w || !allowed[e.localName]) return false
      if (e.localName === 'rPr' && e.children.length)
        return isNativeHanFontHint(e, e.parentElement?.getElementsByTagNameNS(w, 't')[0]?.textContent ?? '')
      if ([...e.children].some(c => !allowed[e.localName]!.includes(c.localName) || !inspect(c))) return false
      const names = [...e.children].map(c => c.localName)
      if (['pPr', 'numPr', 'tblPr'].includes(e.localName) && new Set(names).size !== names.length) return false
      if (e.localName === 'p' && names.filter(n => n === 'pPr').length > 1) return false
      if (e.localName === 't') seenText ||= !!e.textContent
      if (e.localName === 'br') {
        if (target.localName !== 'p' || seenText || ++breaks > 1 || e.getAttributeNS(w, 'type') !== 'page') return false
      }
      for (const a of attributes(e)) {
        if (
          e.localName === 'p' &&
          (isParagraphIdentityAttribute(e, a) || (a.namespaceURI === w && /^rsid[A-Za-z]+$/.test(a.localName)))
        )
          continue
        if (e.localName === 't' && a.namespaceURI === 'http://www.w3.org/XML/1998/namespace' && a.localName === 'space')
          continue
        const permitted: Record<string, string[]> = {
          pStyle: ['val'],
          ilvl: ['val'],
          numId: ['val'],
          ind: ['left', 'right', 'start', 'end', 'firstLine', 'hanging'],
          br: ['type'],
          tblStyle: ['val'],
          tblW: ['w', 'type'],
          tblLook: ['val', 'firstRow', 'lastRow', 'firstColumn', 'lastColumn', 'noHBand', 'noVBand'],
          tblLayout: ['type'],
          gridCol: ['w'],
          tcW: ['w', 'type'],
          top: ['val', 'sz', 'space', 'color'],
          bottom: ['val', 'sz', 'space', 'color'],
          left: ['val', 'sz', 'space', 'color'],
          right: ['val', 'sz', 'space', 'color'],
          insideH: ['val', 'sz', 'space', 'color'],
          insideV: ['val', 'sz', 'space', 'color'],
        }
        if (a.namespaceURI !== w || !permitted[e.localName]?.includes(a.localName)) return false
      }
      return e.localName === 't' || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())
    }
    if (!inspect(target)) return null
    if (target.localName === 'tbl') {
      const rows = [...target.children].filter(e => e.localName === 'tr')
      const width = rows[0]?.children.length ?? 0
      if (!width || width > 20 || !rows.length || rows.length > 40 || rows.some(r => r.children.length !== width))
        return null
    }
    return { kind: target.localName === 'p' ? 'paragraph' : 'table', pageBreak: breaks === 1 }
  } catch {
    return null
  }
}
export function nativeOrganizationState(
  paragraph: Word.Paragraph,
  xml: string,
  table?: Word.Table,
): OrganizationState | undefined {
  const proof = inspectOrganizationMarkup(xml)
  if (!proof) return undefined
  if (!Number.isFinite(paragraph.leftIndent) || !Number.isFinite(paragraph.firstLineIndent)) return undefined
  const style =
    proof.kind === 'table'
      ? { kind: 'table' as const, name: table?.styleBuiltIn }
      : paragraph.styleBuiltIn === 'Other'
        ? { kind: 'custom' as const, name: paragraph.style }
        : { kind: 'builtin' as const, name: paragraph.styleBuiltIn }
  if (proof.kind === 'paragraph' && !OrganizationStyleSchema.safeParse(style).success) return undefined
  if (proof.kind === 'table' && !['TableGrid', 'PlainTable1', 'PlainTable2'].includes(String(style.name)))
    return undefined
  const list = paragraph.listItemOrNullObject
  const levelType =
    list.isNullObject || paragraph.listOrNullObject.isNullObject
      ? undefined
      : paragraph.listOrNullObject.levelTypes[list.level]
  if (!list.isNullObject && levelType !== 'Bullet' && levelType !== 'Number') return undefined
  return {
    kind: proof.kind,
    style,
    leftIndent: paragraph.leftIndent,
    firstLineIndent: paragraph.firstLineIndent,
    list: list.isNullObject ? null : { type: levelType === 'Number' ? 'number' : 'bullet', level: list.level },
    pageBreak: proof.pageBreak,
  } as OrganizationState
}
/** Compare every remaining range-package value after removing ONLY the explicitly approved properties. */
export async function organizationPayload(xml: string, format: OrganizationFormat, newList = false): Promise<string> {
  const target = targetRoot(xml)
  const properties = [...target.children].find(e => e.localName === (format.kind === 'table' ? 'tblPr' : 'pPr'))
  if (properties) {
    for (const child of [...properties.children]) {
      if (format.style && child.localName === (format.kind === 'table' ? 'tblStyle' : 'pStyle')) child.remove()
      if (format.kind === 'paragraph' && format.list && child.localName === 'numPr') {
        if (newList) child.remove()
        else for (const level of [...child.children].filter(e => e.localName === 'ilvl')) level.remove()
      }
      if (format.kind === 'paragraph' && child.localName === 'ind') {
        if (format.leftIndent !== undefined) for (const name of ['left', 'start']) child.removeAttributeNS(w, name)
        if (format.firstLineIndent !== undefined)
          for (const name of ['firstLine', 'hanging']) child.removeAttributeNS(w, name)
        if (only(child, []) && !child.children.length) child.remove()
      }
    }
    if (!properties.children.length && !attributes(properties).length) properties.remove()
  }
  if (format.kind === 'paragraph' && format.pageBreak) {
    for (const br of [...target.getElementsByTagNameNS(w, 'br')]) {
      if (br.getAttributeNS(w, 'type') !== 'page') throw new ExecutionFailure('unsupported')
      const run = br.parentElement!
      br.remove()
      if (!run.children.length && !attributes(run).length) run.remove()
    }
  }
  return await contextMarkupFingerprint(new XMLSerializer().serializeToString(target.ownerDocument))
}

/** A new native list may add one numbering instance/definition and its internal relationship. */
export async function organizationPreserved(
  before: string,
  after: string,
  format: OrganizationFormat,
  newList: boolean,
): Promise<boolean> {
  if (!newList || format.kind !== 'paragraph' || !format.list)
    return (await organizationPayload(before, format, newList)) === (await organizationPayload(after, format, newList))
  const previous = targetRoot(before).ownerDocument,
    nextTarget = targetRoot(after),
    next = nextTarget.ownerDocument
  const pkg = 'http://schemas.microsoft.com/office/2006/xmlPackage'
  const parts = (doc: Document, name: string) =>
    [...doc.getElementsByTagNameNS(pkg, 'part')].filter(p => p.getAttributeNS(pkg, 'name') === name)
  // Standalone range XML has no packaged resources; native list metadata is independently checked.
  if (!next.getElementsByTagNameNS(pkg, 'package').length)
    return (await organizationPayload(before, format, true)) === (await organizationPayload(after, format, true))
  const id = nextTarget.getElementsByTagNameNS(w, 'numId')[0]?.getAttributeNS(w, 'val')
  if (!id || !/^[1-9]\d{0,9}$/.test(id)) return false
  const oldParts = parts(previous, '/word/numbering.xml'),
    newParts = parts(next, '/word/numbering.xml')
  if (oldParts.length > 1 || newParts.length !== 1) return false
  const numbering = newParts[0]!.getElementsByTagNameNS(w, 'numbering')[0]
  const oldNumbering = oldParts[0]?.getElementsByTagNameNS(w, 'numbering')[0]
  if (
    !numbering ||
    [...(oldNumbering?.children ?? [])].some(e => e.localName === 'num' && e.getAttributeNS(w, 'numId') === id)
  )
    return false
  if (
    newParts[0]!.getAttributeNS(pkg, 'contentType') !==
      'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml' ||
    newParts[0]!.children.length !== 1 ||
    newParts[0]!.children[0]!.localName !== 'xmlData' ||
    newParts[0]!.children[0]!.children.length !== 1 ||
    numbering.parentElement !== newParts[0]!.children[0]
  )
    return false
  const nums = [...numbering.children].filter(e => e.localName === 'num' && e.getAttributeNS(w, 'numId') === id)
  if (nums.length !== 1 || !only(nums[0]!, ['numId']) || nums[0]!.children.length !== 1) return false
  const reference = nums[0]!.children[0]!
  const abstractId = reference.getAttributeNS(w, 'val')
  if (
    reference.namespaceURI !== w ||
    reference.localName !== 'abstractNumId' ||
    !only(reference, ['val']) ||
    reference.children.length ||
    !abstractId
  )
    return false
  const definitions = [...numbering.children].filter(
    e => e.localName === 'abstractNum' && e.getAttributeNS(w, 'abstractNumId') === abstractId,
  )
  if (definitions.length !== 1) return false
  const definition = definitions[0]!
  const allowed = new Set([
    'abstractNum',
    'nsid',
    'multiLevelType',
    'tmpl',
    'name',
    'lvl',
    'start',
    'numFmt',
    'lvlText',
    'lvlJc',
    'pPr',
    'tabs',
    'tab',
    'ind',
    'rPr',
    'rFonts',
    'color',
    'sz',
    'suff',
    'isLgl',
    'lvlRestart',
  ])
  const nodes = [definition, ...definition.getElementsByTagNameNS('*', '*')]
  if (
    nodes.length > 180 ||
    nodes.some(
      e =>
        e.namespaceURI !== w ||
        !allowed.has(e.localName) ||
        attributes(e).some(a => a.namespaceURI !== w || a.value.length > 128),
    )
  )
    return false
  const levels = [...definition.children].filter(e => e.localName === 'lvl')
  const level = levels.filter(e => e.getAttributeNS(w, 'ilvl') === String(format.list!.level))
  const expected = format.list.type === 'number' ? 'decimal' : 'bullet'
  if (level.length !== 1 || level[0]!.getElementsByTagNameNS(w, 'numFmt')[0]?.getAttributeNS(w, 'val') !== expected)
    return false
  const oldDefinition = [...(oldNumbering?.children ?? [])].find(
    e => e.localName === 'abstractNum' && e.getAttributeNS(w, 'abstractNumId') === abstractId,
  )
  nums[0]!.remove()
  if (!oldDefinition) definition.remove()
  if (!oldParts.length) {
    if (numbering.children.length) return false
    newParts[0]!.remove()
  }
  const relName = '/word/_rels/document.xml.rels'
  const relNs = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const oldRels = parts(previous, relName),
    newRels = parts(next, relName)
  if (oldRels.length > 1 || newRels.length > 1) return false
  const oldIds = new Set(
    [...(oldRels[0]?.getElementsByTagNameNS(relNs, 'Relationship') ?? [])].map(e => e.getAttribute('Id')),
  )
  const addedRelationships = [...(newRels[0]?.getElementsByTagNameNS(relNs, 'Relationship') ?? [])].filter(
    e => !oldIds.has(e.getAttribute('Id')),
  )
  if (addedRelationships.length > 1) return false
  for (const rel of [...(newRels[0]?.getElementsByTagNameNS(relNs, 'Relationship') ?? [])]) {
    if (oldIds.has(rel.getAttribute('Id'))) continue
    if (
      rel.getAttribute('Type') !== 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering' ||
      rel.getAttribute('Target') !== 'numbering.xml' ||
      (rel.hasAttribute('TargetMode') && rel.getAttribute('TargetMode') !== 'Internal') ||
      [...rel.attributes].some(a => !['Id', 'Type', 'Target', 'TargetMode'].includes(a.name))
    )
      return false
    rel.remove()
  }
  if (!oldRels.length && newRels.length) {
    const data = newRels[0]!.children[0],
      rels = data?.children[0]
    if (
      newRels[0]!.children.length !== 1 ||
      data?.localName !== 'xmlData' ||
      data.children.length !== 1 ||
      rels?.localName !== 'Relationships' ||
      rels.namespaceURI !== relNs ||
      rels.children.length
    )
      return false
    newRels[0]!.remove()
  }
  return (
    (await organizationPayload(before, format, true)) ===
    (await organizationPayload(new XMLSerializer().serializeToString(next), format, true))
  )
}
