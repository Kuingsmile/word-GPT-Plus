import assert from 'node:assert/strict'
import { test } from 'node:test'

import { unzipSync } from 'fflate'

import { audit, button, connect, label, mockChat, openWord, screenshot, send } from './support.mjs'

async function editable(t, content = 'Tuesday') {
  const page = await openWord(t)
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.writable = true
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: {
        writeText: async text => {
          host.copied = text
        },
      },
    })
  })
  await connect(page)
  await mockChat(page, [content])
  await send(page, 'Write the new wording')
  return page
}

test('Copy and direct insertion use the completed answer and the current Word selection', async t => {
  const page = await editable(t)
  await page.evaluate(() => {
    globalThis.wordTest.selection = [8, 14]
    globalThis.wordTest.notify()
  })
  await button(page, 'Copy response').click()
  assert.equal(await page.evaluate(() => globalThis.wordTest.copied), 'Tuesday')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
  await button(page, 'Insert (replace selection)').click()
  const receipt = page.getByTestId('edit-receipt')
  await receipt.waitFor()
  assert.equal(await receipt.getAttribute('data-outcome'), 'completed')
  assert.match(await receipt.innerText(), /Updated 1 place\s*· Press Ctrl\+Z in Word to undo/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Tuesday.')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
  assert.equal(await page.getByTestId('draft-insertion').count(), 0)
  assert.equal(await page.getByTestId('proposal-preview').count(), 0)
  await page.getByTestId('saved-edit-receipts').waitFor()
  await screenshot(page, 'inserted-reply')
  await audit(page)
  await button(page, 'New chat').click()
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().click()
  await page.getByTestId('saved-edit-receipts').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
})

test('Thinking is folded, excluded from reply actions and absent from saved history. Standalone blocks insert without filler', async t => {
  const page = await openWord(t)
  await page.setViewportSize({ width: 320, height: 730 })
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.writable = true
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: {
        writeText: async value => {
          host.copied = value
        },
      },
    })
  })
  await connect(page)
  const answer = [
    'Here it is.',
    '```ts\nconst sum = 2 + 3\n```',
    '| Team | Qty |\n| --- | --- |\n| A | 17 |',
    'End of answer.',
  ].join('\n\n')
  await page.route('http://localhost:11434/v1/chat/completions', route =>
    route.fulfill({
      contentType: 'text/event-stream',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body:
        [
          { reasoning_content: 'Planning details. ' },
          { content: '<thi' },
          { content: 'nk>Private note.</thi' },
          { content: 'nk>' + answer },
          {},
        ]
          .map(
            (delta, i) =>
              'data: ' +
              JSON.stringify({ choices: [{ index: 0, delta, finish_reason: i === 4 ? 'stop' : null }] }) +
              '\n\n',
          )
          .join('') + 'data: [DONE]\n\n',
    }),
  )
  await send(page, 'Prepare a code example and a table')
  const thinking = page.getByTestId('thinking')
  assert.equal(await thinking.evaluate(el => el.open), false)
  assert.doesNotMatch(await page.locator('.chat-view').innerText(), /Planning details|Private note/)
  await thinking.locator('summary').press('Enter')
  assert.equal(await thinking.locator('p').innerText(), 'Planning details. Private note.')
  await button(page, 'Copy response').click()
  assert.equal(await page.evaluate(() => globalThis.wordTest.copied), answer)
  await button(page, 'Insert code into Word').click()
  await page.locator('[data-testid="edit-receipt"][data-outcome="completed"]').waitFor()
  const code = await page.evaluate(() => globalThis.wordTest.insertedXml)
  assert.match(code, /const sum = 2 \+ 3/)
  assert.doesNotMatch(code, /Here it is|End of answer|<w:tbl>|Planning details|Private note|```/)
  await button(page, 'Insert table into Word').click()
  await page.waitForFunction(() => globalThis.wordTest.writes.length === 2)
  const table = await page.evaluate(() => globalThis.wordTest.insertedXml)
  assert.match(table, /<w:tbl>/)
  assert.match(table, /Team/)
  assert.doesNotMatch(table, /Here it is|End of answer|const sum|Planning details|Private note/)
  await button(page, 'Insert (replace selection)').click()
  await page.waitForFunction(() => globalThis.wordTest.writes.length === 3)
  const whole = await page.evaluate(() => globalThis.wordTest.insertedXml)
  assert.match(whole, /Here it is[\s\S]*const sum[\s\S]*<w:tbl>[\s\S]*End of answer/)
  assert.doesNotMatch(whole, /Planning details|Private note/)
  await screenshot(page, 'blocks-320')
  await audit(page)
  await button(page, 'New chat').click()
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().click()
  await button(page, 'Insert code into Word').waitFor()
  assert.equal(await thinking.count(), 0)
  assert.doesNotMatch(await page.locator('.chat-view').textContent(), /Planning details|Private note/)
})

test('Each placement in the insertion menu writes immediately in a narrow pane', async t => {
  const page = await editable(t, 'New')
  await page.setViewportSize({ width: 280, height: 480 })
  const cases = [
    ['Append to selection', 'Ship on Monday.New', 'inline-Start'],
    ['New line', 'Ship on Monday.\rNew', 'paragraph-After'],
    ['Document start', 'New\rShip on Monday.', 'paragraph-Start'],
    ['Document end', 'Ship on Monday.\rNew', 'paragraph-End'],
    ['Before paragraph', 'New\rShip on Monday.', 'paragraph-Before'],
    ['After paragraph', 'Ship on Monday.\rNew', 'paragraph-After'],
    ['Replace selection', 'New', 'inline-Replace'],
  ]
  for (const [i, [action, expected, operation]] of cases.entries()) {
    await page.evaluate(() => {
      globalThis.wordTest.text = 'Ship on Monday.'
    })
    await button(page, 'Insertion options').click()
    if (i === 0) {
      assert.ok(await label(page, 'Format as Markdown').isChecked())
      await label(page, 'Format as Markdown').uncheck()
      await screenshot(page, 'insertion-options-280')
    }
    await button(page, action).click()
    await page.waitForFunction(count => globalThis.wordTest.writes.length === count, i + 1)
    assert.equal(await page.evaluate(() => globalThis.wordTest.text), expected)
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.at(-1).operation), operation)
    assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  }
  await audit(page)
})

test('An insertion preference applies immediately, even after changing the selection to a collapsed cursor', async t => {
  const page = await editable(t, 'today')
  await page.evaluate(() => {
    globalThis.wordTest.selection = [8, 8]
  })
  await button(page, 'Insert (replace selection)').click()
  await page.getByTestId('edit-receipt').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on todayMonday.')
  await button(page, 'Preferences').click()
  await label(page, 'Insertion preference').selectOption('end')
  await button(page, 'Save preferences').click()
  await page.getByText('Preferences saved.').waitFor()
  await button(page, 'Back to conversation').click()
  await button(page, 'Insert at end').click()
  await page.waitForFunction(() => globalThis.wordTest.writes.length === 2)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on todayMonday.\rtoday')
})

test('Markdown inserts headings, lists, tables and Unicode with no post-write XML readback', async t => {
  const page = await editable(t, '# Ship 🌍\n\n- One\n- Two\n\n|A|B|\n|---|---|\n|Hi|2|')
  await button(page, 'Insertion options').click()
  assert.ok(await label(page, 'Format as Markdown').isChecked())
  await button(page, 'Replace selection').click()
  await page.getByTestId('edit-receipt').waitFor()
  const xml = await page.evaluate(() => globalThis.wordTest.insertedXml)
  assert.match(xml, /Heading1/)
  assert.match(xml, /🌍/)
  assert.match(xml, /<w:tbl>/)
  assert.match(xml, /<w:numPr>/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.xmlReads), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
})

test('An unsupported Markdown construct can still be inserted as plain text', async t => {
  const text = '![remote](https://invalid.test/never-requested.png)'
  const page = await editable(t, text)
  await button(page, 'Insertion options').click()
  assert.ok(await label(page, 'Format as Markdown').isChecked())
  await button(page, 'Replace selection').click()
  await page.locator('[data-testid=edit-receipt][data-outcome=failed]').waitFor()
  assert.equal(await page.locator('.undo-hint').count(), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  await button(page, 'Insertion options').click()
  await label(page, 'Format as Markdown').uncheck()
  await button(page, 'Replace selection').click()
  await page.locator('[data-testid=edit-receipt][data-outcome=completed]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), text)
})

test('Long user messages and responses with hundreds of paragraphs remain intact', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  await connect(page)
  const content = Array.from({ length: 700 }, (_, i) => 'Paragraph ' + i + ' ' + '字'.repeat(50)).join('\n')
  const requests = await mockChat(page, [content])
  const text = 'p'.repeat(50000) + '🔚'
  await send(page, text)
  assert.ok(requests[0].messages.at(-1).content.includes(text))
  await button(page, 'Insertion options').click()
  await label(page, 'Format as Markdown').uncheck()
  await button(page, 'Replace selection').click()
  await page.getByTestId('edit-receipt').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), content)
})

test('A reply downloads as DOCX with styles, lists, tables and links even on a read-only host', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  await page.evaluate(() => {
    globalThis.Office.context.document.mode = 'readOnly'
  })
  await connect(page)
  const content = [
    '# Editorial review plan',
    'Send the revised brief to the editorial team by **Thursday**. Confirm the release date once both reviewers have signed off.',
    '## What to check',
    '- Confirm the figures against the source workbook.\n- Check that the chart labels match the text.',
    '## Review schedule',
    '| Task | Owner | Hours |\n|---|---|---|\n| Copy edit | Alex | 3 |\n| Figures & charts | Lin | 2 |',
    'Use the [review guide](https://example.com/review?a=1&b=2) for the final check.',
  ].join('\n\n')
  const requests = await mockChat(page, [content])
  await send(page, 'Plan a review.')
  const pending = page.waitForEvent('download')
  await button(page, 'Download DOCX').click()
  const download = await pending
  assert.equal(download.suggestedFilename(), 'response.docx')
  const chunks = []
  for await (const bytes of await download.createReadStream()) chunks.push(bytes)
  const zipped = Buffer.concat(chunks)
  const files = unzipSync(zipped)
  const read = path => Buffer.from(files[path]).toString()
  assert.match(read('word/document.xml'), /Figures &amp; charts/)
  assert.doesNotMatch(read('word/document.xml'), /Original response|Plan a review/)
  assert.match(read('word/document.xml'), /<w:tblHeader\/>/)
  assert.match(read('word/styles.xml'), /Heading1/)
  assert.match(read('word/numbering.xml'), /bullet/)
  assert.match(read('word/_rels/document.xml.rels'), /review\?a=1&amp;b=2/)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])

  await button(page, 'Add references and tools').click()
  await button(page, 'References').click()
  await page.getByTestId('source-panel').locator('input[type="file"]').setInputFiles({
    name: 'response.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: zipped,
  })
  const preview = page.getByTestId('reference-preview')
  await preview.locator('summary').click()
  assert.match(
    await preview.locator('pre').textContent(),
    /Editorial review plan[\s\S]*Figures & charts[\s\S]*review guide/,
  )
  assert.equal(requests.length, 1)
})

test('Chinese users can select either workflow, use tracking controls and insert an answer directly', async t => {
  const page = await editable(t, '周二')
  await button(page, 'Preferences').click()
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  const workflows = label(page, '工作流程')
  assert.deepEqual(await workflows.getByRole('button').allInnerTexts(), ['提问', '智能体'])
  assert.equal(await label(page, '附带当前文档').isChecked(), true)
  await button(page, '智能体').click()
  assert.equal(await label(page, '编辑时开启修订').isChecked(), false)
  await page.getByText('智能体可编辑 Word', { exact: true }).waitFor()
  await button(page, '提问').click()
  await button(page, '插入选项').click()
  await button(page, '文档末尾').click()
  await page.getByTestId('edit-receipt').waitFor()
  assert.match(await page.getByTestId('edit-receipt').innerText(), /已更新 1 处\s*· 在 Word 中按 Ctrl\+Z 撤销/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.\r周二')
  await screenshot(page, 'zh-insertion')
  await audit(page)
})
