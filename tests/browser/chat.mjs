import assert from 'node:assert/strict'
import { test } from 'node:test'

import { audit, button, connect, label, mockChat, openPane, openWord, screenshot, send } from './support.mjs'

test('An unavailable Word selection preserves the original replies and the pending edit until a successful resend', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await mockChat(page, ['Original answer', 'Later answer', 'Revised answer'])
  await send(page, 'Original question')
  await send(page, 'Later question')
  const edit = button(page, 'Edit & resend').first()
  const editor = label(page, 'Edit message')
  await edit.click()
  await editor.fill('Pending correction')
  await page.evaluate(() => {
    globalThis.wordTest.failRead = 'AccessDenied'
  })
  await button(page, 'Resend').click()
  await page.getByTestId('chat-error').waitFor()
  assert.equal(requests.length, 2)
  assert.deepEqual(await page.locator('.turn .markdown').allInnerTexts(), ['Original answer', 'Later answer'])
  await label(page, 'Include current document').uncheck()
  await edit.click()
  assert.equal(await editor.inputValue(), 'Pending correction')
  await editor.press('Meta+Enter')
  await page.getByText('Revised answer', { exact: true }).waitFor()
  assert.equal(requests.length, 3)
  assert.equal(requests.at(-1).messages.at(-1).content, 'Pending correction')
  assert.equal(await page.locator('.turn').count(), 2)
})

test('Edit & resend and Regenerate replace the current chat tail, preserve drafts and use current Word context', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await mockChat(page, [
    'First answer',
    'Later answer',
    'Edited answer',
    'Fresh reply',
    'Final reply',
    'Earlier reply',
  ])
  await send(page, 'First question')
  await send(page, 'Later question')
  await label(page, 'Message').fill('Unsent follow-up')
  const edit = button(page, 'Edit & resend').first()
  const editor = label(page, 'Edit message')
  await edit.press('Enter')
  assert.equal(await editor.inputValue(), 'First question')
  assert.ok(await editor.evaluate(el => el === globalThis.document.activeElement))
  await editor.fill('  ')
  assert.ok(await button(page, 'Resend').isDisabled())
  await editor.press('Escape')
  assert.ok(await edit.evaluate(el => el === globalThis.document.activeElement))
  assert.equal(requests.length, 2)
  await edit.click()
  await editor.fill('Rewritten question')
  await page.setViewportSize({ width: 320, height: 660 })
  await screenshot(page, 'edit-message')
  assert.ok(
    await editor.evaluate(el => {
      const pane = el.closest('.chat-scroll').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      return rect.top >= pane.top && rect.bottom <= pane.bottom
    }),
    'Resizing the pane should leave the active editor in view',
  )
  await audit(page)
  await editor.press('Control+Enter')
  await page.getByText('Edited answer', { exact: true }).waitFor()
  assert.equal(await page.locator('.turn').count(), 2)
  assert.equal(await label(page, 'Message').inputValue(), 'Unsent follow-up')
  assert.doesNotMatch(JSON.stringify(requests[2]), /First question|First answer|Later question|Later answer|Unsent/)
  await page.evaluate(() => {
    globalThis.wordTest.text = 'Revised document'
    globalThis.wordTest.selection = [0, 0]
  })
  await button(page, 'Regenerate').click()
  await page.getByText('Fresh reply', { exact: true }).waitFor()
  assert.deepEqual(
    requests[3].messages.map(m => m.role),
    ['system', 'user'],
  )
  assert.match(requests[3].messages[0].content, /<document>\nRevised document\n<\/document>/)
  assert.equal(requests[3].messages[1].content, 'Rewritten question')
  assert.equal(await label(page, 'Message').inputValue(), 'Unsent follow-up')
  await send(page, 'One more')
  await button(page, 'Regenerate').first().click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(requests.length, 5)
  await button(page, 'Regenerate').first().click()
  await button(dialog, 'Regenerate').click()
  await page.getByText('Earlier reply', { exact: true }).waitFor()
  assert.equal(await page.locator('.turn').count(), 2)
  await button(page, 'New chat').click()
  await button(page, 'Chat history').click()
  await page.locator('.history-item').click()
  await page.getByText('Earlier reply', { exact: true }).waitFor()
  assert.equal(await page.locator('.bubble').innerText(), 'Rewritten question')
  assert.equal(await page.locator('.turn').count(), 2)
  assert.equal(requests.length, 6)
  await screenshot(page, 'regenerated')
  const placement = await button(page, 'Insertion options').boundingBox()
  const insert = await page.locator('.insert-reply').boundingBox()
  assert.equal(placement.y, insert.y, 'The placement button and menu should share a row')
  assert.equal((await button(page, 'Regenerate').boundingBox()).y, insert.y)
  await audit(page)
})

test('The pane stays usable at Word sidebar widths', async t => {
  const page = await openPane(t)
  for (const [width, height] of [
    [280, 480],
    [360, 760],
    [560, 740],
    [960, 780],
  ]) {
    await page.setViewportSize({ width, height })
    await screenshot(page, 'home-' + width)
    assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth), width)
    const send = await button(page, 'Connect model').boundingBox()
    assert.ok(send && send.x >= 0 && send.x + send.width <= width && send.y + send.height <= height)
  }
  await page.setViewportSize({ width: 360, height: 760 })
  await audit(page)
  await button(page, 'Connect model').click()
  await page.getByLabel('Provider', { exact: true }).waitFor()
  await screenshot(page, 'connection')
  await audit(page)
  await button(page, 'Preferences').click()
  await page.getByLabel('Display language').waitFor()
  await screenshot(page, 'preferences')
  await audit(page)
  assert.equal(await page.getByRole('spinbutton', { name: /Agent step limit/ }).count(), 0)
  await label(page, 'Insertion preference').selectOption('end')
  await button(page, 'Save preferences').click()
  await page.getByText('Preferences saved.').waitFor()
})

test('Local HTTP chat, formatted answers, branching and restoration', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, [
    '## Project update\n\n**Progress** this week\n\n- First\n- Second\n\n| Owner | Due |\n|---|---|\n| Terry | Mon |\n\n```js\nconst value = 42\n```',
    '<script>bad()</script> ![private](https://invalid.test/track) [unsafe](javascript:bad) [valid](https://example.com)\n\nDone',
  ])
  await send(page, 'Summarize the project')
  await page.locator('.markdown strong').waitFor()
  assert.equal(await page.locator('.markdown strong').innerText(), 'Progress')
  assert.equal(await page.locator('.markdown li').count(), 2)
  assert.equal(await page.locator('.markdown td').count(), 2)
  assert.equal(await button(page, 'Copy code').count(), 1)
  await screenshot(page, 'response')
  await audit(page)
  await send(page, 'Another')
  assert.equal(requests.length, 2)
  assert.deepEqual(
    requests[1].messages.map(m => m.role),
    ['system', 'user', 'assistant', 'user'],
  )
  assert.equal(await page.locator('.markdown img,.markdown script').count(), 0)
  assert.equal(await page.locator('.markdown a').count(), 1)
  assert.equal(await page.locator('.markdown a').getAttribute('href'), 'https://example.com')
  assert.equal(await button(page, 'Download DOCX').count(), 2)
  assert.equal(await button(page, 'Insert (replace selection)').count(), 0)
  await button(page, 'Branch conversation').first().click()
  await page.locator('.turn').nth(2).waitFor({ state: 'detached' })
  assert.equal(await page.locator('.turn').count(), 2)
  await page.reload()
  await button(page, 'Send message').waitFor()
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().waitFor()
  assert.equal(await page.locator('.history-item').count(), 2)
  await screenshot(page, 'history')
  assert.equal(requests.length, 2)
})

test('Pasted text survives panel toggles and is selected as soon as it is added', async t => {
  const page = await openPane(t)
  await connect(page)
  const open = async () => {
    await button(page, 'Add references and tools').click()
    await button(page, 'References').click()
  }
  await open()
  await label(page, 'Title (optional)').fill('Weekly report')
  await label(page, 'Paste text').fill('The price is 12.')
  await button(page, 'Close').click()
  await open()
  assert.equal(await label(page, 'Paste text').inputValue(), 'The price is 12.')
  await button(page, 'Add reference').click()
  assert.ok(await label(page, 'Include reference · Weekly report').isChecked())
  await button(page, 'Close').click()
  await label(page, 'Message').fill('What is the price?')
  assert.ok(await button(page, 'Send message').isEnabled())
  const requests = await mockChat(page, ['“The price is 12.” [S1]'])
  await button(page, 'Send message').click()
  await page.locator('.inline-source').waitFor()
  assert.match(JSON.stringify(requests[0]), /The price is 12/)
  await button(page, 'New chat').click()
  assert.equal(await page.locator('.source-chip').count(), 0)
  await open()
  assert.equal(await label(page, 'Paste text').inputValue(), '')
})

test('Stop is immediate while the provider is pending and retry is a separate user action', async t => {
  const page = await openPane(t)
  await connect(page)
  const reached = Promise.withResolvers()
  const release = Promise.withResolvers()
  let calls = 0
  await page.route('http://localhost:11434/v1/chat/completions', async route => {
    calls++
    reached.resolve()
    await release.promise
    await route.abort()
  })
  await label(page, 'Message').fill('Cancel this')
  await label(page, 'Message').press('Enter')
  await button(page, 'Stop response').waitFor()
  await reached.promise
  await button(page, 'Stop response').click()
  await button(page, 'Retry generation').waitFor()
  release.resolve()
  assert.equal(calls, 1)
  const requests = await mockChat(page, ['Retry worked'])
  await button(page, 'Retry generation').click()
  await page.getByText('Retry worked', { exact: true }).first().waitFor()
  assert.equal(requests.length, 1)
  assert.equal(JSON.stringify(requests[0]).match(/Cancel this/g)?.length, 1)
})

test('Writing tasks preserve typed messages, configure one chat and leave saved settings untouched', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['Jeudi', 'A regular response'])
  await label(page, 'Message').fill('Thursday')
  await button(page, 'Add references and tools').click()
  await button(page, 'Writing tasks').click()
  await label(page, 'Library task').selectOption('builtin_translate')
  await label(page, 'Target language').fill('French')
  const search = page.getByRole('searchbox', { name: 'Find a task' })
  await search.fill('no match here')
  assert.ok(await button(page, 'Use task').isDisabled())
  await search.fill('summary')
  assert.equal(await label(page, 'Library task').inputValue(), 'builtin_summary')
  await search.fill('TRANS')
  assert.equal(await label(page, 'Library task').inputValue(), 'builtin_translate')
  assert.equal(await label(page, 'Target language').inputValue(), 'French')
  assert.equal(await label(page, 'Replace my message with the task prompt').isChecked(), false)
  await screenshot(page, 'task-picker')
  await audit(page)
  await button(page, 'Use task').click()
  assert.equal(await label(page, 'Message').inputValue(), 'Thursday')
  assert.equal(await button(page, 'Ask').getAttribute('aria-pressed'), 'true')
  assert.equal(requests.length, 0)
  await button(page, 'Send message').click()
  await page.getByText('Jeudi', { exact: true }).waitFor()
  assert.ok(JSON.stringify(requests[0].messages[0]).includes('Translate into French'))
  assert.equal(requests[0].messages.at(-1).content, 'Thursday')
  await button(page, 'New chat').click()
  await button(page, 'Summarize text').waitFor()
  assert.equal(await page.getByTestId('selected-task').count(), 0)
  assert.equal(await button(page, 'Ask').getAttribute('aria-pressed'), 'true')
  await button(page, 'Add references and tools').click()
  await button(page, 'Writing tasks').click()
  await label(page, 'Library task').selectOption('builtin_translate')
  assert.equal(await label(page, 'Target language').inputValue(), 'Simplified Chinese')
  await button(page, 'Use task').click()
  assert.equal(await label(page, 'Message').inputValue(), 'Translate the supplied text.')
  await button(page, 'Remove task').click()
  assert.equal(await label(page, 'Message').inputValue(), '')
  await send(page, 'An unrelated prompt')
  assert.doesNotMatch(JSON.stringify(requests[1].messages), /French|Translate the supplied text|Thursday/)
})

test('Unsent messages stay with the original chat until the pane reloads', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['Original reply', 'Follow up', 'Separate chat'])
  await send(page, 'Start a report')
  await send(page, 'What should we consider?')
  await label(page, 'Message').fill('Unsent thought')
  await button(page, 'New chat').click()
  await button(page, 'Summarize text').waitFor()
  assert.equal(await label(page, 'Message').inputValue(), '')
  await send(page, 'Separate')
  assert.doesNotMatch(JSON.stringify(requests[2]), /Unsent thought/)
  await button(page, 'Chat history').click()
  const entry = page.locator('.history-item').filter({ hasText: 'Start a report' })
  assert.match(await entry.innerText(), /Unsent/)
  await entry.click()
  assert.equal(await label(page, 'Message').inputValue(), 'Unsent thought')
  await page.reload()
  await button(page, 'Send message').waitFor()
  await button(page, 'Chat history').click()
  await entry.click()
  assert.equal(await label(page, 'Message').inputValue(), '')
  assert.equal(requests.length, 3)
})

test('A missing lazy response renderer keeps the answer readable with a manual reload option', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['**Text** <img src="https://invalid.test/x">'])
  await page.route('**/assets/MarkdownMessage-*.js', route =>
    route.fulfill({ status: 404, contentType: 'application/javascript', body: '' }),
  )
  await send(page, 'Keep this response')
  await button(page, 'Reload pane').waitFor()
  await page.locator('.assistant-body .message-plain').waitFor()
  assert.equal(
    await page.locator('.assistant-body .message-plain').innerText(),
    '**Text** <img src="https://invalid.test/x">',
  )
  assert.equal(await page.locator('.assistant-body img').count(), 0)
  await label(page, 'Message').fill('Still in the pane')
  await screenshot(page, 'deployment-recovery')
  await button(page, 'Dismiss').click()
  assert.equal(await label(page, 'Message').inputValue(), 'Still in the pane')
  assert.equal(requests.length, 1)
})
