import assert from 'node:assert/strict'
import { test } from 'node:test'

import { audit, button, connect, label, mockChat, openPane, openWord, screenshot, send } from './support.mjs'

test('Chinese selection and Agent controls fit narrow dark and high-contrast panes and use the current selection', async t => {
  const page = await openWord(t)
  await connect(page)
  await button(page, 'Preferences').click()
  await label(page, 'Appearance').selectOption('dark')
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  await button(page, '智能体').click()
  await label(page, '编辑时开启修订').check()
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.text = '秘密前言\r发货日'
    host.selection = [5, 8]
    host.notify()
    host.writable = true
  })
  await page.getByText('已选 3 字', { exact: false }).waitFor()
  for (const [width, theme] of [
    [320, 'dark'],
    [420, 'contrast'],
  ]) {
    await page.setViewportSize({ width, height: 680 })
    if (theme === 'contrast') {
      await button(page, '偏好设置').click()
      await label(page, '外观').selectOption('contrast')
      await button(page, '返回对话').click()
    }
    await page.locator('html[data-theme="' + theme + '"]').waitFor()
    await screenshot(page, 'selection-zh-' + theme)
    await audit(page)
    for (const selector of ['.composer', '.context-pills', '.selection-actions', '.composer-toolbar']) {
      assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector)
    }
  }
  const requests = await mockChat(page, [
    { tools: [{ id: 'wording', name: 'edit_text', args: { changes: [{ original: '发货日', text: '发货日期' }] } }] },
    '已润色。',
  ])
  await button(page, '润色').click()
  await page.getByText('已润色。', { exact: true }).waitFor()
  assert.match(requests[0].messages.at(-1).content, /请润色选中文本[\s\S]*替换 Word 中的当前选区[\s\S]*发货日/)
  assert.doesNotMatch(JSON.stringify(requests[0]), /秘密前言/)
  assert.equal(await page.locator('.tool-record summary').innerText(), '已更新文本')
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), '秘密前言\r发货日期')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.trackingModes), ['TrackAll', 'Off'])
  await screenshot(page, 'agent-zh-contrast')
  await audit(page)
})

const focused = element => element.evaluate(el => el === globalThis.document.activeElement)

test('Key points returns a list in Ask and inserts after the untouched selection in Agent', async t => {
  const page = await openWord(t, 'NoProtection', 'Mac')
  await connect(page)
  const requests = await mockChat(page, [
    'Chat list',
    { tools: [{ id: 'points', name: 'insert_content', args: { mode: 'new_line', text: 'Monday shipment' } }] },
    'Added the list.',
  ])
  await button(page, 'Key points').click()
  await page.getByText('Chat list', { exact: true }).waitFor()
  assert.match(requests[0].messages.at(-1).content, /Extract the key points.*Return only the result/)
  assert.equal(requests[0].tools, undefined)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  await button(page, 'Agent').click()
  await button(page, 'Key points').press('Enter')
  await page.getByText('Added the list.', { exact: true }).waitFor()
  const prompt = requests[1].messages.at(-1).content
  assert.match(prompt, /insert_content.*new_line.*after the current selection.*original text intact/)
  assert.doesNotMatch(prompt, /replace|delete/i)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.\rMonday shipment')
  assert.match(await page.getByTestId('edit-receipt').innerText(), /Updated 1 place\s*· Press ⌘Z in Word to undo/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})
const selectedMode = page => label(page, 'Workflow').locator('[aria-pressed=true]').innerText()

test('Slash opens the writing tasks search, restores focus and leaves literal slashes and IME input alone', async t => {
  const page = await openPane(t, 320, 620)
  const message = label(page, 'Message')
  await message.fill('one')
  await message.press('/')
  assert.equal(await message.inputValue(), 'one/')
  await message.fill('')
  await message.dispatchEvent('compositionstart')
  await message.press('/')
  await message.dispatchEvent('compositionend')
  assert.equal(await page.getByRole('dialog').count(), 0)
  await message.fill('')
  await message.press('/')
  const search = label(page, 'Find a task')
  await search.waitFor()
  assert.ok(await focused(search))
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'hidden' })
  assert.ok(await focused(message))
  assert.equal(await message.inputValue(), '')
  await message.press('/')
  await search.fill('translate')
  await label(page, 'Target language').fill('Portuguese')
  await page.keyboard.press('Enter')
  await page.getByTestId('selected-task').waitFor()
  assert.equal(await message.inputValue(), 'Translate the supplied text.')
  assert.ok(await focused(message))
  await screenshot(page, 'slash-recipe-320')
})

test('The Agent pill keeps the welcome view and persists across chats, reopens and reloads', async t => {
  const page = await openWord(t)
  await connect(page)
  await page.setViewportSize({ width: 320, height: 620 })
  await page.getByTestId('selection-pill').waitFor()
  assert.equal(await selectedMode(page), 'Ask')
  await button(page, 'Agent').press('Space')
  await label(page, 'Edit with Track Changes').waitFor()
  assert.equal(await label(page, 'Edit with Track Changes').isChecked(), false)
  assert.equal(await page.locator('.agent-tools').count(), 0)
  await page.locator('.empty-state').waitFor()
  await screenshot(page, 'agent-welcome-320')
  assert.ok(
    await page
      .locator('.welcome-text h3')
      .evaluate(
        title => title.getBoundingClientRect().top >= title.closest('.chat-scroll').getBoundingClientRect().top,
      ),
  )
  await audit(page)
  await mockChat(page, ['Reviewed.'])
  await send(page, 'Check the draft')
  await button(page, 'New chat').click()
  await page.locator('.empty-state').waitFor()
  assert.equal(await selectedMode(page), 'Agent')
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().click()
  await page.getByText('Reviewed.', { exact: true }).waitFor()
  assert.equal(await selectedMode(page), 'Agent')
  await page.reload()
  await label(page, 'Switch model').waitFor()
  assert.equal(await selectedMode(page), 'Agent')
  await button(page, 'Ask').click()
  await button(page, 'Agent').click()
  await button(page, 'Ask').click()
  await button(page, 'New chat').click()
  await page.reload()
  await label(page, 'Switch model').waitFor()
  assert.equal(await selectedMode(page), 'Ask')
})

test('Drawer deletion confirms and cancels by keyboard, removes only the chosen chat and needs no export', async t => {
  const page = await openPane(t, 320, 640)
  await connect(page)
  await mockChat(page, ['First reply', 'Second reply'])
  await send(page, 'Keep for now')
  await button(page, 'New chat').click()
  await send(page, 'Active topic')
  await button(page, 'Chat history').click()
  const remove = button(page, 'Delete Keep for now')
  await remove.click()
  const dialog = page.getByRole('dialog', { name: 'Delete conversation?' })
  await dialog.waitFor()
  assert.ok(await focused(button(dialog, 'Cancel')))
  await screenshot(page, 'confirm-delete-320')
  await audit(page)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await focused(remove))
  assert.equal(await page.locator('.history-item').count(), 2)
  await remove.click()
  await button(dialog, 'Delete conversation').click()
  await remove.waitFor({ state: 'detached' })
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.history-item').count(), 1)
  assert.ok(await focused(label(page, 'Search chats')))
  await button(page, 'Delete Active topic').click()
  await button(dialog, 'Delete conversation').click()
  await page.getByText('No saved conversations yet.').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.empty-state').waitFor()
  await page.reload()
  await button(page, 'Chat history').click()
  await page.getByText('No saved conversations yet.').waitFor()
})

test('Preferences deletes a chat without exporting and returns keyboard focus to Local sessions', async t => {
  const page = await openPane(t, 360, 700)
  await connect(page)
  await mockChat(page, ['Saved reply'])
  await send(page, 'History in preferences')
  await button(page, 'Chat history').click()
  await button(page, 'Manage saved history').click()
  const heading = page.getByText('Local sessions', { exact: true })
  await heading.waitFor()
  await button(page, 'History in preferences').click()
  await button(page, 'Delete conversation').click()
  const dialog = page.getByRole('dialog', { name: 'Delete conversation?' })
  await button(dialog, 'Delete conversation').click()
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('.data-workspace').getByText('No saved conversations yet.').waitFor()
  assert.ok(await focused(heading))
})

test('Selection events coalesce without stealing focus and quick actions send fresh selection only while preserving the draft', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await mockChat(page, ['Improved!', 'Shorter!'])
  await label(page, 'Include current document').uncheck()
  const message = label(page, 'Message')
  await message.fill('Unsent context')
  await page.getByTestId('selection-pill').waitFor()
  const initial = await page.evaluate(() => {
    const host = globalThis.wordTest
    host.text = 'Private intro\rA🌐B\rPrivate ending'
    for (let i = 0; i < 60; i++) {
      host.selection = [0, i % 5]
      host.notify()
    }
    host.selection = [14, 18]
    host.notify()
    return host.selectionReads
  })
  const pill = page.getByTestId('selection-pill')
  await page.getByText('Selected 3 chars', { exact: false }).waitFor()
  assert.equal(await pill.getAttribute('title'), 'A🌐B')
  assert.equal(await page.evaluate(() => globalThis.wordTest.selectionReads), initial + 1)
  assert.equal(await page.evaluate(() => globalThis.wordTest.navigations.length), 0)
  assert.ok(await focused(message))
  assert.equal(requests.length, 0)
  await screenshot(page, 'selection-actions')
  // A user can change selection while the most recent host event is still pending.
  await page.evaluate(() => {
    globalThis.wordTest.selection = [14, 17]
  })
  await button(page, 'Polish').click()
  await button(page, 'Copy response').waitFor()
  assert.match(requests[0].messages.at(-1).content, /Polish the selected text[\s\S]+Current selection\nA🌐$/)
  assert.doesNotMatch(JSON.stringify(requests[0]), /Private intro|Private ending|Unsent context/)
  assert.equal(await message.inputValue(), 'Unsent context')
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  await label(page, 'Include current document').check()
  await button(page, 'Condense').click()
  await button(page, 'Copy response').nth(1).waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  assert.doesNotMatch(JSON.stringify(requests[1]), /Private intro|Private ending/)
  assert.equal(await message.inputValue(), 'Unsent context')
  await page.evaluate(() => {
    globalThis.wordTest.selection = [1, 1]
    globalThis.wordTest.notify()
  })
  await pill.waitFor({ state: 'detached' })
  assert.equal(await button(page, 'Condense').count(), 0)
  await audit(page)
})
