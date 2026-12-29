import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'

import { audit, button, connect, label, mockChat, openPane, openWord, screenshot, send } from './support.mjs'

test('Switching models on the same provider keeps the conversation without a blocking prompt', async t => {
  const page = await openPane(t)
  await connect(page)
  const requests = await mockChat(page, ['First response', 'Second response'])
  await send(page, 'Private message')
  const first = await label(page, 'Switch model').inputValue()
  await button(page, 'Connection').click()
  await label(page, 'Saved models').selectOption('')
  await label(page, 'Provider').selectOption('compatible_chat')
  await label(page, 'Endpoint base URL').fill('http://localhost:11434/v1')
  await label(page, 'Authentication').selectOption('none')
  await label(page, 'Model name').fill('another-model')
  await button(page, 'Save and use model').click()
  const allow = page.getByRole('checkbox', { name: /Include earlier messages/ })
  await label(page, 'Switch model').waitFor()
  await label(page, 'Message').fill('Second message')
  assert.ok(await button(page, 'Send message').isEnabled())
  assert.equal(await allow.count(), 0)
  assert.equal(requests.length, 1)
  await screenshot(page, 'model-sharing')
  await send(page, 'Second message')
  assert.equal(requests.length, 2)
  assert.equal(requests[1].model, 'another-model')
  assert.match(JSON.stringify(requests[1]), /Private message/)
  await label(page, 'Switch model').selectOption(first)
  assert.equal(await allow.count(), 0)
  await button(page, 'New chat').click()
  await allow.waitFor({ state: 'detached' })
  assert.equal(await label(page, 'Switch model').inputValue(), first)
  assert.equal(requests.length, 2)
})

test('Local Ollama discovery is opt-in, limited to the chosen server and never starts a generation', async t => {
  const page = await openPane(t)
  const requests = []
  await page.route('http://localhost:11434/api/tags', route => {
    requests.push(route.request().method())
    return route.fulfill({
      json: { models: [{ name: 'writer:3b' }, { name: 'editor:7b' }] },
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await button(page, 'Connect model').click()
  await label(page, 'Provider').selectOption('ollama')
  await button(page, 'List installed models').waitFor()
  assert.equal(requests.length, 0)
  await button(page, 'List installed models').click()
  await label(page, 'Installed models').selectOption('writer:3b')
  assert.equal(await label(page, 'Model name').inputValue(), 'writer:3b')
  await screenshot(page, 'local-models')
  await audit(page)
  await label(page, 'Endpoint base URL').fill('https://example.test')
  assert.equal(await label(page, 'Installed models').count(), 0)
  assert.equal(await button(page, 'List installed models').count(), 0)
  await label(page, 'Endpoint base URL').fill('http://localhost:11434')
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  assert.deepEqual(requests, ['GET'])
})

test('Loopback HTTP streams Ollama with Word context over a real socket while the selection changes', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.selection = [8, 14]
  })
  const origin = new URL(page.url()).origin
  const received = []
  const finish = Promise.withResolvers()
  const server = createServer(async (request, response) => {
    const { method, url, headers } = request
    response.setHeader('Access-Control-Allow-Origin', origin)
    if (method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Headers': 'content-type',
        'Access-Control-Allow-Methods': 'GET, POST',
      })
      return response.end()
    }
    let body = ''
    request.setEncoding('utf8')
    for await (const part of request) body += part
    received.push({ method, url, headers, body })
    if (method === 'GET' && url === '/api/tags') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      return response.end(JSON.stringify({ models: [{ model: 'offline:1b' }] }))
    }
    if (method !== 'POST' || url !== '/api/chat') return response.writeHead(404).end()
    response.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
    const line = (content, done) =>
      JSON.stringify({ model: 'offline:1b', message: { role: 'assistant', content }, done }) + '\n'
    const bytes = Buffer.from(line('Local 🌍', false))
    const split = bytes.indexOf('🌍') + 1
    response.write(bytes.subarray(0, split))
    response.write(bytes.subarray(split))
    // Completion cannot arrive until the first chunk has actually appeared in the UI.
    await finish.promise
    response.end(line(' reply', false) + line('', true))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    finish.resolve()
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  const endpoint = 'http://127.0.0.1:' + server.address().port
  await page.context().addCookies([{ name: 'private', value: 'do-not-send', url: endpoint }])
  await page.route(endpoint + '/**', route => route.continue())
  await button(page, 'Connect model').click()
  await label(page, 'Provider').selectOption('ollama')
  await label(page, 'Endpoint base URL').fill(endpoint)
  await button(page, 'List installed models').click()
  await label(page, 'Installed models').selectOption('offline:1b')
  await button(page, 'Save and use model').click()
  await label(page, 'Message').fill('测试请求')
  await label(page, 'Message').press('Enter')
  await page.getByText('Local 🌍', { exact: true }).first().waitFor()
  await button(page, 'Stop response').waitFor()
  await page.evaluate(() => {
    globalThis.wordTest.selection = [0, 4]
    globalThis.wordTest.notify()
  })
  finish.resolve()
  await page.getByText('Local 🌍 reply', { exact: true }).first().waitFor()
  await button(page, 'Copy response').waitFor()
  assert.deepEqual(
    received.map(r => r.method + ' ' + r.url),
    ['GET /api/tags', 'POST /api/chat'],
  )
  for (const { headers } of received) {
    assert.equal(headers.origin, origin)
    assert.equal(headers.cookie, undefined)
    assert.equal(headers.authorization, undefined)
    assert.equal(headers.referer, undefined)
  }
  const body = JSON.parse(received[1].body)
  assert.equal(body.model, 'offline:1b')
  assert.equal(body.stream, true)
  assert.match(body.messages.at(-1).content, /测试请求/)
  assert.match(body.messages.at(-1).content, /Ship on Monday\./)
  assert.match(body.messages.at(-1).content, /Current selection\s+Monday/)
})

test('Authentication failures keep the request editable without exposing provider diagnostics or replaying it', async t => {
  const page = await openPane(t)
  await connect(page)
  let attempts = 0
  await page.route('http://localhost:11434/v1/chat/completions', route => {
    attempts++
    return route.fulfill({
      status: 401,
      json: { error: { message: 'secret provider error' } },
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await label(page, 'Message').fill('A prompt to recover')
  await label(page, 'Message').press('Enter')
  await button(page, 'Check connection').waitFor()
  assert.match(await page.getByTestId('chat-error').innerText(), /API key/)
  assert.equal(await button(page, 'Retry generation').count(), 0)
  await page.getByText('Request details', { exact: true }).click()
  assert.doesNotMatch(await page.locator('body').innerText(), /secret provider error/)
  await screenshot(page, 'connection-error')
  await audit(page)
  await button(page, 'Check connection').click()
  await label(page, 'Model name').waitFor()
  await button(page, 'Save and use model').click()
  assert.equal(await label(page, 'Message').inputValue(), 'A prompt to recover')
  assert.equal(attempts, 1)
})

test('A switch from Chat Completions to Ollama continues the chat with the same references', async t => {
  const page = await openWord(t)
  await connect(page)
  await mockChat(page, ['First answer'])
  await button(page, 'Add references and tools').click()
  await button(page, 'References').click()
  await label(page, 'Paste text').fill('Attached notes for the new model')
  await button(page, 'Add reference').click()
  await button(page, 'Close').click()
  await send(page, 'Continue this project')
  const requests = []
  await page.route('http://127.0.0.1:11434/api/chat', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({
      contentType: 'application/x-ndjson',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body:
        JSON.stringify({ model: 'local:1b', message: { role: 'assistant', content: 'Second answer' }, done: true }) +
        '\n',
    })
  })
  await button(page, 'Connection').click()
  await label(page, 'Saved models').selectOption('')
  await label(page, 'Provider').selectOption('ollama')
  await label(page, 'Endpoint base URL').fill('http://127.0.0.1:11434')
  await label(page, 'Model name').fill('local:1b')
  await button(page, 'Save and use model').click()
  await button(page, 'References · 1 selected').waitFor()
  await send(page, 'What changed?')
  const messages = requests[0].messages.filter(message => message.role !== 'system')
  assert.deepEqual(
    messages.slice(0, -1).map(m => m.content),
    ['Continue this project', 'First answer'],
  )
  assert.match(messages.at(-1).content, /What changed\?/)
  assert.match(messages.at(-1).content, /Ship on Monday/)
  assert.match(messages.at(-1).content, /Attached notes for the new model/)
  assert.equal(await page.getByRole('checkbox', { name: /Include earlier messages/ }).count(), 0)
})
