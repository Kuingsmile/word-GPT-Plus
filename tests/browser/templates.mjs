import assert from 'node:assert/strict'
import { test } from 'node:test'

import { strToU8, unzipSync, zipSync } from 'fflate'

import { convertDraftDocument } from '../../packages/core/src/markdown.ts'
import { buildDraftDocx } from '../../packages/office/src/docx.ts'
import { w } from '../../packages/office/src/word-parts.ts'
import { audit, button, label, openPane, openWord, screenshot } from './support.mjs'

const styles = 'word/styles.xml'
const effects = 'word/stylesWithEffects.xml'
const main = 'word/document.xml'
const parts = text => unzipSync(buildDraftDocx(convertDraftDocument(text, 'markdown'), 'markdown'))
const xml = (files, path) => Buffer.from(files[path]).toString()
const file = (files, name = 'template.docx') => ({
  name,
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: Buffer.from(zipSync(files)),
})

async function openTemplate(page) {
  await button(page, 'Add references and tools').click()
  await button(page, 'Apply DOCX template').click()
  await label(page, 'Template DOCX').waitFor()
  return page.getByTestId('template-panel')
}
async function downloadCopy(page, caption = 'Download formatted copy') {
  const pending = page.waitForEvent('download')
  await button(page, caption).click()
  const download = await pending
  assert.equal(download.suggestedFilename(), '报告-formatted.docx')
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  return unzipSync(Buffer.concat(chunks))
}

test('DOCX template matches localized styles, keeps target content and changes only selected page settings', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  const panel = await openTemplate(page)
  const source = parts('Template-only words')
  source[styles] = Buffer.from(`<w:styles xmlns:w="${w}" xmlns:r="urn:other">
    <w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="23"/></w:rPr></w:rPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="正文"/>
      <w:rPr><w:rFonts w:eastAsia="宋体" w:ascii="Arial"/><w:sz w:val="28"/><w:vanish/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="1"><w:name w:val="标题 1"/><w:basedOn w:val="a"/>
      <w:pPr><w:jc w:val="center"/><w:numPr><w:numId w:val="999"/></w:numPr></w:pPr>
      <w:rPr><w:color w:val="005577" r:id="source-only"/><w:sz w:val="42"/><w:t>private</w:t></w:rPr></w:style>
    <w:style w:type="character" w:styleId="link"><w:name w:val="hyperlink"/><w:rPr><w:color w:val="112233"/></w:rPr></w:style>
    <w:style w:type="character" w:styleId="Quote"><w:name w:val="Quote"/><w:rPr><w:sz w:val="111"/></w:rPr></w:style>
  </w:styles>`)
  source[main] = Buffer.from(
    xml(source, main)
      .replace('<w:pgSz', '<w:headerReference w:type="default" r:id="source-only"/><w:pgSz')
      .replace('w:w="12240"', 'w:w="11906"')
      .replace('w:left="1440"', 'w:left="960"'),
  )
  source['word/header1.xml'] = Buffer.from('private header')
  source['word/media/private.png'] = Uint8Array.of(9)
  const target = parts('# 标题\n\nText **bold** [link](https://example.org)\n\n1. Entry')
  target[effects] = target[styles]
  target[main] = strToU8(
    xml(target, main)
      .replace('</w:pPr>', '<w:sectPr><w:cols w:num="2"/></w:sectPr></w:pPr>')
      .replace('<w:pgSz', '<w:headerReference w:type="default" r:id="keep"/><w:pgSz'),
  )
  target['word/media/target.png'] = Uint8Array.of(1, 2, 3, 4)
  target['word/header1.xml'] = strToU8('keep original header')
  await label(page, 'Template DOCX').setInputFiles(file(source))
  await label(page, 'Document to format').setInputFiles(file(target, '报告.DOCX'))
  await panel.getByText('Sections with new page settings · 2').waitFor()
  await panel.getByText('Styles updated · 3').click()
  await panel.getByText(/Normal · heading 1 · Hyperlink/).waitFor()
  await panel.getByText('Document defaults updated').waitFor()
  await screenshot(page, 'template-preview')
  await audit(page)
  const copy = await downloadCopy(page)
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(target).sort())
  for (const [name, bytes] of Object.entries(target)) {
    if (![main, styles, effects].includes(name)) assert.deepEqual(copy[name], bytes)
  }
  for (const path of [styles, effects]) {
    const result = xml(copy, path)
    assert.match(result, /<w:docDefaults>.*w:val="23"/)
    assert.match(result, /w:styleId="Normal".*?w:eastAsia="宋体"/s)
    assert.match(
      result,
      /w:styleId="Heading1".*?<w:basedOn w:val="Normal".*?w:val="center".*?w:val="005577".*?w:val="42"/s,
    )
    assert.match(result, /w:styleId="Hyperlink".*?w:val="112233"/)
    assert.doesNotMatch(result, /private|source-only|vanish|999|111|w:styleId="1"/)
  }
  const body = xml(copy, main)
  assert.match(body, /标题.*Text.*<w:b\/>.*bold.*link.*Entry/s)
  assert.match(body, /r:id="keep"/)
  assert.match(body, /<w:pgSz[^>]*\/><w:pgMar[^>]*\/><w:cols w:num="2"/)
  assert.equal(body.match(/w:w="11906"/g).length, 2)
  assert.equal(body.match(/w:left="960"/g).length, 2)
  assert.doesNotMatch(body, /Template-only|source-only/)
  await panel.getByText('Formatting options').click()
  await panel.getByRole('checkbox', { name: /Use page size/ }).uncheck()
  assert.deepEqual((await downloadCopy(page))[main], target[main])
  assert.deepEqual(await page.evaluate(() => [globalThis.wordTest.reads, globalThis.wordTest.writes]), [0, []])
})

test('Sample formatting and clearing conflicting manual overrides are independent and opt-in', async t => {
  const page = await openPane(t, 280, 600)
  const panel = await openTemplate(page)
  const source = parts('Example\n\nSecond')
  source[main] = Buffer.from(
    xml(source, main)
      .replace('</w:pPr>', '<w:jc w:val="right"/></w:pPr>')
      .replace('<w:rPr>', '<w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="38"/>'),
  )
  const target = parts('Keep this')
  target[main] = strToU8(
    xml(target, main)
      .replace('</w:pPr>', '<w:jc w:val="center"/></w:pPr>')
      .replace(
        '<w:rPr>',
        '<w:rPr><w:rFonts w:ascii="Courier" w:hint="eastAsia" w:eastAsia="宋体"/><w:b/><w:sz w:val="18"/>',
      ),
  )
  await label(page, 'Template DOCX').setInputFiles(file(source))
  await label(page, 'Document to format').setInputFiles(file(target, '报告.docx'))
  await panel.getByText(/No formatting changes found/).waitFor()
  assert.ok(await button(page, 'Download formatted copy').isDisabled())
  await panel.getByText('Formatting options').click()
  await panel.getByRole('checkbox', { name: /first paragraph/ }).check()
  const keep = await downloadCopy(page)
  assert.deepEqual(keep[main], target[main])
  assert.match(xml(keep, styles), /w:val="right".*?w:ascii="Arial".*?w:val="38"/s)
  await panel.getByRole('checkbox', { name: /Override manual/ }).check()
  await panel.getByText('Paragraphs with manual formatting removed · 1').waitFor()
  const updated = xml(await downloadCopy(page), main)
  assert.match(updated, /w:hint="eastAsia".*?w:eastAsia="宋体".*?<w:b\/>.*?Keep this/)
  assert.doesNotMatch(updated, /Courier|w:sz |w:jc |Example/)
  await screenshot(page, 'template-narrow')
})

test('The Chinese workflow lets a matching style inherit the template defaults and parent formatting', async t => {
  const page = await openPane(t)
  await button(page, 'Preferences').click()
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  await button(page, '添加参考来源和工具').click()
  await button(page, '套用 DOCX 模板').click()
  const source = parts('正文')
  source[styles] = strToU8(`<w:styles xmlns:w="${w}">
    <w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="25"/></w:rPr></w:rPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:styleId="a" w:default="1"><w:name w:val="Normal"/>
      <w:rPr><w:color w:val="345678"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/></w:style>
  </w:styles>`)
  await label(page, '模板 DOCX').setInputFiles(file(source))
  await label(page, '待排版文档').setInputFiles(file(parts('# 我的标题\n\n保留文字'), '报告.docx'))
  await page.getByText('已更新文档默认格式').waitFor()
  await screenshot(page, 'template-zh')
  const copy = await downloadCopy(page, '下载排版后的副本')
  const result = xml(copy, styles)
  assert.match(result, /<w:docDefaults>.*w:val="25"/)
  const [normal, heading] = result.split('</w:style>')
  assert.doesNotMatch(normal.split('<w:style ')[1], /<w:sz /)
  assert.match(normal, /w:val="345678"/)
  assert.match(heading, /w:basedOn w:val="Normal"/)
  assert.doesNotMatch(heading, /<w:sz |<w:color /)
})

test('Invalid DOCX templates clear a previous download and closing the tray releases the files', async t => {
  const page = await openPane(t)
  const panel = await openTemplate(page)
  const target = parts('Body')
  const source = parts('Example')
  source[styles] = Buffer.from(xml(source, styles).replace('Times New Roman', 'Arial'))
  await label(page, 'Document to format').setInputFiles(file(target, '报告.docx'))
  const picker = label(page, 'Template DOCX')
  await picker.setInputFiles(file(source))
  await panel.getByText('Styles updated · 1').waitFor()
  const bad = [
    file(source, 'template.docm'),
    file({ ...source, [main]: Buffer.from('<!DOCTYPE w:document>' + xml(source, main)) }),
    file({ ...source, [styles]: Buffer.from('<fake/>') }),
    file({
      ...source,
      '[Content_Types].xml': Buffer.from(
        xml(source, '[Content_Types].xml').replace('document.main', 'macroEnabled.main'),
      ),
    }),
    { ...file(source), buffer: Buffer.alloc(8_388_609) },
    { ...file(source), buffer: Buffer.from('invalid') },
  ]
  for (const invalid of bad) {
    await picker.setInputFiles(invalid)
    await panel.getByRole('alert').waitFor()
    assert.ok(await button(page, 'Download formatted copy').isDisabled())
  }
  await picker.setInputFiles(file(source))
  await button(page, 'Close').click()
  await openTemplate(page)
  assert.equal(await picker.inputValue(), '')
  assert.equal(await label(page, 'Document to format').inputValue(), '')
  assert.ok(await button(page, 'Download formatted copy').isDisabled())
})
