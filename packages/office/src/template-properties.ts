// Only these WordprocessingML formatting leaves can cross from a template into
// another package. Never import a subtree, relationship, style ID or text node.
const paragraph = {
  keepNext: 'val',
  keepLines: 'val',
  pageBreakBefore: 'val',
  widowControl: 'val',
  spacing: 'before beforeLines beforeAutospacing after afterLines afterAutospacing line lineRule',
  ind: 'start startChars end endChars left leftChars right rightChars hanging hangingChars firstLine firstLineChars',
  contextualSpacing: 'val',
  jc: 'val',
}
const run = {
  rFonts: 'ascii hAnsi eastAsia cs asciiTheme hAnsiTheme eastAsiaTheme cstheme',
  b: 'val',
  bCs: 'val',
  i: 'val',
  iCs: 'val',
  caps: 'val',
  smallCaps: 'val',
  strike: 'val',
  dstrike: 'val',
  color: 'val themeColor themeTint themeShade',
  spacing: 'val',
  kern: 'val',
  sz: 'val',
  szCs: 'val',
  highlight: 'val',
  u: 'val color themeColor themeTint themeShade',
}
const page = {
  pgSz: 'w h orient code',
  pgMar: 'top right bottom left header footer gutter',
}

// Insert missing elements in schema order without moving existing document data.
const order = new Map(
  Object.entries({
    styles: 'docDefaults latentStyles style',
    docDefaults: 'rPrDefault pPrDefault',
    style: 'pPr rPr tblPr trPr tcPr tblStylePr',
    pPr: 'keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange',
    rPr: 'rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange',
    sectPr:
      'pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign noEndnote titlePg textDirection bidi rtlGutter docGrid printerSettings sectPrChange',
  }).map(([name, sequence]) => [name, sequence.split(' ')]),
)

export function children(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter(el => el.namespaceURI === parent.namespaceURI && el.localName === name)
}
export function child(parent: Element | undefined, name: string) {
  return parent && children(parent, name)[0]
}
export function attribute(el: Element | undefined, name = 'val') {
  return el?.getAttributeNS(el.namespaceURI, name) ?? ''
}

export function ensure(parent: Element, name: string): Element {
  const existing = child(parent, name)
  if (existing) return existing
  const sequence = order.get(parent.localName)
  const next =
    sequence &&
    Array.from(parent.children).find(
      el => el.namespaceURI === parent.namespaceURI && sequence.indexOf(el.localName) > sequence.indexOf(name),
    )
  const node = parent.ownerDocument.createElementNS(parent.namespaceURI, (parent.prefix || 'w') + ':' + name)
  parent.insertBefore(node, next ?? null)
  return node
}

type Properties = Map<string, [string, string][]>
function extract(parent: Element | undefined, allowed: Record<string, string>): Properties {
  const props: Properties = new Map()
  if (!parent) return props
  for (const el of Array.from(parent.children)) {
    if (
      el.namespaceURI !== parent.namespaceURI ||
      !Object.hasOwn(allowed, el.localName) ||
      el.childElementCount ||
      el.textContent?.trim()
    )
      continue
    const values: [string, string][] = []
    for (const key of allowed[el.localName]!.split(' ')) {
      const value = attribute(el, key)
      if (value && value.length <= 128) values.push([key, value])
    }
    if (values.length || (!el.attributes.length && allowed[el.localName] === 'val')) props.set(el.localName, values)
  }
  return props
}

export function applyProperties(parent: Element, properties: Properties): boolean {
  let changed = false
  for (const [name, values] of properties) {
    const old = child(parent, name)
    if (old && old.attributes.length === values.length && values.every(([key, value]) => attribute(old, key) === value))
      continue
    const node = ensure(parent, name)
    for (const attr of Array.from(node.attributes)) node.removeAttributeNode(attr)
    for (const [key, value] of values)
      node.setAttributeNS(parent.namespaceURI, (parent.prefix || 'w') + ':' + key, value)
    changed = true
  }
  return changed
}

export function formatting(style: Element, defaults = false) {
  return {
    pPr: extract(child(defaults ? child(style, 'pPrDefault') : style, 'pPr'), paragraph),
    rPr: extract(child(defaults ? child(style, 'rPrDefault') : style, 'rPr'), run),
  }
}
export type Formatting = ReturnType<typeof formatting>

export function sampleFormatting(p: Element, firstRun: Element): Formatting {
  return { pPr: extract(child(p, 'pPr'), paragraph), rPr: extract(child(firstRun, 'rPr'), run) }
}

export function pageProperties(section: Element | undefined) {
  return extract(section, page)
}

// Word often writes a script hint on mixed-language text with no actual font
// override. Preserve the hint as well as fonts for scripts the template omits.
export function clearManualFonts(parent: Element | undefined, props: Formatting) {
  const node = child(parent, 'rFonts')
  const fonts = props.rPr.get('rFonts')
  if (!node || !fonts) return false
  const scripts = new Set(fonts.map(([key]) => key.replace(/theme$/i, '')))
  let changed = false
  for (const key of run.rFonts.split(' ')) {
    if (scripts.has(key.replace(/theme$/i, '')) && attribute(node, key)) {
      node.removeAttributeNS(node.namespaceURI, key)
      changed = true
    }
  }
  if (changed && !node.attributes.length) node.remove()
  return changed
}
