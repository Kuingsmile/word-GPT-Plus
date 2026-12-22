import MarkdownIt from 'markdown-it'
import type { z } from 'zod'

import { type EvidenceSource, verifyGroundedAnswer } from './document-context.ts'
import {
  ContentConversionFailure,
  type ContentFormat,
  DraftDocumentSchema,
  DraftTextSchema,
  imageDimensions,
  ImageInputSchema,
  type RichContent,
  RichContentSchema,
  type RichParagraph,
  type RichRun,
  type RichTableSchema,
  safeContentUrl,
} from './rich-content.ts'
import { limits, parseContract, utf8Bytes } from './validation.ts'

// HTML is tokenized to reject it explicitly. It is never rendered or passed to Word.
const parser = new MarkdownIt({ html: true, linkify: false, typographer: false, breaks: false })
type Token = ReturnType<typeof parser.parse>[number]
const paragraph = (
  runs: RichRun[],
  style: RichParagraph['style'] = 'Normal',
  list: RichParagraph['list'] = null,
): RichParagraph => ({ type: 'paragraph', style, runs, list })
function runs(tokens: Token[]): RichRun[] {
  const result: RichRun[] = [],
    marks: RichRun['marks'] = []
  let link: string | null = null
  for (const token of tokens) {
    const mark = token.type.startsWith('strong_')
      ? 'bold'
      : token.type.startsWith('em_')
        ? 'italic'
        : token.type.startsWith('s_')
          ? 'strike'
          : null
    if (mark) {
      if (token.nesting === 1) marks.push(mark)
      else marks.splice(marks.lastIndexOf(mark), 1)
    } else if (token.type === 'link_open') {
      const href = token.attrGet('href')
      link = typeof href === 'string' ? href : null
      if (!link || !safeContentUrl(link)) throw new ContentConversionFailure('unsafe_link')
    } else if (token.type === 'link_close') link = null
    else if (['text', 'code_inline', 'softbreak', 'hardbreak'].includes(token.type)) {
      result.push({
        text: token.type.endsWith('break') ? '\n' : token.content,
        marks: [...new Set([...marks, ...(token.type === 'code_inline' ? ['code' as const] : [])])],
        link,
      })
    } else if (token.type === 'image') throw new ContentConversionFailure('image_source')
    else throw new ContentConversionFailure(token.type.includes('html') ? 'raw_html' : 'construct')
  }
  return result
}
function tableCells(line: string): number {
  // Count only unescaped delimiters; markdown-it owns the cell parsing and inline syntax.
  const value = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
  let count = 1,
    escaped = false
  for (const character of value) {
    if (character === '|' && !escaped) count++
    escaped = character === '\\' && !escaped
  }
  return count
}
/** Maintained parser tokens -> bounded application AST. Never HTML or a document reconstruction. */
export function convertNewContent(source: string, format: ContentFormat): RichContent {
  return convert(source, format, false)
}
export function convertDraftDocument(source: string, format: ContentFormat): RichContent {
  return convert(source, format, true)
}
// Keep long draft paragraphs intact in Word by splitting large runs at a Unicode boundary.
function splitRuns(run: RichRun): RichRun[] {
  const parts: RichRun[] = []
  let text = run.text
  while (text.length > 8192) {
    const end = /[\uD800-\uDBFF]/.test(text.charAt(8191)) ? 8191 : 8192
    parts.push({ ...run, text: text.slice(0, end) })
    text = text.slice(end)
  }
  return [...parts, { ...run, text }]
}
function convert(source: string, format: ContentFormat, file: boolean): RichContent {
  const schema = file ? DraftDocumentSchema : RichContentSchema
  if (!DraftTextSchema.safeParse(source).success) throw new ContentConversionFailure('content_limit')
  if (format === 'plain') {
    const lines = source.split(/\r\n|\r|\n/)
    if (lines.length > (file ? 512 : limits.insertionBlocks)) throw new ContentConversionFailure('content_limit')
    return parseContract(schema, {
      schemaVersion: 1,
      kind: 'new_content',
      blocks: lines.map(line => paragraph(splitRuns({ text: line, marks: [], link: null }))),
    })
  }
  const lines = source.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  const tokens = parser.parse(source, {})
  const blocks: RichContent['blocks'] = []
  const lists: NonNullable<RichParagraph['list']>[] = []
  const itemParagraphs: number[] = []
  let listId = 0,
    quote = 0,
    style: RichParagraph['style'] = 'Normal',
    consumed = 0
  const blanks = (until: number) => {
    for (; consumed < until; consumed++)
      if (lines[consumed] === '' || /^\s+$/.test(lines[consumed]!))
        blocks.push(paragraph([{ text: lines[consumed]!, marks: [], link: null }]))
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.map && !token.type.endsWith('_close')) blanks(token.map[0])
    if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
      if (lists.length >= 9) throw new ContentConversionFailure('content_limit')
      lists.push({
        id: ++listId,
        level: lists.length,
        ordered: token.type === 'ordered_list_open',
        start: Number(token.attrGet('start') ?? 1),
      })
      if (listId > 16) throw new ContentConversionFailure('content_limit')
    } else if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') lists.pop()
    else if (token.type === 'list_item_open') itemParagraphs.push(0)
    else if (token.type === 'list_item_close') itemParagraphs.pop()
    else if (token.type === 'blockquote_open') {
      quote++
      if (quote > 1) throw new ContentConversionFailure('construct')
    } else if (token.type === 'blockquote_close') quote--
    else if (token.type === 'heading_open') style = `Heading${token.tag.slice(1)}` as RichParagraph['style']
    else if (token.type === 'heading_close') style = 'Normal'
    else if (token.type === 'inline') {
      if (quote && style !== 'Normal') throw new ContentConversionFailure('construct')
      if (lists.length) {
        const index = itemParagraphs.length - 1
        itemParagraphs[index] = (itemParagraphs[index] ?? 0) + 1
        if (itemParagraphs[index]! > 1) throw new ContentConversionFailure('construct')
      }
      if (token.children?.length === 1 && token.children[0]!.type === 'image') {
        if (quote || lists.length) throw new ContentConversionFailure('image_source')
        const image = token.children[0]!,
          src = image.attrGet('src')
        const match = typeof src === 'string' ? /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(src) : null
        if (!match) throw new ContentConversionFailure('image_source')
        try {
          const bytes = parseContract(ImageInputSchema, { kind: 'base64_image', mime: match[1], data: match[2] })
          imageDimensions(bytes)
          blocks.push({ type: 'image', image: bytes, alt: image.content })
        } catch {
          throw new ContentConversionFailure('image_source')
        }
        consumed = Math.max(consumed, token.map?.[1] ?? consumed)
        continue
      }
      let content = token.content
      if (token.map && style === 'Normal' && !lists.length && !quote) content = lines.slice(...token.map).join('\n')
      // List/quote syntax indentation is structural; retain all trailing literal spaces.
      else if (token.map)
        content = content
          .split('\n')
          .map((line, n) => line.replace(/[ \t]+$/, '') + (lines[token.map![0] + n]?.match(/[ \t]+$/)?.[0] ?? ''))
          .join('\n')
      const children = parser.parseInline(content, {})[0]?.children ?? []
      blocks.push(paragraph(runs(children), quote ? 'Quote' : style, lists.at(-1) ? { ...lists.at(-1)! } : null))
      consumed = Math.max(consumed, token.map?.[1] ?? consumed)
    } else if (token.type === 'fence' || token.type === 'code_block') {
      if (quote || lists.length) throw new ContentConversionFailure('construct')
      blocks.push(paragraph([{ text: token.content, marks: ['code'], link: null }], 'Code'))
      consumed = Math.max(consumed, token.map?.[1] ?? consumed)
    } else if (token.type === 'table_open') {
      if (quote || lists.length) throw new ContentConversionFailure('construct')
      if (!token.map) throw new ContentConversionFailure('table_shape')
      const rows: z.infer<typeof RichTableSchema>['rows'] = []
      for (i++; i < tokens.length && tokens[i]!.type !== 'table_close'; i++) {
        const item = tokens[i]!
        if (item.type === 'tr_open') rows.push([])
        if (item.type === 'inline') rows.at(-1)!.push(runs(item.children ?? []))
      }
      const columns = rows[0]?.length ?? 0
      if (
        !columns ||
        columns > 12 ||
        rows.length > 41 ||
        rows.some(r => r.length !== columns) ||
        lines.slice(...token.map).some(line => tableCells(line) !== columns)
      )
        throw new ContentConversionFailure('table_shape')
      const widths = Array.from(
        { length: columns },
        (_, n) => Math.floor(9360 / columns) + (n < 9360 % columns ? 1 : 0),
      )
      blocks.push({ type: 'table', rows, widths })
      consumed = token.map[1]
    } else if (!['paragraph_open', 'paragraph_close', 'list_item_open', 'list_item_close'].includes(token.type))
      throw new ContentConversionFailure(token.type.includes('html') ? 'raw_html' : 'construct')
  }
  blanks(lines.length)
  if (!blocks.length) blocks.push(paragraph([{ text: '', marks: [], link: null }]))
  try {
    for (const block of blocks) {
      if (block.type === 'paragraph') block.runs = block.runs.flatMap(splitRuns)
      else if (block.type === 'table') block.rows = block.rows.map(row => row.map(cell => cell.flatMap(splitRuns)))
    }
    if (utf8Bytes(JSON.stringify(blocks)) > (file ? 393_216 : 196_608))
      throw new ContentConversionFailure('content_limit')
    return parseContract(schema, { schemaVersion: 1, kind: 'new_content', blocks })
  } catch {
    throw new ContentConversionFailure('content_limit')
  }
}

const messageParser = new MarkdownIt({ html: false, linkify: false, typographer: false, maxNesting: 16 })
/** Display consumes tokens as text or a fixed set of elements. Never return provider HTML. */
export function parseMessageMarkdown(source: string) {
  return messageParser.parse(source, {})
}

/** Require each source ID to be plain visible text, exactly where the pane can turn it into a source button. */
export function verifyGroundedMarkdown(source: string, sources: EvidenceSource[]): boolean {
  const visible: string[] = []
  const labels: string[] = []
  const ids = /\[S[1-9]\d?\]/g
  for (const token of parseMessageMarkdown(source)) {
    if (token.type === 'inline') {
      let inLink = false
      for (const part of token.children ?? []) {
        if (part.type === 'link_open') inLink = true
        if (part.type === 'link_close') inLink = false
        if (!inLink && part.type === 'text') labels.push(...(part.content.match(ids) ?? []))
        visible.push(part.type === 'softbreak' || part.type === 'hardbreak' ? '\n' : part.content)
      }
      visible.push('\n')
    } else if (token.type === 'code_block' || token.type === 'fence') visible.push(token.content, '\n')
  }
  const text = visible.join('')
  const plain = labels.join('')
  return (
    plain === (source.match(ids) ?? []).join('') &&
    plain === (text.match(ids) ?? []).join('') &&
    verifyGroundedAnswer(text, sources)
  )
}
