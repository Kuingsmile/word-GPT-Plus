import { type Unzipped, unzipSync } from 'fflate'

export type DocxInput = 'reference' | 'template' | 'document'
export type DocxJob = { input: DocxInput; buffer: ArrayBuffer } | { input: 'pack'; parts: Unzipped }

const main = 'word/document.xml'
const templateParts = new Set([
  '[Content_Types].xml',
  '_rels/.rels',
  'word/_rels/document.xml.rels',
  main,
  'word/styles.xml',
  'word/stylesWithEffects.xml',
])

// Only the destination needs to round-trip media and other unrelated parts. Never
// resolve archive names on disk or inflate the template's attachments.
export function unpackDocx(buffer: ArrayBuffer, input: DocxInput): Unzipped {
  if (buffer.byteLength > 8_388_608) throw new Error('file_size')
  const names = new Set<string>()
  const expected = new Map<string, number>()
  let expanded = 0
  const parts = unzipSync(new Uint8Array(buffer), {
    filter({ name, size, originalSize, compression }) {
      const key = name.toLowerCase()
      if (names.size >= 1024 || names.has(key)) throw new Error('archive_size')
      names.add(key)
      if (input === 'reference' && name !== main) return false
      if (
        !name ||
        name === '__proto__' ||
        /[\\:\p{Cc}]|^\/|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/u.test(name) ||
        /(?:^|\/)vbaproject\.bin$|^_xmlsignatures\//i.test(name)
      )
        throw new Error('unsupported_archive')
      if (input === 'template' && !templateParts.has(name)) return false
      expanded += originalSize
      if (
        expanded > 33_554_432 ||
        (templateParts.has(name) && (!originalSize || originalSize > 2_097_152)) ||
        size > buffer.byteLength ||
        (compression === 0 && originalSize !== size)
      )
        throw new Error('document_part')
      expected.set(name, originalSize)
      return true
    },
  })
  if (!parts[main]) throw new Error('missing_document')
  for (const [name, length] of expected) {
    if (parts[name]?.length !== length) throw new Error('document_part')
  }
  return parts
}
