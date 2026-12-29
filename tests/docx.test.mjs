import assert from 'node:assert/strict'
import { test } from 'node:test'

import { unzipSync, zipSync } from 'fflate'

import { unpackDocx } from '../apps/taskpane/src/docx-archive.ts'
import { convertNewContent } from '../packages/core/src/markdown.ts'
import { newContentText } from '../packages/core/src/rich-content.ts'
import { buildDocx } from '../packages/office/src/docx.ts'
import { compileNewContent } from '../packages/office/src/new-content-ooxml.ts'

const read = (archive, path = 'word/document.xml') => Buffer.from(unzipSync(archive)[path]).toString()

test('Local DOCX readers only expand the parts their workflow needs', () => {
  const parts = unzipSync(buildDocx(convertNewContent('Local text', 'plain')))
  parts['word/media/image1.png'] = Uint8Array.of(1, 2, 3)
  const { buffer } = zipSync(parts)
  assert.deepEqual(Object.keys(unpackDocx(buffer, 'reference')), ['word/document.xml'])
  const template = unpackDocx(buffer, 'template')
  assert.deepEqual(template['word/styles.xml'], parts['word/styles.xml'])
  assert.equal(template['word/media/image1.png'], undefined)
  assert.equal(template['word/numbering.xml'], undefined)
  assert.deepEqual(unpackDocx(buffer, 'document'), parts)
})

test('Formatting rejects malformed names, duplicate parts and unsupported active content', () => {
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
  assert.throws(() => unpackDocx(new ArrayBuffer(16), 'document'))
})

test('DOCX reads support large parts, large archives and more than 1024 entries', () => {
  const main = 'word/document.xml'
  const data = Uint8Array.of(42)
  const many = Object.fromEntries(Array.from({ length: 1100 }, (_, i) => ['part' + i, data]))
  const parts = { [main]: new Uint8Array(9_000_000), 'word/styles.xml': new Uint8Array(2_100_000), ...many }
  const archive = zipSync(parts, { level: 0 })
  assert.equal(unpackDocx(archive.buffer, 'template')['word/styles.xml'].length, 2_100_000)
  assert.equal(unpackDocx(archive.buffer, 'reference')[main].length, 9_000_000)
  assert.equal(Object.keys(unpackDocx(archive.buffer, 'document')).length, 1102)
  const expanded = zipSync({ [main]: data, 'word/media/data.bin': new Uint8Array(34_000_000) })
  assert.equal(unpackDocx(expanded.buffer, 'document')['word/media/data.bin'].length, 34_000_000)
})

test('A standalone Word document preserves Unicode runs, literal markup, tabs and blank lines', () => {
  const source = 'A'.repeat(8191) + '🌍中文 & <w:field/>\n\nA\tB'
  const content = convertNewContent(source, 'plain')
  assert.equal(newContentText(content), source)
  const bytes = buildDocx(content)
  assert.deepEqual(buildDocx(content), bytes)
  const doc = read(bytes)
  assert.equal(doc.split('<w:p>').length - 1, 3)
  assert.match(doc, /🌍中文 &amp; &lt;w:field\/&gt;/)
  assert.match(doc, /<w:tab\/>/)
  assert.doesNotMatch(doc, /�|<w:field\/>/)
  assert.doesNotMatch(read(bytes, '[Content_Types].xml'), /macroEnabled|vbaProject/)
  assert.doesNotMatch(read(bytes, 'word/_rels/document.xml.rels'), /External/)
  for (const invalid of ['\u0000', '\uFFFF', '\uFFFE', '\uDFFF'])
    assert.throws(() => convertNewContent(invalid, 'plain'), { limitation: 'invalid_content' })
})

test('Rich insertion and standalone downloads handle long text while keeping page styles local to the file', () => {
  const source = '# Title\n\n## Section\n\n| Part | Total |\n|---|---|\n| Main section | 6 |'
  const content = convertNewContent(source, 'markdown')
  const fragment = compileNewContent(content)
  const file = buildDocx(content, 'markdown')
  assert.doesNotMatch(fragment, /w:sectPr|Times New Roman|w:tblBorders|w:jc w:val="right"/)
  assert.match(read(file), /w:sectPr/)
  assert.match(read(file), /w:jc w:val="right"/)
  assert.match(read(file, 'word/styles.xml'), /Times New Roman/)
  assert.equal(compileNewContent(content), fragment)
  const paragraphs = Array.from({ length: 1000 }, (_, i) => 'Line ' + i).join('\n') + '\n' + '字'.repeat(70000)
  const large = convertNewContent(paragraphs, 'plain')
  assert.equal(newContentText(large), paragraphs)
  assert.match(compileNewContent(large), /Line 999/)
  assert.match(read(buildDocx(large)), /Line 999/)
})

test('Word downloads support HTTPS links and reject external images and raw HTML', () => {
  const content = convertNewContent('[Details](https://example.com/?a=1&b=2)', 'markdown')
  const rels = read(buildDocx(content, 'markdown'), 'word/_rels/document.xml.rels')
  assert.match(rels, /Target="https:\/\/example.com\/\?a=1&amp;b=2" TargetMode="External"/)
  for (const raw of ['<iframe>bad</iframe>', '![external](https://invalid.test/image.png)', '[local](file.txt)'])
    assert.throws(() => convertNewContent(raw, 'markdown'))
  const unsafe = structuredClone(content)
  unsafe.blocks[0].runs[0].link = 'http://example.test'
  assert.throws(() => buildDocx(unsafe, 'markdown'))
})
