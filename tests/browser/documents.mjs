import assert from 'node:assert/strict'
import { test } from 'node:test'

import { checkStartupAssets } from '../../scripts/bundle-budget.mjs'
import { taskpaneOutput } from '../../scripts/scratch.mjs'
import { assertWord, audit, button, connect, label, mockChat, openWord, screenshot } from './support.mjs'

test('A fresh Word pane stays within its startup budget including post-mount downloads', async t => {
  const page = await openWord(t)
  await page.waitForLoadState('networkidle')
  const assets = await page.evaluate(() =>
    globalThis.performance
      .getEntriesByType('resource')
      .map(entry => new URL(entry.name))
      .filter(url => url.origin === globalThis.location.origin && /\.(?:js|css)$/.test(url.pathname))
      .map(url => url.pathname),
  )
  assert.ok(assets.some(file => file.endsWith('.js')) && assets.some(file => file.endsWith('.css')))
  checkStartupAssets(taskpaneOutput(), assets)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})

test('Word selection preview is local, grounded answers navigate only to live sources', async t => {
  const page = await openWord(t)
  const requests = await mockChat(page, ['“Ship on Monday.” [S1]'])
  await screenshot(page, 'word-home')
  await connect(page)
  await button(page, 'Explain the selection').click()
  assert.equal(await button(page, 'Send message').isEnabled(), true)
  assert.equal(await page.getByRole('checkbox', { name: /Share Word/ }).count(), 0)
  await button(page, 'Preview').click()
  await page.getByRole('region', { name: 'Local preview', exact: true }).waitFor()
  assert.equal(await page.locator('.excerpt').innerText(), 'Ship on Monday.')
  assert.equal(requests.length, 0)
  await screenshot(page, 'word-preview')
  await audit(page)
  await button(page, 'Send message').click()
  await assertWord(page, '.inline-source')
  assert.equal(requests.length, 1)
  assert.match(JSON.stringify(requests[0]), /Ship on Monday/)
  await button(page, '[S1]').click()
  await screenshot(page, 'sources')
  await button(page, 'Go to S1 in Word').click()
  await page.waitForFunction(() => globalThis.wordTest.navigations === 1)
  await page.evaluate(() => {
    globalThis.wordTest.moved = true
    globalThis.wordTest.notify()
  })
  await button(page, 'Go to S1 in Word').waitFor({ state: 'detached' })
  assert.equal(requests.length, 1)
})

test('The local preview shows each inline picture in reading order without sharing the document', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.text = 'Left\uFFFCMiddle\uFFFCRight'
  })
  const requests = await mockChat(page, [])
  await connect(page)
  await button(page, 'Explain the selection').click()
  await button(page, 'Preview').click()
  await page.locator('.excerpt').waitFor()
  assert.match(await page.locator('.excerpt').innerText(), /Left\s*Picture 1\s*Middle\s*Picture 2\s*Right/)
  assert.equal(requests.length, 0)
  await audit(page)
})

test('Word page citations and list formatting appear in the local preview and stay tied to live pagination', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.pages = { 0: [4] }
    globalThis.wordTest.setListItem(1, '2.')
  })
  const requests = await mockChat(page, ['On page 4 [S1].'])
  await connect(page)
  await button(page, 'Explain the selection').click()
  await button(page, 'Preview').click()
  const preview = page.getByRole('region', { name: 'Local preview', exact: true })
  await preview.waitFor()
  assert.match(await preview.innerText(), /Page 4 · 2\. · Numbered list · Level 1 · Left 72 pt · First line -18 pt/)
  assert.equal(requests.length, 0)
  await button(page, 'Send message').click()
  await assertWord(page, '.inline-source')
  await button(page, '[S1]').click()
  await page.evaluate(() => {
    globalThis.wordTest.pages = { 0: [5] }
  })
  await button(page, 'Go to S1 in Word').click()
  await page.getByText('The source or its layout changed. Read the document again.').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.navigations), 0)
})

test('Standard document chat fits complete Chinese excerpts to the selected model', async t => {
  const page = await openWord(t)
  const paragraph = '第一批发货时间请参考附表。'.repeat(24)
  await page.evaluate(text => globalThis.wordTest.setOutline(12, ['Schedule', ...Array(11).fill(text)]), paragraph)
  const requests = await mockChat(page, ['发货日期见附表 [S2]'])
  await connect(page, 'small-chat', true, 8192)
  await label(page, 'Context scope').selectOption('document')
  await label(page, 'Message').fill('什么时候发货？')
  await button(page, 'Send message').click()
  await assertWord(page, '.inline-source')
  assert.equal(requests.length, 1)
  const body = JSON.stringify(requests[0])
  assert.ok(body.includes(paragraph))
  assert.match(body, /content_budget/)
  assert.ok(body.split(paragraph).length - 1 < 11)
})

test('Word text changed without a selection event cannot replace a preview during send', async t => {
  const page = await openWord(t)
  const requests = await mockChat(page, ['Should never send'])
  await connect(page)
  await button(page, 'Explain the selection').click()
  await button(page, 'Preview').click()
  await page.locator('.excerpt').waitFor()
  await page.evaluate(() => {
    globalThis.wordTest.text = 'Confidential new text'
  })
  await button(page, 'Send message').click()
  await page.getByTestId('chat-error').waitFor()
  assert.equal(await page.getByTestId('chat-error').getAttribute('data-code'), 'context_stale')
  await button(page, 'Edit prompt').click()
  assert.ok((await label(page, 'Message').inputValue()).length > 0)
  assert.ok(await button(page, 'Send message').isEnabled())
  assert.equal(requests.length, 0)
  assert.equal(await page.locator('.excerpt').count(), 0)
})

test('Restricted Word documents allow reading but suppress edit workflows', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  await button(page, 'Improve selection').click()
  assert.equal(await label(page, 'Workflow').inputValue(), 'ask')
  assert.ok(await label(page, 'Workflow').locator('option[value="propose"]').isDisabled())
  await button(page, 'Preview').click()
  await page.locator('.excerpt').waitFor()
  const instructions = await page.locator('.host-notice').innerText()
  assert.match(instructions, /protected/i)
  await screenshot(page, 'word-protected')
})

test('A moved selection at the end of generation invalidates the answer before publication', async t => {
  const page = await openWord(t)
  await connect(page)
  await page.route('http://localhost:11434/v1/chat/completions', async route => {
    await page.evaluate(() => {
      globalThis.wordTest.moved = true
    })
    const data = [
      { delta: { content: 'Monday [S1]' }, finish_reason: null },
      { delta: {}, finish_reason: 'stop' },
    ]
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'text/event-stream',
      body:
        data.map(part => 'data: ' + JSON.stringify({ choices: [{ index: 0, ...part }] }) + '\n\n').join('') +
        'data: [DONE]\n\n',
    })
  })
  await button(page, 'Explain the selection').click()
  await button(page, 'Send message').click()
  await page.getByTestId('chat-error').waitFor()
  assert.equal(await page.getByTestId('chat-error').getAttribute('data-code'), 'context_stale')
  assert.equal(await page.locator('.inline-source').count(), 0)
  assert.equal(await button(page, 'Use as draft').count(), 0)
  assert.equal(await button(page, 'Retry generation').count(), 0)
})

test('Workflow switches keep a local preview and a model without tools cannot run an agent', async t => {
  const page = await openWord(t)
  await connect(page)
  await button(page, 'Explain the selection').click()
  await button(page, 'Preview').click()
  await page.locator('.excerpt').waitFor()
  await label(page, 'Workflow').selectOption('agent')
  assert.equal(await page.locator('.excerpt').count(), 0)
  assert.ok(await button(page, 'Send message').isDisabled())
  await page.getByTestId('agent-limited').waitFor()
  await label(page, 'Workflow').selectOption('ask')
  await page.locator('.excerpt').waitFor()
  assert.ok(await button(page, 'Send message').isEnabled())
})

test('Word status traps keyboard focus and returns it to the launcher', async t => {
  const page = await openWord(t)
  const launcher = page.locator('.brand-home')
  await launcher.click()
  const panel = page.getByRole('dialog')
  await panel.waitFor()
  await screenshot(page, 'word-status')
  await audit(page)
  assert.ok(
    await panel.evaluate(dialog => dialog.matches(':modal') && dialog.contains(globalThis.document.activeElement)),
  )
  // Native dialogs allow tabbing into browser chrome. The page behind the dialog must stay inert.
  await page.keyboard.press('Tab')
  await launcher.evaluate(el => el.focus())
  assert.ok(await panel.evaluate(dialog => dialog.contains(globalThis.document.activeElement)))
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.ok(await launcher.evaluate(el => globalThis.document.activeElement === el))
})

test('A task chosen for a Word selection cannot share or read anything by itself', async t => {
  const page = await openWord(t)
  await connect(page)
  await button(page, 'Add references and tools').click()
  await button(page, 'Writing tasks').click()
  await label(page, 'Library task').selectOption('builtin_grammar')
  await button(page, 'Use task').click()
  assert.equal(await label(page, 'Workflow').inputValue(), 'propose')
  assert.equal(await label(page, 'Context scope').inputValue(), 'selection')
  assert.ok(await button(page, 'Send message').isEnabled())
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  await screenshot(page, 'word-task')
})

test('Document summaries preview a labeled sample, page in order and jump to headings without sending text', async t => {
  const page = await openWord(t)
  await page.evaluate(() => globalThis.wordTest.setOutline(220))
  await connect(page)
  const requests = await mockChat(page, ['An excerpt [S1]'])
  await button(page, 'Summarize document').click()
  assert.equal(await label(page, 'Excerpt range').inputValue(), 'overview')
  await button(page, 'Preview').click()
  await page.locator('.excerpt').first().waitFor()
  assert.equal(await page.locator('.excerpt').count(), 24)
  assert.equal(await page.locator('.excerpt').last().innerText(), 'Paragraph 192')
  await screenshot(page, 'word-overview')
  await audit(page)
  await button(page, 'Read in order').click()
  await page.locator('.excerpt').filter({ hasText: 'Paragraph 12' }).waitFor()
  await button(page, 'Next excerpts').click()
  await page.locator('.excerpt').filter({ hasText: 'Paragraph 48' }).waitFor()
  assert.equal(await page.locator('.excerpt').first().innerText(), 'Paragraph 25')
  await label(page, 'Jump to heading').selectOption('48')
  await page.locator('.excerpt').filter({ hasText: 'Section 2' }).waitFor()
  assert.equal(await page.locator('.excerpt').first().innerText(), 'Section 2')
  assert.equal(requests.length, 0)
  await button(page, 'Send message').click()
  await assertWord(page, '.inline-source')
  assert.equal(requests.length, 1)
  const content = JSON.stringify(requests[0].messages)
  assert.match(content, /Paragraph 60/)
  assert.doesNotMatch(content, /Paragraph 24|Paragraph 96|Paragraph 73/)
})

test('All paragraphs require local preview, include the last window and navigate by range', async t => {
  const page = await openWord(t)
  await page.evaluate(() => globalThis.wordTest.setOutline(110))
  await connect(page)
  const requests = await mockChat(page, ['The middle is covered [S7]'])
  await button(page, 'Summarize document').click()
  await button(page, 'Preview all paragraphs').click()
  await page.getByText('All 110 paragraphs · text only').waitFor()
  const preview = await page.locator('.excerpt').allTextContents()
  assert.match(preview.join('\n'), /Paragraph 61\nParagraph 62/)
  assert.match(preview.at(-1), /Paragraph 110$/)
  assert.ok(await button(page, 'Send message').isEnabled())
  assert.equal(requests.length, 0)
  await screenshot(page, 'word-all')
  await audit(page)
  await button(page, 'Send message').click()
  await assertWord(page, '.inline-source')
  assert.equal(requests.length, 1)
  const content = JSON.stringify(requests[0].messages)
  assert.match(content, /Section 1.*Paragraph 61.*Paragraph 110/)
  assert.ok(await button(page, 'Send message').isDisabled())
  await button(page, '[S7]').click()
  await button(page, 'Go to S7 in Word').click()
  await page.waitForFunction(() => globalThis.wordTest.navigations === 1)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.selectedParagraphs), [30, 34])
})

test('All paragraph sharing blocks excess text and silent changes inside a section', async t => {
  const page = await openWord(t)
  await page.evaluate(() => globalThis.wordTest.setOutline(513))
  await connect(page)
  const requests = await mockChat(page, ['No send'])
  await button(page, 'Summarize document').click()
  await button(page, 'Preview all paragraphs').click()
  await page.getByText(/The full text does not fit/).waitFor()
  assert.ok(await button(page, 'Send message').isDisabled())
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  await page.evaluate(() => globalThis.wordTest.setOutline(110))
  await label(page, 'Context scope').selectOption('section')
  await label(page, 'Excerpt range').selectOption('complete')
  assert.ok(await button(page, 'Send message').isDisabled())
  await button(page, 'Preview').click()
  await page.getByText('All 110 paragraphs · text only').waitFor()
  await page.evaluate(() => globalThis.wordTest.setOutline(110, { 60: 'Unapproved paragraph' }))
  await button(page, 'Send message').click()
  await page.getByTestId('chat-error').waitFor()
  assert.equal(await page.getByTestId('chat-error').getAttribute('data-code'), 'context_stale')
  assert.ok(await button(page, 'Send message').isDisabled())
  await label(page, 'Workflow').selectOption('agent')
  assert.equal(await label(page, 'Excerpt range').inputValue(), 'relevant')
  assert.equal(requests.length, 0)
})

test('Agent starts with standard tools, respects disabled tools, and leaves tool messages out of later chat', async t => {
  const page = await openWord(t)
  await connect(page, 'agent-test', true, 8192)
  const requests = await mockChat(page, [
    { tools: [{ id: 'call_1', name: 'read_document', args: {} }] },
    'The agreed day is Monday.',
    'Continued in chat.',
    'Third response.',
  ])
  await label(page, 'Workflow').selectOption('agent')
  await label(page, 'Message').fill('Find the agreed day.')
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  assert.ok(await button(page, 'Send message').isEnabled())
  await page.locator('.agent-configuration summary').click()
  const read = page.getByTestId('agent-tool-read_document')
  const navigate = page.getByTestId('agent-tool-navigate_source')
  assert.ok(await read.isChecked())
  assert.ok(await navigate.isChecked())
  await read.uncheck()
  assert.ok(await navigate.isDisabled())
  await read.check()
  assert.ok(await navigate.isEnabled())
  for (const toggle of await page.locator('.agent-tools input').all()) {
    if ((await toggle.getAttribute('data-testid')) !== 'agent-tool-read_document' && (await toggle.isChecked()))
      await toggle.uncheck()
  }
  assert.ok(await page.getByTestId('agent-tool-execute_approved').isDisabled())
  await page.locator('.agent-configuration summary').click()
  assert.equal(requests.length, 0)
  await screenshot(page, 'agent-tools')
  await button(page, 'Send message').click()
  await page.getByTestId('agent-status').filter({ hasText: 'Completed' }).waitFor()
  assert.equal(requests.length, 2)
  assert.deepEqual(
    requests[0].tools.map(tool => tool.function.name),
    ['read_document'],
  )
  assert.doesNotMatch(JSON.stringify(requests[0]), /Ship on Monday|propose_edits|edit_suggestions|execute_approved/)
  assert.equal(requests[1].messages.at(-1).role, 'tool')
  assert.match(requests[1].messages.at(-1).content, /Ship on Monday/)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
  await page.getByText('The agreed day is Monday.', { exact: true }).waitFor()
  await page.locator('.tool-record summary').click()
  assert.match(await page.locator('.tool-record').innerText(), /1 block · 15 characters/)
  assert.doesNotMatch(await page.locator('.tool-record').innerText(), /Ship on Monday/)
  await screenshot(page, 'agent-result')
  await audit(page)
  assert.equal(await page.getByTestId('agent-activity').count(), 0)
  await button(page, 'Show details').click()
  await page.getByTestId('agent-activity').filter({ hasText: 'Read the chosen scope' }).waitFor()
  await label(page, 'Workflow').selectOption('ask')
  await label(page, 'Context scope').selectOption('none')
  for (const text of ['Continued in chat.', 'Third response.']) {
    await label(page, 'Message').fill('Continue.')
    await button(page, 'Send message').click()
    await page.getByText(text, { exact: true }).waitFor()
  }
  assert.equal(requests.length, 4)
  assert.doesNotMatch(JSON.stringify(requests.slice(2)), /tool_calls|tool_call_id|Ship on Monday|call_1/)
})
