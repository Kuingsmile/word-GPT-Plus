import assert from 'node:assert/strict'
import { test } from 'node:test'

import { zipSync } from 'fflate'

import { audit, button, connect, label, mockChat, openPane, screenshot } from './support.mjs'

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
  await button(page, 'Reference sources').click()
  await button(page, 'Open local file').waitFor()
  return page.getByTestId('source-panel').locator('input[type="file"]')
}

test('DOCX references stay local until reviewed, selected and allowed, with no filename or hidden runs in the request', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['“Wednesday” [S1]'])
  const picker = await openReferences(page)
  await label(page, 'Pasted excerpt').fill('separate draft')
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
  const excerpt = label(page, 'File excerpt')
  assert.equal(await excerpt.inputValue(), 'Project schedule\nShip by Wednesday\nTrim before sending')
  assert.equal(await label(page, 'Source title').inputValue(), 'Reference 1')
  await screenshot(page, 'file-preview')
  await audit(page)
  await excerpt.fill('Ship by Wednesday')
  await label(page, 'Source title').fill('Deadline')
  await button(page, 'Add excerpt').click()
  await label(page, 'Include this excerpt · Deadline').waitFor()
  assert.equal(await label(page, 'Pasted excerpt').inputValue(), 'separate draft')
  await label(page, 'Include this excerpt · Deadline').check()
  await label(page, 'Message').fill('When do we ship?')
  assert.ok(await button(page, 'Send message').isDisabled())
  assert.equal(requests.length, 0)
  await page.getByRole('checkbox', { name: /Allow selected excerpts/ }).check()
  await screenshot(page, 'references')
  await audit(page)
  await button(page, 'Close').click()
  await button(page, 'Send message').click()
  await page.locator('.inline-source').waitFor()
  assert.equal(requests.length, 1)
  const payload = JSON.stringify(requests[0])
  assert.match(payload, /Deadline.*Ship by Wednesday/)
  assert.doesNotMatch(payload, /private-|Project schedule|Trim before|separate draft|fingerprint|retrievedAt/)
  await button(page, '[S1]').click()
  await page.locator('.source-item').filter({ hasText: 'Ship by Wednesday' }).waitFor()
  await button(page, 'References · 1 selected').click()
  await button(page, 'Remove excerpt · Deadline').click()
  assert.equal(await page.getByTestId('reference-preview').count(), 0)
})

test('Text import preserves Unicode parts and a failed file read leaves the local draft alone', async t => {
  const page = await openPane(t, 280, 520)
  const picker = await openReferences(page)
  const content = 'a'.repeat(8191) + '🌱中文\r\nSecond section'
  await picker.setInputFiles({ name: 'plan.md', mimeType: 'text/markdown', buffer: Buffer.from(content) })
  assert.equal(await label(page, 'File excerpt').inputValue(), 'a'.repeat(8191))
  await label(page, 'File section').selectOption('1')
  assert.equal(await label(page, 'File excerpt').inputValue(), '🌱中文\nSecond section')
  await label(page, 'File excerpt').fill('Private revision')
  await label(page, 'File section').selectOption('0')
  await label(page, 'File section').selectOption('1')
  const invalid = [
    { name: 'unreadable.txt', mimeType: 'text/plain', buffer: Buffer.from([255, 253, 0, 10]) },
    docx('<!DOCTYPE test><fake/>'),
    docx('x'.repeat(2_097_153)),
  ]
  for (const file of invalid) {
    await picker.setInputFiles(file)
    await page.getByTestId('source-panel').getByRole('alert').waitFor()
    assert.equal(await label(page, 'File excerpt').inputValue(), 'Private revision')
  }
  await picker.setInputFiles({ name: 'large.txt', mimeType: 'text/plain', buffer: Buffer.alloc(1_048_577) })
  await page.getByText(/Use a DOCX up to/).waitFor()
  assert.equal(await label(page, 'File excerpt').inputValue(), 'Private revision')
  assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth), 280)
  await button(page, 'Close file').click()
  assert.equal(await label(page, 'Pasted excerpt').inputValue(), '')
  await label(page, 'Pasted excerpt').fill('b'.repeat(8193))
  await page.getByText('Shorten this excerpt before adding it.').waitFor()
  assert.ok(await button(page, 'Add excerpt').isDisabled())
})
