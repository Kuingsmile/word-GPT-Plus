import { contextLimits, ExecutionFailure, type ExecutionGuard, type TextSpan } from '@word-gpt-plus/core'

import { contextMarkupParagraph, contextRootFingerprint, isParagraphIdentityAttribute } from './context-markup.ts'
import type { LiveState } from './execution-state.ts'
import type { InsertedSpan } from './inserted-text.ts'
import { inside } from './paragraph-window.ts'
import { inspectPlainParagraph } from './planning-markup.ts'
import { a, pic, r, w, wp } from './word-parts.ts'

const named = (element: Element, name: string) => element.namespaceURI === w && element.localName === name

function inlinePicture(drawing: Element) {
  const frame = drawing.firstElementChild
  const data = drawing.getElementsByTagNameNS(a, 'graphicData')
  const blips = drawing.getElementsByTagNameNS(a, 'blip')
  return (
    drawing.children.length === 1 &&
    frame?.namespaceURI === wp &&
    frame.localName === 'inline' &&
    data.length === 1 &&
    data[0]!.getAttribute('uri') === pic &&
    data[0]!.getElementsByTagNameNS(pic, 'pic').length === 1 &&
    blips.length === 1 &&
    !!blips[0]!.getAttributeNS(r, 'embed') &&
    !drawing.getElementsByTagNameNS(w, '*').length
  )
}

/** Map the text Word actually returned. The parsed package stays local and is never written back. */
export function inspectPictureParagraph(xml: string, text: string, inserted?: readonly InsertedSpan[]) {
  const paragraph = contextMarkupParagraph(xml)
  if (!paragraph) return null
  const plain = paragraph.cloneNode(true) as Element
  const parts = ['']
  const pictures: Element[] = []
  for (const run of plain.children) {
    if (!named(run, 'r')) continue
    for (const child of run.children) {
      if (named(child, 't')) parts[parts.length - 1] += child.textContent ?? ''
      if (!named(child, 'drawing')) continue
      if (pictures.length >= contextLimits.inlinePictures || !inlinePicture(child)) return null
      pictures.push(child)
      parts.push('')
    }
    // Desktop Word commonly marks a standalone picture as exempt from spelling checks.
    const properties = run.firstElementChild
    const flag = properties?.firstElementChild
    if (
      run.children.length === 2 &&
      named(run.children[1]!, 'drawing') &&
      properties &&
      named(properties, 'rPr') &&
      !properties.attributes.length &&
      !properties.textContent?.trim() &&
      properties.children.length === 1 &&
      flag &&
      named(flag, 'noProof') &&
      !flag.attributes.length &&
      !flag.childNodes.length
    )
      properties.remove()
  }
  if (!pictures.length) return null
  const marker = ['', '\u0001', '\uFFFC'].find(value => parts.join(value) === text)
  if (marker === undefined) return null
  for (const picture of pictures) {
    const placeholder = plain.ownerDocument.createElementNS(w, 'w:t')
    placeholder.textContent = marker
    picture.replaceWith(placeholder)
  }
  const proof = inspectPlainParagraph(plain, text, inserted)
  if (proof.contentSupport !== 'plain_text') return null
  let offset = 0
  const textSpans = parts.map(part => {
    const start = offset
    const end = start + part.length
    offset = end + marker.length
    return { start, end }
  })
  // Bind the original drawings in order, their relationships, bytes and paragraph
  // properties. Word can split text runs and regenerate textId after a text edit.
  const structure = () => {
    for (const run of [...paragraph.children]) {
      if (!named(run, 'r')) continue
      if (!run.getElementsByTagNameNS(w, 'drawing').length) run.remove()
      else for (const child of [...run.children]) if (named(child, 't')) child.remove()
    }
    for (const attr of [...paragraph.attributes])
      if (attr.localName === 'textId' && isParagraphIdentityAttribute(paragraph, attr))
        paragraph.removeAttributeNode(attr)
    return contextRootFingerprint(paragraph)
  }
  return { textSpans, style: proof.style, structure }
}

export interface PictureState {
  textSpans: TextSpan[]
  structure: string
}

// Word may omit a terminal drawing from the content-only OOXML. Check even
// apparently plain targets against the independent native picture collection.
export function queuePictures(range: Word.Range) {
  return range.inlinePictures.load({ width: true, $top: contextLimits.inlinePictures + 1 })
}

/** Resolve against native picture endpoints, never a search across flattened paragraph text. */
export async function textSegment(
  context: Word.RequestContext,
  { range, text, state, inlinePictures }: LiveState,
  index: number | undefined,
  check: ExecutionGuard,
) {
  if (!state.pictures && index === undefined) return { range, text, start: 0 }
  if (index === undefined) throw new ExecutionFailure('unsupported')
  const span = state.pictures?.textSpans[index]
  if (!span) throw new ExecutionFailure('unsupported')
  const pictures = inlinePictures.items
  const from = index ? pictures[index - 1]!.getRange('End') : range.getRange('Start')
  const to = index < pictures.length ? pictures[index]!.getRange('Start') : range.getRange('End')
  const segment = from.expandTo(to)
  segment.load('text')
  const membership = segment.compareLocationWith(range)
  const embedded = queuePictures(segment)
  await context.sync()
  check()
  if (!inside(membership.value) || embedded.items.length || segment.text !== text.slice(span.start, span.end))
    throw new ExecutionFailure('stale_target')
  return { range: segment, text: segment.text, start: span.start }
}
