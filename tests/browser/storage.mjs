import assert from 'node:assert/strict'
import { test } from 'node:test'

import { audit, button, connect, label, mockChat, openPane, screenshot, send, sendWithReply } from './support.mjs'

async function countCredentials(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = globalThis.indexedDB.open('WordGPTPlus')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const count = db.transaction('providerCredentials').objectStore('providerCredentials').count()
        count.onsuccess = () => resolve(count.result)
        count.onerror = () => reject(count.error)
      })
    } finally {
      db.close()
    }
  })
}

test('New profiles remember keys by default, allow opting out and exclude credentials from backups', async t => {
  const page = await openPane(t)
  const secret = 'test-only-key-never-issued'
  await button(page, 'Connect model').click()
  await label(page, 'Model name').fill('test-chat')
  await label(page, 'Provider API key').fill(secret)
  const remember = label(page, 'Remember API key on this device')
  assert.equal(await remember.isChecked(), true)
  await remember.uncheck()
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  assert.equal(await countCredentials(page), 0)
  await page.reload()
  await page.getByText('Enter an API key for this endpoint.', { exact: true }).waitFor()
  await button(page, 'Connect model').click()
  await label(page, 'Provider API key').fill(secret)
  await remember.check()
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  assert.equal(await countCredentials(page), 1)
  await page.reload()
  await label(page, 'Switch model').waitFor()
  await button(page, 'Preferences').click()
  await button(page, 'Backups').click()
  const downloading = page.waitForEvent('download')
  await button(page, 'Export workspace backup').click()
  const download = await downloading
  const stream = await download.createReadStream()
  let data = ''
  for await (const chunk of stream) data += chunk.toString()
  assert.equal(data.includes(secret), false)
  assert.match(data, /test-chat/)
  await button(page, 'Connection').click()
  await remember.uncheck()
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  assert.equal(await countCredentials(page), 0)
  await page.reload()
  await page.getByText('Enter an API key for this endpoint.', { exact: true }).waitFor()
})

test('Search, rename, keyboard navigation, IME composition and Chinese contrast themes', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['Test response'])
  const message = label(page, 'Message')
  await message.fill('输入测试')
  await message.dispatchEvent('compositionstart')
  await message.press('Enter')
  await message.dispatchEvent('compositionend')
  await message.press('Shift+Enter')
  assert.equal(requests.length, 0)
  await send(page, 'Test conversation')
  await button(page, 'Chat history').click()
  await label(page, 'Search chats').fill('Test response')
  await button(page, 'Rename Test conversation').click()
  await label(page, 'Chat name').fill('Project notes')
  await label(page, 'Chat name').press('Enter')
  await button(page, 'Rename Project notes').waitFor()
  await label(page, 'Search chats').fill('no matching text')
  await page.getByText('No matching conversations.').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await label(page, 'Search chats').inputValue(), '')
  await page.keyboard.press('Escape')
  await label(page, 'Search chats').waitFor({ state: 'hidden' })
  await button(page, 'Preferences').click()
  await label(page, 'Appearance').selectOption('dark')
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  await button(page, '新建对话').click()
  await page.getByText('有什么可以帮忙的？').waitFor()
  await screenshot(page, 'zh-dark')
  await audit(page)
  await page.reload()
  await button(page, '对话历史').click()
  await button(page, '重命名「Project notes」').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.keyboard.press('Escape')
  await button(page, '偏好设置').click()
  await label(page, '外观').selectOption('contrast')
  await screenshot(page, 'zh-contrast')
  await audit(page)
})

test('A conflicting IndexedDB writer keeps the other pane intact and offers memory-only recovery', async t => {
  const first = await openPane(t)
  await connect(first)
  const second = await openPane(t, 360, 760, undefined, first.context())
  await label(second, 'Switch model').waitFor()
  await sendWithReply(first, 'Only one writer', 'Committed reply')
  await button(second, 'Preferences').click()
  await label(second, 'Appearance').selectOption('dark')
  await button(second, 'Continue in memory only').waitFor()
  assert.match(await second.getByTestId('storage-status').innerText(), /conflict/)
  await screenshot(second, 'conflict')
  await button(second, 'Continue in memory only').click()
  await button(second, 'Back to conversation').click()
  await label(second, 'Switch model').waitFor()
  await sendWithReply(second, 'Keep locally', 'Memory reply')
  await button(second, 'Chat history').click()
  const download = second.waitForEvent('download')
  await button(second, 'Download current chat').click()
  const stream = await (await download).createReadStream()
  let text = ''
  for await (const part of stream) text += part.toString()
  assert.match(text, /Memory reply/)
  assert.doesNotMatch(text, /Committed reply/)
  await first.reload()
  await label(first, 'Switch model').waitFor()
  assert.equal(await first.locator('html').getAttribute('data-theme'), 'system')
  await button(first, 'Chat history').click()
  await button(first, 'Rename Only one writer').waitFor()
  assert.equal(await first.locator('.history-item').count(), 1)
})
test('An interrupted key save rolls back the whole transaction including settings, profile and revision', async t => {
  const page = await openPane(t)
  await button(page, 'Connect model').click()
  await label(page, 'Provider API key').fill('synthetic-key')
  await label(page, 'Remember API key on this device').check()
  await page.evaluate(() => {
    const base = globalThis.IDBObjectStore.prototype.put
    globalThis.IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'providerCredentials')
        throw new globalThis.DOMException('simulated quota', 'QuotaExceededError')
      return base.apply(this, args)
    }
  })
  await button(page, 'Save and use model').click()
  await page.getByText('Open Preferences to resolve local storage access.', { exact: true }).waitFor()
  await button(page, 'Preferences').click()
  assert.equal(await page.getByTestId('storage-status').getAttribute('data-failure'), 'quota')
  const counts = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open('WordGPTPlus')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const tx = db.transaction([...db.objectStoreNames])
    const queries = [...db.objectStoreNames].map(name => tx.objectStore(name).count())
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    db.close()
    return queries.map(request => request.result)
  })
  assert.deepEqual(
    counts,
    Array.from({ length: 8 }, () => 0),
  )
  await page.reload()
  await button(page, 'Connect model').waitFor()
  await connect(page)
  await page.reload()
  await label(page, 'Switch model').waitFor()
})

test('An unknown future IndexedDB version stays untouched and offers a temporary session', async t => {
  const page = await openPane(t)
  await connect(page)
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open('WordGPTPlus', 11)
      request.onupgradeneeded = () => request.result.createObjectStore('newerData').put('keep', 'sentinel')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
  })
  await page.reload()
  await page
    .getByText(/Storage is blocked/)
    .first()
    .waitFor()
  await button(page, 'Preferences').click()
  assert.equal(await page.getByTestId('storage-status').getAttribute('data-failure'), 'invalid_data')
  await button(page, 'Continue in memory only').click()
  await button(page, 'Back to conversation').click()
  await connect(page, 'memory-model')
  const saved = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open('WordGPTPlus')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const tx = db.transaction(['newerData', 'profiles'])
    const value = tx.objectStore('newerData').get('sentinel')
    const profiles = tx.objectStore('profiles').getAll()
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    db.close()
    return [db.version, value.result, profiles.result.map(p => p.model)]
  })
  assert.deepEqual(saved, [11, 'keep', ['local-test']])
})
test('Version 10 profiles without a theme or key preference still open with their original credential', async t => {
  const page = await openPane(t)
  await button(page, 'Connect model').click()
  await label(page, 'Model name').fill('saved-profile')
  await label(page, 'Provider API key').fill('synthetic-original')
  await label(page, 'Remember API key on this device').check()
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  const info = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = globalThis.indexedDB.open('WordGPTPlus')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const tx = db.transaction(['settings', 'profiles', 'operations'], 'readwrite')
    const shape = [db.version, tx.objectStore('operations').index('conversationId').keyPath]
    // The earlier 3.0 client always stored its key and had no theme setting.
    for (const [name, field] of [
      ['settings', 'theme'],
      ['profiles', 'rememberKey'],
    ]) {
      const store = tx.objectStore(name)
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        const row = cursor.value
        Reflect.deleteProperty(row, field)
        cursor.update(row)
      }
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    db.close()
    return shape
  })
  assert.deepEqual(info, [10, 'conversationId'])
  await page.reload()
  await label(page, 'Switch model').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'system')
  await button(page, 'Connection').click()
  assert.equal(await label(page, 'Model name').inputValue(), 'saved-profile')
  assert.ok(await label(page, 'Remember API key on this device').isChecked())
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  assert.equal(await countCredentials(page), 1)
})
