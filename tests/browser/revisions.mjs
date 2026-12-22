import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyOnce, editableSelection } from './editing.mjs'
import { audit, button, connect, label, openWord, screenshot } from './support.mjs'

const accept = 'Accept this operation’s revisions'
const reject = 'Reject this operation’s revisions'
async function tracked(page, options = {}, replacement = 'Tuesday') {
  await connect(page)
  const requests = await editableSelection(page, { allowTracking: true, ...options }, replacement)
  await page.getByTestId('native-tracking').check()
  await page.getByTestId('proposal-preview').getByText('v2', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  return requests
}
async function confirm(page, action, code = 'ok') {
  await button(page, action).click()
  const receipt = page.getByTestId('execution-receipt')
  await receipt.locator('p.fine').filter({ hasText: action }).waitFor()
  await receipt.locator('[data-testid="execution-status"]:not([data-outcome="planned"])').waitFor()
  assert.equal(await page.getByTestId('execution-status').getAttribute('data-code'), code)
  assert.equal(await page.getByTestId('native-revisions').count(), 0)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
}
for (const [action, initial, showMarkup] of [
  [accept, 'Off', false],
  [reject, 'TrackMineOnly', true],
]) {
  test(
    'Word can ' + (action === accept ? 'accept' : 'reject') + ' only its own two live revisions and retain ' + initial,
    async t => {
      const page = await openWord(t)
      const requests = await tracked(page, { trackingMode: initial, showMarkup })
      await applyOnce(page)
      const revisions = page.getByTestId('native-revisions')
      await revisions.waitFor()
      assert.match(await revisions.innerText(), /Synthetic Reviewer/)
      assert.deepEqual(await revisions.locator('pre').allTextContents(), ['Tues', 'Mon'])
      assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [{ start: 8, end: 11, text: 'Tues' }])
      assert.equal(await page.evaluate(() => globalThis.wordTest.trackingMode), initial)
      assert.deepEqual(
        await page.evaluate(() => globalThis.wordTest.modeWrites),
        initial === 'Off' ? ['TrackAll', 'Off'] : [],
      )
      assert.equal(await button(page, 'Undo these edits if unchanged').count(), 0)
      await button(page, 'Show revision in Word').first().click()
      await page.waitForFunction(() => globalThis.wordTest.navigations === 1)
      if (action === accept) {
        await label(page, 'Jump to revision').selectOption('1')
        assert.ok(
          await revisions
            .locator('.revision')
            .nth(1)
            .evaluate(el => el === globalThis.document.activeElement),
        )
        await button(page, 'Actions').click()
        assert.ok(await revisions.locator('.revision-actions').evaluate(el => el === globalThis.document.activeElement))
        await button(page, 'Show chat').click()
        await label(page, 'Message').waitFor()
        await button(page, 'Review Word revisions').click()
        assert.ok(await revisions.evaluate(node => node === globalThis.document.activeElement))
        await screenshot(page, 'word-revisions')
        await audit(page)
      }
      await confirm(page, action)
      const verb = action === accept ? 'accept' : 'reject'
      assert.deepEqual(await page.evaluate(() => globalThis.wordTest.reviewWrites), [
        [verb, 'Deleted'],
        [verb, 'Added'],
      ])
      assert.equal(
        await page.evaluate(() => globalThis.wordTest.text),
        action === accept ? 'Ship on Tuesday.' : 'Ship on Monday.',
      )
      assert.equal(requests.length, 1)
      await page.reload()
      await button(page, 'Send message').waitFor()
      await button(page, 'Chat history').click()
      await page.locator('.history-item').first().click()
      await page.getByTestId('saved-edit-receipts').waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /Synthetic Reviewer/)
      assert.equal(await revisions.count(), 0)
    },
  )
}

test('An intervening author change prevents all native revision actions', async t => {
  const page = await openWord(t)
  await tracked(page)
  await applyOnce(page)
  await page.getByTestId('native-revisions').waitFor()
  await page.evaluate(() => {
    globalThis.wordTest.changedReviewer = true
  })
  await confirm(page, accept, 'stale_target')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.reviewWrites), [])
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
})

test('Word preserves an external change to tracking mode and expires the review', async t => {
  const page = await openWord(t)
  await tracked(page, { externalMode: true })
  await applyOnce(page, 'completed', 'tracking_conflict')
  assert.match(await page.getByTestId('tracking-cleanup').innerText(), /Mode changed outside/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.trackingMode), 'TrackMineOnly')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.modeWrites), ['TrackAll'])
  assert.equal(await page.getByTestId('native-revisions').count(), 0)
})

test('If protection changes after a write, mode cleanup warns without overriding Word', async t => {
  const page = await openWord(t)
  await tracked(page, { protectedAfterWrite: true })
  await applyOnce(page, 'completed', 'tracking_cleanup_failed')
  assert.match(await page.getByTestId('tracking-cleanup').innerText(), /restoration uncertain/)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.modeWrites), ['TrackAll'])
  assert.equal(await page.getByTestId('native-revisions').count(), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
})

test('A newly inserted Word emoji can be verified and accepted as a tracked change', async t => {
  const page = await openWord(t)
  await tracked(page, {}, '🌙')
  await applyOnce(page)
  await page.getByTestId('native-revisions').waitFor()
  await confirm(page, accept)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on 🌙.')
})

test('An ordinary Word emoji insertion can be restored without changing the surrounding text', async t => {
  const page = await openWord(t)
  await connect(page)
  await editableSelection(page, { emojiFont: true }, '🌙')
  await applyOnce(page)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on 🌙.')
  await button(page, 'Undo these edits if unchanged').click()
  await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
  await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
})
