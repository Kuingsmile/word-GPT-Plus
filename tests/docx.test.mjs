import assert from 'node:assert/strict'
import { test } from 'node:test'

import { unzipSync, zipSync } from 'fflate'

import { unpackDocx } from '../apps/taskpane/src/docx-archive.ts'
import { convertDraftDocument, convertNewContent } from '../packages/core/src/markdown.ts'
import { newContentText } from '../packages/core/src/rich-content.ts'
import { limits } from '../packages/core/src/validation.ts'
import { buildDraftDocx } from '../packages/office/src/docx.ts'
import { compileNewContent } from '../packages/office/src/new-content-ooxml.ts'

const read = (archive, path = 'word/document.xml') => Buffer.from(unzipSync(archive)[path]).toString()

test('Local DOCX readers only expand the parts their workflow needs', () => {
  const parts = unzipSync(buildDraftDocx(convertDraftDocument('Local text', 'plain')))
  parts['word/media/image1.png'] = Uint8Array.of(1, 2, 3)
  const { buffer } = zipSync(parts)
  assert.deepEqual(Object.keys(unpackDocx(buffer, 'reference')), ['word/document.xml'])
  const template = unpackDocx(buffer, 'template')
  assert.deepEqual(template['word/styles.xml'], parts['word/styles.xml'])
  assert.equal(template['word/media/image1.png'], undefined)
  assert.equal(template['word/numbering.xml'], undefined)
  assert.deepEqual(unpackDocx(buffer, 'document'), parts)
})

test('Formatting rejects unsafe or oversized archives before creating a copy', () => {
  const main = 'word/document.xml'
  const data = Uint8Array.of(42)
  for (const name of [
    '../other',
    'word/../file',
    'word\\file',
    'Word/Document.xml',
    'word/vbaProject.bin',
    '_xmlsignatures/sig1.xml',
  ]) {
    const archive = zipSync({ [main]: data, [name]: data })
    assert.throws(() => unpackDocx(archive.buffer, 'document'))
  }
  assert.throws(() => unpackDocx(new ArrayBuffer(8_388_609), 'document'), /file_size/)
  const oversized = zipSync({ [main]: data, 'word/styles.xml': new Uint8Array(2_097_153) })
  assert.throws(() => unpackDocx(oversized.buffer, 'template'), /document_part/)
  assert.deepEqual(unpackDocx(oversized.buffer, 'reference')[main], data)
  const many = Object.fromEntries(Array.from({ length: 1024 }, (_, i) => ['part' + i, data]))
  assert.throws(() => unpackDocx(zipSync({ [main]: data, ...many }).buffer, 'document'), /archive_size/)
})

test('A standalone Word document preserves Unicode runs, literal markup, tabs and blank lines', () => {
  const source = 'A'.repeat(8191) + '🌍中文 & <w:field/>\n\nA\tB'
  const content = convertDraftDocument(source, 'plain')
  assert.equal(newContentText(content), source)
  const bytes = buildDraftDocx(content)
  assert.deepEqual(buildDraftDocx(content), bytes)
  const doc = read(bytes)
  assert.equal(doc.split('<w:p>').length - 1, 3)
  assert.match(doc, /🌍中文 &amp; &lt;w:field\/&gt;/)
  assert.match(doc, /<w:tab\/>/)
  assert.doesNotMatch(doc, /�|<w:field\/>/)
  assert.doesNotMatch(read(bytes, '[Content_Types].xml'), /macroEnabled|vbaProject/)
  assert.doesNotMatch(read(bytes, 'word/_rels/document.xml.rels'), /External/)
  for (const invalid of ['\u0000', '\uFFFF', '\uFFFE', '\uDFFF', 'a'.repeat(32769), '\n'.repeat(512)])
    assert.throws(() => convertDraftDocument(invalid, 'plain'), { limitation: 'content_limit' })
})

test('File formatting cannot restyle the open document or bypass live edit limits', () => {
  const source = '# Title\n\n## Section\n\n| Part | Total |\n|---|---|\n| Main section | 6 |'
  const content = convertNewContent(source, 'markdown')
  const fragment = compileNewContent(content)
  const file = buildDraftDocx(content, 'markdown')
  assert.doesNotMatch(fragment, /w:sectPr|Times New Roman|w:tblBorders|w:jc w:val="right"/)
  assert.match(read(file), /w:sectPr/)
  assert.match(read(file), /w:jc w:val="right"/)
  assert.match(read(file, 'word/styles.xml'), /Times New Roman/)
  assert.equal(compileNewContent(content), fragment)
  const paragraphs = Array.from({ length: limits.insertionBlocks + 1 }, (_, i) => 'Line ' + i).join('\n')
  assert.match(
    compileNewContent(convertNewContent(paragraphs.slice(0, paragraphs.lastIndexOf('\n')), 'plain')),
    /Line 159/,
  )
  const large = convertDraftDocument(paragraphs, 'plain')
  assert.throws(() => convertNewContent(paragraphs, 'plain'))
  assert.throws(() => compileNewContent(large))
  assert.match(read(buildDraftDocx(large)), /Line 159/)
})

test('Only reviewed HTTPS links and embedded image bytes can enter a Word download', () => {
  const content = convertDraftDocument('[Details](https://example.com/?a=1&b=2)', 'markdown')
  const rels = read(buildDraftDocx(content, 'markdown'), 'word/_rels/document.xml.rels')
  assert.match(rels, /Target="https:\/\/example.com\/\?a=1&amp;b=2" TargetMode="External"/)
  for (const raw of ['<iframe>bad</iframe>', '![external](https://invalid.test/image.png)', '[local](file.txt)'])
    assert.throws(() => convertDraftDocument(raw, 'markdown'))
  const unsafe = structuredClone(content)
  unsafe.blocks[0].runs[0].link = 'http://example.test'
  assert.throws(() => buildDraftDocx(unsafe, 'markdown'))
})
