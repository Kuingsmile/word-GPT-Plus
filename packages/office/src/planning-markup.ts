import { type PlanningTarget, ProposalStyleSchema } from '@word-gpt-plus/core'

import {
  contextMarkupParagraph,
  isInsertedEmojiFont,
  isNativeHanFontHint,
  isParagraphIdentityAttribute,
} from './context-markup.ts'
import type { InsertedSpan } from './inserted-text.ts'

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
/** Narrow, read-only support proof. Never serializes or reconstructs OOXML. Unknown markup refuses. */
export function inspectPlanningMarkup(
  xml: string,
  expectedText: string,
  inserted?: readonly InsertedSpan[],
): Pick<PlanningTarget, 'contentSupport' | 'style'> {
  return inspectPlainParagraph(contextMarkupParagraph(xml), expectedText, inserted)
}

export function inspectPlainParagraph(
  paragraph: Element | null,
  expectedText: string,
  inserted?: readonly InsertedSpan[],
): Pick<PlanningTarget, 'contentSupport' | 'style'> {
  const unsupported = { contentSupport: 'unsupported', style: null } as const
  if (paragraph?.namespaceURI !== ns || paragraph.localName !== 'p') return unsupported
  let text = ''
  let style: PlanningTarget['style'] = null
  const parentTags: Record<string, readonly string[]> = {
    p: ['pPr', 'r'],
    pPr: ['pStyle'],
    pStyle: [],
    r: ['rPr', 't'],
    rPr: [],
    t: [],
  }
  const inspect = (element: Element): boolean => {
    if (element.localName === 'rPr' && element.children.length) {
      const run = element.parentElement
      if (run?.namespaceURI !== ns || run.localName !== 'r' || run.children[0] !== element) return false
      const value = [...run.children]
        .filter(child => child.namespaceURI === ns && child.localName === 't')
        .map(child => child.textContent ?? '')
        .join('')
      return (
        isNativeHanFontHint(element, value) ||
        (!!inserted &&
          inserted.some(span => span.start <= text.length && text.length + value.length <= span.end) &&
          isInsertedEmojiFont(element, value))
      )
    }
    const children = parentTags[element.localName]
    if (!children || element.namespaceURI !== ns) return false
    if ([...element.children].some(child => !children.includes(child.localName) || !inspect(child))) return false
    // Namespace declarations, serialization revision IDs and xml:space do not change this text mapping.
    for (const attribute of element.attributes) {
      if (attribute.namespaceURI === 'http://www.w3.org/2000/xmlns/') continue
      if (attribute.namespaceURI === 'http://www.w3.org/XML/1998/namespace' && attribute.localName === 'space') continue
      if (element.localName === 'p' && attribute.namespaceURI === ns && /^rsid[A-Za-z]+$/.test(attribute.localName))
        continue
      if (isParagraphIdentityAttribute(element, attribute)) continue
      if (element.localName === 'pStyle' && attribute.namespaceURI === ns && attribute.localName === 'val') continue
      return false
    }
    if (element.localName === 't') text += element.textContent ?? ''
    else if ([...element.childNodes].some(node => node.nodeType === 3 && node.textContent?.trim())) return false
    if (element.localName === 'pStyle') {
      const parsed = ProposalStyleSchema.safeParse(element.getAttributeNS(ns, 'val'))
      if (!parsed.success || style !== null) return false
      style = parsed.data
    }
    return true
  }
  return inspect(paragraph) && text === expectedText ? { contentSupport: 'plain_text', style } : unsupported
}
