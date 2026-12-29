import { z } from 'zod'

import { parseContract, unique } from './validation.ts'

function canWriteXml(value: string) {
  for (const c of value) {
    const point = c.codePointAt(0)!
    if (
      (point >= 0xd800 && point <= 0xdfff) ||
      (point < 32 && ![9, 10, 13].includes(point)) ||
      point === 127 ||
      point === 0xfffe ||
      point === 0xffff
    )
      return false
  }
  return true
}
export const RichTextSchema = z.string().refine(canWriteXml)
export const RichRunSchema = z.strictObject({
  text: RichTextSchema,
  marks: z.array(z.enum(['bold', 'italic', 'code', 'strike'])).refine(unique),
  link: z.string().refine(safeContentUrl).nullable(),
})
export const RichParagraphSchema = z.strictObject({
  type: z.literal('paragraph'),
  style: z.enum(['Normal', 'Heading1', 'Heading2', 'Heading3', 'Heading4', 'Heading5', 'Heading6', 'Quote', 'Code']),
  runs: z.array(RichRunSchema),
  list: z
    .strictObject({
      id: z.number().int().min(1),
      level: z.number().int().min(0).max(8),
      ordered: z.boolean(),
      start: z.number().int().min(1),
    })
    .nullable(),
})
export const RichTableSchema = z
  .strictObject({
    type: z.literal('table'),
    rows: z.array(z.array(z.array(RichRunSchema)).min(1)).min(2),
    widths: z.array(z.number().int().positive()).min(1),
  })
  .refine(t => t.rows.every(r => r.length === t.widths.length) && t.widths.reduce((a, b) => a + b, 0) === 9360)
export type RichRun = z.infer<typeof RichRunSchema>
export type RichParagraph = z.infer<typeof RichParagraphSchema>
export type ContentFormat = 'plain' | 'markdown'
export type ContentLimitation =
  'raw_html' | 'image_source' | 'table_shape' | 'construct' | 'invalid_content' | 'unsafe_link'
export class ContentConversionFailure extends Error {
  readonly code = 'invalid_request'
  readonly limitation: ContentLimitation
  constructor(limitation: ContentLimitation) {
    super(limitation)
    this.limitation = limitation
  }
}
export function safeContentUrl(value: string): boolean {
  return (
    z.url().safeParse(value).success &&
    /^https:\/\/[^/?#@\\]+(?:[/?#]|$)/i.test(value) &&
    !/\s|\\/.test(value) &&
    ![...value].some(c => c.codePointAt(0)! < 32)
  )
}

function decodeBase64(data: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const bytes = new Uint8Array(Math.floor((data.replace(/=+$/, '').length * 6) / 8))
  let offset = 0
  let bits = 0,
    accumulator = 0
  for (const character of data.replace(/=+$/, '')) {
    accumulator = (accumulator << 6) | alphabet.indexOf(character)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[offset++] = (accumulator >> bits) & 255
    }
  }
  if ((accumulator & ((1 << bits) - 1)) !== 0) throw new Error('Noncanonical Base64')
  return bytes
}

/** Discriminated image inputs. A URL can never be supplied to a Base64 API. No fetch is performed here. */
export const ImageInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('remote_image'), url: z.string().refine(safeContentUrl) }),
  z
    .strictObject({
      kind: z.literal('base64_image'),
      mime: z.enum(['image/png', 'image/jpeg']),
      data: z.string().min(4),
    })
    .superRefine((image, ctx) => {
      try {
        if (image.data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw new Error()
        const bytes = decodeBase64(image.data)
        const valid =
          image.mime === 'image/png'
            ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte) && bytes.length >= 33
            : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217
        if (!valid) throw new Error()
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid image bytes for declared MIME.' })
      }
    }),
])
export function imageBytesForBase64Api(input: unknown): string {
  const image = parseContract(ImageInputSchema, input)
  if (image.kind !== 'base64_image') throw new ContentConversionFailure('image_source')
  return image.data
}
export function imageDimensions(input: unknown): { width: number; height: number } {
  const image = parseContract(ImageInputSchema, input)
  if (image.kind !== 'base64_image') throw new ContentConversionFailure('image_source')
  const bytes = decodeBase64(image.data),
    view = new DataView(bytes.buffer)
  let width = 0,
    height = 0
  if (image.mime === 'image/png' && bytes.length >= 33 && [73, 72, 68, 82].every((b, i) => bytes[12 + i] === b)) {
    width = view.getUint32(16)
    height = view.getUint32(20)
  } else if (image.mime === 'image/jpeg') {
    for (let i = 2; i + 8 < bytes.length;) {
      if (bytes[i++] !== 255) break
      const marker = bytes[i++]!,
        length = view.getUint16(i)
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        height = view.getUint16(i + 3)
        width = view.getUint16(i + 5)
        break
      }
      if (length < 2 || i + length > bytes.length) break
      i += length
    }
  }
  if (width < 1 || height < 1) throw new ContentConversionFailure('image_source')
  return { width, height }
}
export const RichImageSchema = z
  .strictObject({
    type: z.literal('image'),
    image: ImageInputSchema,
    alt: RichTextSchema,
  })
  .refine(value => {
    try {
      imageDimensions(value.image)
      return value.image.kind === 'base64_image'
    } catch {
      return false
    }
  })
export const RichContentSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('new_content'),
  blocks: z.array(z.discriminatedUnion('type', [RichParagraphSchema, RichTableSchema, RichImageSchema])).min(1),
})
export type RichContent = z.infer<typeof RichContentSchema>
export function newContentText(content: RichContent): string {
  return content.blocks
    .map(block =>
      block.type === 'image'
        ? block.alt
        : block.type === 'paragraph'
          ? block.runs.map(run => run.text).join('')
          : block.rows.map(row => row.map(cell => cell.map(run => run.text).join('')).join('\t')).join('\n'),
    )
    .join('\n')
}
