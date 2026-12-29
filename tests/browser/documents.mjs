import assert from 'node:assert/strict'
import { test } from 'node:test'

import { checkStartupAssets } from '../../scripts/bundle-budget.mjs'
import { taskpaneOutput } from '../../scripts/scratch.mjs'
import { audit, button, connect, label, mockChat, openWord, screenshot, send } from './support.mjs'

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
  assert.ok(assets.every(file => !file.includes('/pdf')))
  assert.equal(await page.evaluate(() => globalThis.wordTest.selectionReads), 1)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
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

test('Word starts with Ask and Agent, includes the full body and current selection and needs no preview', async t => {
  const page = await openWord(t)
  await connect(page)
  assert.deepEqual(await label(page, 'Workflow').getByRole('button').allInnerTexts(), ['Ask', 'Agent'])
  assert.ok(await label(page, 'Include current document').isChecked())
  assert.equal(await label(page, 'Context scope').count(), 0)
  await button(page, 'Summarize document').waitFor()
  await label(page, 'Include current document').uncheck()
  await button(page, 'Summarize text').waitFor()
  assert.match(await page.locator('.welcome-text').textContent(), /without attaching/)
  await label(page, 'Include current document').check()
  const requests = await mockChat(page, ['A direct response without quotes.', '“A paraphrase” [S99]', 'Plain answer.'])
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.text = 'Start of document\r' + '全文'.repeat(50000) + '\rLast paragraph.'
    host.selection = [0, 5]
  })
  await send(page, 'What stands out?')
  const first = JSON.stringify(requests[0].messages)
  assert.ok(first.includes('全文'.repeat(50000)))
  assert.ok(first.includes('Last paragraph.'))
  assert.match(first, /Current selection.*Start/)
  assert.equal(await page.getByTestId('chat-error').count(), 0)
  await page.evaluate(() => {
    globalThis.wordTest.text = 'Changed while typing'
    globalThis.wordTest.selection = [3, 3]
    globalThis.wordTest.notify()
  })
  await send(page, 'Now?')
  const second = JSON.stringify(requests[1].messages)
  assert.match(second, /Changed while typing/)
  assert.doesNotMatch(second, /全文|Current selection/)
  await label(page, 'Include current document').uncheck()
  await send(page, 'Plain message')
  assert.doesNotMatch(JSON.stringify(requests[2]), /Changed while typing|全文|Current Word document/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 2)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  await screenshot(page, 'document-toggle')
  await audit(page)
})

test('Word read errors include the host code. Disabling the attachment lets Retry continue as plain chat', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await mockChat(page, ['No attachment'])
  await page.evaluate(() => {
    globalThis.wordTest.failRead = 'AccessDenied'
  })
  await label(page, 'Message').fill('Try to read')
  await button(page, 'Send message').click()
  await page.getByTestId('chat-error').waitFor()
  assert.match(await page.getByTestId('chat-error').textContent(), /AccessDenied/)
  assert.equal(requests.length, 0)
  await label(page, 'Include current document').uncheck()
  await button(page, 'Retry generation').click()
  await button(page, 'Copy response').waitFor()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].messages.at(-1).content, 'Try to read')
})

test('A model without tool calling can ask questions but cannot run Agent', async t => {
  const page = await openWord(t)
  await connect(page, 'text-only', false)
  await button(page, 'Agent').click()
  await page.getByTestId('agent-limited').waitFor()
  await label(page, 'Message').fill('Hello')
  assert.ok(await button(page, 'Send message').isDisabled())
  await button(page, 'Ask').click()
  assert.ok(await button(page, 'Send message').isEnabled())
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})

test('The local outline navigates and applies styles directly with no model connection', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.setOutline(72)
    globalThis.wordTest.writable = true
  })
  await button(page, 'Add references and tools').click()
  await button(page, 'Organization and styles').click()
  await button(page, 'Read document outline').click()
  await page.locator('.outline-list button').nth(1).click()
  await page.waitForFunction(() => globalThis.wordTest.navigations.length === 1)
  await label(page, 'Paragraph or table').selectOption({ index: 2 })
  await label(page, 'Built-in style').selectOption('Heading3')
  await button(page, 'Apply style').click()
  await page.getByTestId('edit-receipt').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.paragraph(1).styleBuiltIn), 'Heading3')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  await screenshot(page, 'outline-styles')
})

test('A local style task applies immediately without changing the message or workflow', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.setOutline(8)
  })
  await label(page, 'Message').fill('Unsent notes')
  await button(page, 'Add references and tools').click()
  await button(page, 'Writing tasks').click()
  await label(page, 'Library task').selectOption('builtin_style_letter')
  await button(page, 'Apply styles to document').click()
  await page.locator('[data-testid="edit-receipt"][data-outcome="completed"]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.paragraph(1).styleBuiltIn), 'NoSpacing')
  assert.equal(await label(page, 'Message').inputValue(), 'Unsent notes')
  assert.equal(await button(page, 'Ask').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
})
