import { ExecutionFailure, type NativeRevision, proposalLimits } from '@word-gpt-plus/core'

import {
  contextMarkupParagraph,
  isInsertedEmojiFont,
  isNativeHanFontHint,
  isParagraphIdentityAttribute,
} from './context-markup.ts'

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const dateUtcNamespace = 'http://schemas.microsoft.com/office/word/2023/wordml/word16du'
export interface TrackedTextProof {
  original: string
  current: string
  markup: string
  style: string | null
  revisions: Omit<NativeRevision, 'changeId' | 'index'>[]
  spans: {
    start: number
    end: number
    originalStart: number
    originalEnd: number
    currentStart: number
    currentEnd: number
  }[]
}

/** Retain unchanged text and its native runs; never split a UTF-16 surrogate pair. */
export function minimizeTrackedText(removed: string, added: string, start: number) {
  let prefix = 0
  while (prefix < removed.length && prefix < added.length && removed.codePointAt(prefix) === added.codePointAt(prefix))
    prefix += removed.codePointAt(prefix)! > 0xffff ? 2 : 1
  const before = [...removed.slice(prefix)],
    after = [...added.slice(prefix)]
  let suffix = 0
  while (before.length && after.length && before.at(-1) === after.at(-1)) {
    suffix += before.pop()!.length
    after.pop()
  }
  return {
    start: start + prefix,
    removed: removed.slice(prefix, removed.length - suffix),
    added: added.slice(prefix, added.length - suffix),
  }
}

/** Word retains local wall time in w:date and supplies the actual instant in dateUtc. */
function revisionDate(date: string | null, utc: string | null): string | null {
  const parse = (value: string | null, utcOnly = false): number | null => {
    const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/)
    if (!match || (utcOnly && match[7] !== 'Z')) return null
    const [, year, month, day, hour, minute, second, zone] = match
    if (
      Number(year) === 0 ||
      Number(month) < 1 ||
      Number(month) > 12 ||
      Number(day) < 1 ||
      Number(day) > new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate() ||
      Number(hour) > 23 ||
      Number(minute) > 59 ||
      Number(second) > 59 ||
      (zone !== 'Z' &&
        (Number(zone!.slice(1, 3)) > 14 ||
          Number(zone!.slice(4)) > 59 ||
          (Number(zone!.slice(1, 3)) === 14 && Number(zone!.slice(4)) !== 0)))
    )
      return null
    const result = Date.parse(value!)
    return Number.isFinite(result) ? result : null
  }
  const legacy = parse(date)
  if (legacy === null) return null
  if (utc === null) return new Date(legacy).toISOString()
  const instant = parse(utc, true)
  if (instant === null || Math.abs(instant - legacy) > 14 * 3_600_000 || (instant - legacy) % 60_000 !== 0) return null
  return new Date(instant).toISOString()
}
/** Read-only proof of one plain span's native insertions/deletions. No XML is reconstructed. */
export function inspectTrackedText(
  xml: string,
  before: string,
  after: string,
  start: number,
  removed: string,
  added: string,
): TrackedTextProof {
  const fail = (): never => {
    throw new ExecutionFailure('postcondition_failed')
  }
  const paragraph = contextMarkupParagraph(xml)
  if (!paragraph) return fail()
  const result: TrackedTextProof = { original: '', current: '', markup: '', style: null, revisions: [], spans: [] }
  const ids = new Set<string>()
  let deleted = '',
    inserted = ''
  const attributes = (element: Element, allowed: string[]) => {
    if (element.namespaceURI !== ns) fail()
    for (const attr of element.attributes) {
      if (attr.namespaceURI === 'http://www.w3.org/2000/xmlns/') continue
      if (attr.namespaceURI === 'http://www.w3.org/XML/1998/namespace' && attr.localName === 'space') continue
      if (element.localName === 'p' && attr.namespaceURI === ns && /^rsid[A-Za-z]+$/.test(attr.localName)) continue
      if (isParagraphIdentityAttribute(element, attr)) continue
      if (
        ['ins', 'del'].includes(element.localName) &&
        attr.namespaceURI === dateUtcNamespace &&
        attr.localName === 'dateUtc'
      )
        continue
      if (attr.namespaceURI !== ns || !allowed.includes(attr.localName)) fail()
    }
    if (
      element.localName !== 't' &&
      element.localName !== 'delText' &&
      [...element.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())
    )
      fail()
  }
  const runs = (element: Element, deletion: boolean): string => {
    attributes(element, deletion ? ['rsidDel'] : [])
    if (element.localName !== 'r') return fail()
    const deletionSession = element.getAttributeNS(ns, 'rsidDel')
    if (deletionSession !== null && !/^[\da-f]{8}$/i.test(deletionSession)) return fail()
    let text = ''
    let properties: Element | null = null
    for (const child of element.children) {
      attributes(child, [])
      if (child.localName === 'rPr') {
        if (properties || element.children[0] !== child) return fail()
        properties = child
        continue
      }
      if (child.children.length) return fail()
      if (child.localName !== (deletion ? 'delText' : 't')) return fail()
      text += child.textContent ?? ''
    }
    if (
      properties?.children.length &&
      !isNativeHanFontHint(properties, text) &&
      !(element.parentElement?.localName === 'ins' && isInsertedEmojiFont(properties, text))
    )
      return fail()
    return text
  }
  attributes(paragraph, [])
  for (const child of paragraph.children) {
    if (child.localName === 'pPr') {
      attributes(child, [])
      for (const property of child.children) {
        attributes(property, ['val'])
        if (property.localName !== 'pStyle' || property.children.length || result.style !== null) return fail()
        result.style = property.getAttributeNS(ns, 'val')
      }
    } else if (child.localName === 'r') {
      const text = runs(child, false)
      result.original += text
      result.current += text
      result.markup += text
    } else if (child.localName === 'ins' || child.localName === 'del') {
      attributes(child, ['id', 'author', 'date'])
      const id = child.getAttributeNS(ns, 'id'),
        author = child.getAttributeNS(ns, 'author'),
        date = revisionDate(child.getAttributeNS(ns, 'date'), child.getAttributeNS(dateUtcNamespace, 'dateUtc'))
      if (!id || ids.has(id) || author === null || author.length > 256 || !date) return fail()
      ids.add(id)
      const deletion = child.localName === 'del'
      const text = [...child.children].map(run => runs(run, deletion)).join('')
      if (!text || text.length > proposalLimits.text || result.revisions.length >= 32) return fail()
      const offset = result.original.length
      const currentOffset = result.current.length
      if (deletion) {
        if (offset !== start + deleted.length || !removed.startsWith(deleted + text)) return fail()
        deleted += text
        result.original += text
      } else {
        if (offset !== start && offset !== start + removed.length) return fail()
        inserted += text
        result.current += text
      }
      result.spans.push({
        start: result.markup.length,
        end: result.markup.length + text.length,
        originalStart: offset,
        originalEnd: result.original.length,
        currentStart: currentOffset,
        currentEnd: result.current.length,
      })
      result.markup += text
      result.revisions.push({ type: deletion ? 'Deleted' : 'Added', text, author, date })
    } else return fail()
  }
  if (
    result.original !== before ||
    result.current !== after ||
    deleted !== removed ||
    inserted !== added ||
    !result.revisions.length
  )
    return fail()
  return result
}
