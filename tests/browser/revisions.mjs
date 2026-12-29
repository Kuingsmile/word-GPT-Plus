import assert from 'node:assert/strict'
import { test } from 'node:test'

import { button, connect, label, mockChat, openWord, screenshot, send } from './support.mjs'

test('Word keeps its native Track Changes setting and a rejected sync never repeats a write', async t => {
  const page = await openWord(t)
  await connect(page)
  await mockChat(page, ['Tuesday'])
  await send(page, 'When?')
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.writable = true
    host.trackingMode = 'TrackAll'
    host.failAfterWrite = true
  })
  await button(page, 'Insert (replace selection)').click()
  const result = page.locator('[data-testid="edit-receipt"][data-outcome="unknown"]')
  await result.waitFor()
  assert.match(await result.innerText(), /GeneralException/)
  assert.match(await result.innerText(), /Check the document/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.trackingMode), 'TrackAll')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  await screenshot(page, 'word-sync-error')
  await page.reload()
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().click()
  await page.getByTestId('saved-edit-receipts').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
})

test('A read-only host reports the real Word restriction on direct insertion', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  await connect(page)
  await mockChat(page, ['A useful reply'])
  await send(page, 'Read it')
  await page.evaluate(() => {
    globalThis.Office.context.document.mode = 'readOnly'
  })
  await button(page, 'Insert (replace selection)').click()
  await page.locator('[data-testid="edit-receipt"][data-outcome="failed"]').waitFor()
  assert.match(await page.getByTestId('edit-receipt').textContent(), /Word denied access/)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
})

test('Stopping during a Word sync lets that change settle and cancels the rest of the Agent batch', async t => {
  const page = await openWord(t)
  await connect(page, 'agent')
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
    globalThis.wordTest.pauseWrite = true
  })
  const requests = await mockChat(page, [
    {
      tools: [
        { name: 'insert_content', id: 'one', args: { text: 'First', mode: 'replace' } },
        { name: 'insert_content', id: 'two', args: { text: 'Second', mode: 'append' } },
      ],
    },
  ])
  await button(page, 'Agent').click()
  await label(page, 'Message').fill('Two changes')
  await button(page, 'Send message').click()
  await page.waitForFunction(() => !!globalThis.wordTest.resumeWrite)
  await page.locator('.tool-record[data-state=running]').getByText('Inserting content').waitFor()
  assert.equal(await label(page, 'Edit with Track Changes').isDisabled(), true)
  await button(page, 'Stop response').click()
  await page.evaluate(() => globalThis.wordTest.resumeWrite())
  await page.locator('[data-testid="edit-receipt"][data-outcome="completed"]').waitFor()
  await page.locator('[data-testid="agent-status"][data-phase="cancelled"]').waitFor()
  await page.locator('.tool-record[data-state=cancelled]').first().waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'First')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
  assert.equal(requests.length, 1)
})

test('The Agent writes to Word when persistent storage is unavailable', async t => {
  const page = await openWord(t)
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      get() {
        throw new DOMException('Unavailable', 'SecurityError')
      },
    })
  })
  await page.reload()
  await button(page, 'Preferences').click()
  await button(page, 'Continue in memory only').click()
  await button(page, 'Back to conversation').click()
  await connect(page, 'memory')
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const requests = await mockChat(page, [
    { tools: [{ id: 'insert', name: 'insert_content', args: { text: 'In memory', mode: 'replace' } }] },
    'Done.',
  ])
  await button(page, 'Agent').click()
  await send(page, 'Edit')
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'In memory')
  assert.equal(requests.length, 2)
  assert.equal(await page.getByTestId('edit-receipt').getAttribute('data-outcome'), 'completed')
})
