import assert from 'node:assert/strict'
import { test } from 'node:test'

import { zipSync } from 'fflate'

import { audit, button, connect, label, mockChat, openPane, openWord, screenshot, send } from './support.mjs'

const docx = (content, filename = 'private-filename.docx') => ({
  name: filename,
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: Buffer.from(
    zipSync({
      'word/document.xml': Buffer.from(content),
      'word/comments.xml': Buffer.from('private-comment'),
      'word/header1.xml': Buffer.from('private-header'),
      'word/_rels/document.xml.rels': Buffer.from('https://example.invalid/private-link'),
    }),
  ),
})

async function openReferences(page) {
  await button(page, 'Add references and tools').click()
  await button(page, 'References').click()
  await button(page, 'Add files').waitFor()
  return page.getByTestId('source-panel').locator('input[type="file"]')
}

test('Adding DOCX immediately selects visible document text and keeps the unsaved paste intact', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['“Wednesday” [S1]'])
  const picker = await openReferences(page)
  await label(page, 'Paste text').fill('separate paste')
  await picker.setInputFiles(
    docx(`<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Project </w:t></w:r><w:hyperlink><w:r><w:t>schedule</w:t></w:r></w:hyperlink></w:p>
        <w:p><w:r><w:t>Ship by </w:t><w:t>Wednesday</w:t></w:r>
          <w:del><w:r><w:delText>private-deletion</w:delText></w:r></w:del>
          <w:r><w:rPr><w:vanish/></w:rPr><w:t>private-hidden</w:t></w:r>
          <w:r><w:instrText>private-field</w:instrText></w:r>
          <w:r><w:drawing><w:t>private-object</w:t></w:drawing></w:r>
        </w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Trim before sending</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      </w:body>
    </w:document>`),
  )

  const selected = label(page, 'Include reference · private-filename.docx')
  await selected.waitFor()
  assert.ok(await selected.isChecked())
  assert.equal(await label(page, 'Paste text').inputValue(), 'separate paste')
  assert.equal(requests.length, 0)
  const details = page.getByTestId('reference-preview')
  assert.equal(await details.locator('pre').count(), 0)
  await details.locator('summary').click()
  assert.match(await details.locator('pre').innerText(), /Wednesday/)
  await details.locator('summary').click()
  await details.locator('pre').waitFor({ state: 'detached' })
  await screenshot(page, 'references')
  await audit(page)
  await button(page, 'Close').click()
  await send(page, 'When?')
  const content = requests[0].messages.at(-1).content
  assert.match(content, /Project schedule\nShip by Wednesday\nTrim before sending/)
  assert.doesNotMatch(content, /private-(deletion|hidden|field|object|comment|header|link)|separate paste/)
  assert.equal(await page.locator('.source-item p').count(), 0)
  await page.locator('.inline-source').click()
  await page.locator('.source-item p').first().waitFor()
  assert.match(await page.locator('.source-item').innerText(), /Wednesday/)
})

test('More than four files including one over a MiB are sent whole with Agent and Ask', async t => {
  const page = await openPane(t)
  await connect(page, 'files')
  const requests = await mockChat(page, ['Understood', 'Ready'])
  const picker = await openReferences(page)
  const text = '🌏'.repeat(280000) + 'END OF LARGE FILE'
  await picker.setInputFiles(
    Array.from({ length: 6 }, (_, i) => ({
      name: 'notes-' + i + '.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(i ? 'unique reference ' + i : text),
    })),
  )
  await label(page, 'Include reference · notes-5.txt').waitFor()
  assert.equal(await page.getByTestId('source-panel').locator('input:checked').count(), 6)
  await page.setViewportSize({ width: 280, height: 620 })
  await label(page, 'Paste text').fill('One more reference')
  assert.ok(
    await button(page, 'Add reference').evaluate(button => {
      const panel = button.closest('.dock-panels').getBoundingClientRect()
      const rect = button.getBoundingClientRect()
      return rect.top >= panel.top && rect.bottom <= panel.bottom && rect.right <= panel.right
    }),
  )
  await screenshot(page, 'references-280')
  await button(page, 'Close').click()
  await label(page, 'Workflow').selectOption('agent')
  await send(page, 'Use all six')
  const message = requests[0].messages.at(-1).content
  assert.ok(message.includes(text))
  assert.match(message, /\[S6\] notes-5.txt\nunique reference 5/)
  await button(page, 'References · 6 selected').click()
  await label(page, 'Include reference · notes-0.txt').uncheck()
  await button(page, 'Remove reference · notes-5.txt').click()
  await button(page, 'Close').click()
  await label(page, 'Workflow').selectOption('ask')
  await send(page, 'Use the other four')
  assert.doesNotMatch(JSON.stringify(requests[1]), /END OF LARGE FILE|unique reference 5/)
  assert.match(requests[1].messages.at(-1).content, /unique reference 4/)
  await button(page, 'References · 4 selected').click()
  await button(page, 'Clear references').click()
  assert.equal(await page.getByTestId('reference-preview').count(), 0)
  assert.equal(await label(page, 'Paste text').inputValue(), 'One more reference')
})

test('The DOCX reader handles more than 100,000 XML nodes and a bad file leaves other sources usable', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['All there'])
  const picker = await openReferences(page)
  const xml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>' +
    '<w:r><w:t>abcd</w:t></w:r>'.repeat(81000) +
    '<w:r><w:t>Fin</w:t></w:r></w:p></w:body></w:document>'
  await picker.setInputFiles([
    docx(xml, 'long.docx'),
    { name: 'bad.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('invalid archive') },
  ])
  await page.getByTestId('source-panel').getByRole('alert').waitFor()
  assert.ok(await label(page, 'Include reference · long.docx').isChecked())
  await button(page, 'Close').click()
  await send(page, 'Read')
  assert.ok(requests[0].messages.at(-1).content.endsWith('abcd'.repeat(81000) + 'Fin'))
})

test('Pasted references and live Word ranges have distinct labels across a multi-step Agent request', async t => {
  const page = await openWord(t)
  await connect(page)
  await openReferences(page)
  await label(page, 'Title (optional)').fill('Delivery date')
  await label(page, 'Paste text').fill('Delivery by Tuesday')
  await button(page, 'Add reference').click()
  await button(page, 'Close').click()
  await label(page, 'Workflow').selectOption('agent')
  const requests = await mockChat(page, [
    { tools: [{ name: 'read_document', args: {}, id: 'call' }] },
    { tools: [{ name: 'navigate_source', args: { label: 'S2', position: 'start' }, id: 'call' }] },
    'The reference [S1] gives Tuesday.',
  ])
  await send(page, 'Compare the dates and select the start of the paragraph.')
  assert.match(requests[0].messages.at(-1).content, /\[S1\] Delivery date\nDelivery by Tuesday/)
  const read = JSON.parse(requests[1].messages.at(-1).content).result
  assert.equal(read.blocks[0].label, 'S2')
  const result = JSON.parse(requests[2].messages.at(-1).content).result
  assert.equal(result.position, 'start')
  await page.locator('.inline-source').click()
  await page.locator('.source-item p').first().waitFor()
  assert.match(await page.locator('.source-item').innerText(), /Delivery by Tuesday/)
  const records = page.locator('.tool-record')
  await records.first().locator('summary').click()
  assert.match(await records.first().innerText(), /1 block/)
  await records.last().locator('summary').click()
  assert.match(await records.last().innerText(), /S2/)
})

test('Cancelling a delayed file read leaves earlier references selected and ignores late data', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['Done'])
  const picker = await openReferences(page)
  await label(page, 'Paste text').fill('Keep this note')
  await button(page, 'Add reference').click()
  await page.evaluate(() => {
    const read = globalThis.File.prototype.arrayBuffer
    globalThis.File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.txt')
        await new Promise(resolve => {
          globalThis.finishFile = resolve
        })
      return read.call(this)
    }
  })
  await picker.setInputFiles({ name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from('Late text') })
  await button(page, 'Cancel file read').click()
  await page.evaluate(() => globalThis.finishFile())
  await picker.setInputFiles({ name: 'next.txt', mimeType: 'text/plain', buffer: Buffer.from('Next text') })
  await label(page, 'Include reference · next.txt').waitFor()
  await button(page, 'Close').click()
  await send(page, 'What is attached?')
  const content = requests[0].messages.at(-1).content
  assert.match(content, /Keep this note/)
  assert.match(content, /Next text/)
  assert.doesNotMatch(content, /slow\.txt|Late text/)
})
