import type { Unzipped } from 'fflate'

import {
  applyProperties,
  attribute,
  child,
  children,
  clearManualFonts,
  ensure,
  type Formatting,
  formatting,
  pageProperties,
  sampleFormatting,
} from './template-properties.ts'

const main = 'word/document.xml'
const styles = 'word/styles.xml'
const effects = 'word/stylesWithEffects.xml'
const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])

export interface TemplateOptions {
  pageLayout: boolean
  examples: boolean
  overrideManual: boolean
}

function parse(parts: Unzipped, path: string, name: string, ns?: string): Element {
  const data = parts[path]
  if (!data || data.length > 2_097_152) throw new Error('document_part')
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('unsupported_xml')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  if (
    root.localName !== name ||
    !(ns ? root.namespaceURI === ns : wordNamespaces.has(root.namespaceURI ?? '')) ||
    doc.getElementsByTagName('parsererror').length ||
    doc.getElementsByTagName('*').length > 100_000
  )
    throw new Error('invalid_xml')
  return root
}

function requireLink(parts: Unzipped, path: string, type: string, target: string) {
  const root = parse(parts, path, 'Relationships', 'http://schemas.openxmlformats.org/package/2006/relationships')
  const links = children(root, 'Relationship').filter(el => el.getAttribute('Type')?.endsWith('/' + type))
  const link = links[0]
  const relative = path === '_rels/.rels' ? target : target.slice('word/'.length)
  if (
    links.length !== 1 ||
    !link ||
    link.getAttribute('TargetMode') === 'External' ||
    ![relative, '/' + target].includes(link.getAttribute('Target') ?? '')
  )
    throw new Error('unsupported_package')
}

function readDocument(parts: Unzipped) {
  const types = parse(
    parts,
    '[Content_Types].xml',
    'Types',
    'http://schemas.openxmlformats.org/package/2006/content-types',
  )
  if (
    !children(types, 'Override').some(
      el =>
        el.getAttribute('PartName') === '/' + main &&
        el.getAttribute('ContentType') ===
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    ) ||
    Array.from(types.children).some(el =>
      /macroEnabled|vbaProject|digital-signature/i.test(el.getAttribute('ContentType') ?? ''),
    )
  )
    throw new Error('unsupported_package')
  requireLink(parts, '_rels/.rels', 'officeDocument', main)
  requireLink(parts, 'word/_rels/document.xml.rels', 'styles', styles)
  const body = child(parse(parts, main, 'document'), 'body')
  if (!body) throw new Error('missing_body')
  const styleRoot = parse(parts, styles, 'styles')
  const withEffects = parts[effects] ? parse(parts, effects, 'styles') : undefined
  return { body, styleRoot, withEffects }
}

function encode(root: Element) {
  const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(root.ownerDocument))
  if (bytes.length > 4_194_304) throw new Error('document_size')
  return bytes
}

// IDs such as "1" or "a" are local to a file. Keep the destination's IDs and
// inheritance graph, and match defaults and named styles within their own type.
function styleList(root: Element) {
  return children(root, 'style').flatMap(el => {
    const id = attribute(el, 'styleId')
    const type = attribute(el, 'type') || 'paragraph'
    if (!id || !['paragraph', 'character'].includes(type)) return []
    const label = attribute(child(el, 'name')) || id
    const name = label
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/^(?:标题|heading)\s*([1-9])$/, 'heading $1')
      .replace(/^正文$/, 'normal')
    const isDefault = /^(1|true|on)$/.test(attribute(el, 'default'))
    return [{ el, id, type, label, key: type + ':' + name, isDefault }]
  })
}

function paragraphStyle(p: Element, defaultId: string) {
  return attribute(child(child(p, 'pPr'), 'pStyle')) || defaultId
}

function paragraphExamples(body: Element, defaultId: string) {
  const examples = new Map<string, Formatting>()
  for (const p of children(body, 'p')) {
    const id = paragraphStyle(p, defaultId)
    if (examples.has(id)) continue
    const run = children(p, 'r').find(r => child(r, 't')?.textContent?.trim())
    if (run) examples.set(id, sampleFormatting(p, run))
  }
  return examples
}

function overlay(base: Formatting, overrides: Formatting): Formatting {
  return {
    pPr: new Map([...base.pPr, ...overrides.pPr]),
    rPr: new Map([...base.rPr, ...overrides.rPr]),
  }
}

function updateStyle(style: Element, props: Formatting, inherited?: Formatting) {
  let changed = false
  for (const name of ['pPr', 'rPr'] as const) {
    // A direct value left on the destination style would mask the new base value.
    // Leave unrelated properties and the original basedOn reference intact.
    if (inherited) {
      const group = child(style, name)
      for (const key of inherited[name].keys()) {
        const old = child(group, key)
        if (old && !props[name].has(key)) {
          old.remove()
          changed = true
        }
      }
    }
    if (!props[name].size) continue
    const parent = style.localName === 'docDefaults' ? ensure(style, name + 'Default') : style
    if (applyProperties(ensure(parent, name), props[name])) changed = true
  }
  return changed
}

function updateStyles(source: Element, target: Element, examples: Map<string, Formatting>) {
  const updated = new Map<string, string>()
  const matched = new Map<string, Formatting>()
  const sourceStyles = styleList(source)
  const byName = new Map(sourceStyles.map(style => [style.key, style]))
  const normal = sourceStyles.find(style => style.type === 'paragraph' && style.isDefault)
  const defaults = child(source, 'docDefaults')
  const props = defaults && formatting(defaults, true)
  const defaultsChanged =
    !!props && !!(props.rPr.size || props.pPr.size) && updateStyle(ensure(target, 'docDefaults'), props)
  const targetStyles = styleList(target)
  type Style = (typeof targetStyles)[number]
  const pairs = new Map<string, { style: Style; from: Style }>()
  for (const style of targetStyles) {
    const from = (style.isDefault && style.type === 'paragraph' && normal) || byName.get(style.key)
    if (from) pairs.set(style.id, { style, from })
  }

  // Only follow inheritance shared by both files. Local IDs may differ at every level.
  const resolved = new Map<string, Formatting>()
  function apply(id: string, depth = 0): Formatting {
    const known = resolved.get(id)
    if (known) return known
    if (depth > 64) throw new Error('invalid_style_chain')
    const { style, from } = pairs.get(id)!
    const base = attribute(child(style.el, 'basedOn'))
    const sourceBase = attribute(child(from.el, 'basedOn'))
    let inherited: Formatting | undefined
    if (!base && !sourceBase) inherited = props
    else if (pairs.get(base)?.from.id === sourceBase) inherited = apply(base, depth + 1)
    const direct = formatting(from.el)
    const sample = style.type === 'paragraph' && examples.get(from.id)
    const format = sample ? overlay(direct, sample) : direct
    if (updateStyle(style.el, format, inherited)) updated.set(id, style.label)
    const effective = inherited ? overlay(inherited, format) : format
    if (style.type === 'paragraph') {
      if (style.isDefault) matched.set('', effective)
      matched.set(id, effective)
    }
    resolved.set(id, effective)
    return effective
  }
  for (const id of pairs.keys()) apply(id)
  return { updated, matched, defaultsChanged }
}

// Let the matched style take precedence only for properties it actually supplies.
// Keep emphasis, character styles, list indents, revision history and objects.
function clearOverrides(p: Element, props: Formatting) {
  let changed = false
  function remove(parent: Element | undefined, keys: string[], group: keyof Formatting) {
    for (const key of keys) {
      const node = child(parent, key)
      if (node && props[group].has(key)) {
        node.remove()
        changed = true
      }
    }
  }
  const pPr = child(p, 'pPr')
  remove(pPr, ['spacing', 'jc'], 'pPr')
  if (!child(pPr, 'numPr')) remove(pPr, ['ind'], 'pPr')
  function clearRun(rPr: Element | undefined) {
    if (!rPr || child(rPr, 'rStyle')) return
    if (clearManualFonts(rPr, props)) changed = true
    remove(rPr, ['sz', 'szCs', 'color'], 'rPr')
  }
  clearRun(child(pPr, 'rPr'))
  for (const r of children(p, 'r')) {
    if (child(r, 't')) clearRun(child(r, 'rPr'))
  }
  return changed
}

function updateSections(template: Element, body: Element) {
  const properties = pageProperties(child(template, 'sectPr'))
  if (!properties.size) return 0
  const sections = children(body, 'p').map(p => child(child(p, 'pPr'), 'sectPr'))
  sections.push(ensure(body, 'sectPr'))
  return sections.filter(section => section && applyProperties(section, properties)).length
}

/** Assemble a download from the destination package. No live Word connection. */
export function applyDocxTemplate(template: Unzipped, document: Unzipped, options: TemplateOptions) {
  const source = readDocument(template)
  const target = readDocument(document)
  const parts = { ...document }
  const examples = options.examples
    ? paragraphExamples(
        source.body,
        styleList(source.styleRoot).find(style => style.isDefault && style.type === 'paragraph')?.id ?? '',
      )
    : new Map<string, Formatting>()
  const result = updateStyles(source.styleRoot, target.styleRoot, examples)
  if (result.updated.size || result.defaultsChanged) parts[styles] = encode(target.styleRoot)
  if (target.withEffects) {
    const extra = updateStyles(source.withEffects ?? source.styleRoot, target.withEffects, examples)
    if (extra.updated.size || extra.defaultsChanged) parts[effects] = encode(target.withEffects)
    for (const [id, label] of extra.updated) result.updated.set(id, label)
    result.defaultsChanged ||= extra.defaultsChanged
  }
  const sections = options.pageLayout ? updateSections(source.body, target.body) : 0
  let paragraphs = 0
  if (options.overrideManual) {
    for (const p of children(target.body, 'p')) {
      const props = result.matched.get(paragraphStyle(p, ''))
      if (props && clearOverrides(p, props)) paragraphs++
    }
  }
  if (sections || paragraphs) parts[main] = encode(target.body)
  return {
    parts,
    changes: { styles: [...result.updated.values()], defaults: result.defaultsChanged, sections, paragraphs },
  }
}
