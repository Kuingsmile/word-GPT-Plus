import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'

import { sdkReplies } from '../provider-streams.mjs'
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

test('Hosted and custom model discovery is explicit, uses the selected destination and preserves manual model entry', async t => {
  const page = await openPane(t, 340, 680)
  const key = 'test-credential-for-listing'
  const requests = []
  await page.route('**/models', async route => {
    const request = route.request()
    const headers = request.headers()
    const auth = headers.authorization ?? headers['x-api-key'] ?? headers['x-goog-api-key']
    requests.push({ url: request.url(), auth, method: request.method() })
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: headers['x-goog-api-key']
        ? { models: [{ name: 'models/beta' }, { name: 'models/alpha' }] }
        : { data: [{ id: 'beta' }, { id: 'alpha' }, { id: 'beta' }] },
    })
  })
  await button(page, 'Connect model').click()
  const provider = label(page, 'Provider')
  const model = label(page, 'Model name')
  const secret = label(page, 'Provider API key')
  const available = label(page, 'Available models')
  await page.getByText('Model options', { exact: true }).click()
  for (const [id, name] of [
    ['openai_responses', 'gpt-5-mini'],
    ['anthropic', 'claude-sonnet-4-6'],
    ['gemini', 'gemini-3.5-flash-lite'],
    ['deepseek', 'deepseek-flash'],
    ['groq', 'openai/gpt-oss-20b'],
    ['openrouter', 'openrouter/auto'],
  ]) {
    await provider.selectOption(id)
    assert.equal(await model.inputValue(), name)
    assert.equal(await label(page, 'Output token limit').inputValue(), '8192')
    assert.equal(
      await label(page, 'This model supports images (vision)').isChecked(),
      !['deepseek', 'groq'].includes(id),
    )
    assert.ok(await label(page, 'Remember API key on this device').isChecked())
  }
  assert.equal(requests.length, 0)
  for (const [id, url] of [
    ['openai_responses', 'https://api.openai.com/v1/models'],
    ['openrouter', 'https://openrouter.ai/api/v1/models'],
    ['deepseek', 'https://api.deepseek.com/models'],
    ['groq', 'https://api.groq.com/openai/v1/models'],
    ['anthropic', 'https://api.anthropic.com/v1/models'],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/models'],
    ['compatible_chat', 'https://gateway.example/v1/models'],
  ]) {
    await provider.selectOption(id)
    if (id === 'compatible_chat') await label(page, 'Endpoint base URL').fill('https://gateway.example/v1')
    await secret.fill(key)
    await model.fill('')
    await button(page, 'Fetch models').click()
    await available.waitFor()
    const auth = id === 'gemini' || id === 'anthropic' ? key : 'Bearer ' + key
    assert.deepEqual(requests.at(-1), { url, auth, method: 'GET' })
    assert.deepEqual(await available.locator('option').allTextContents(), ['Choose a model', 'alpha', 'beta'])
    await available.selectOption('beta')
    assert.equal(await model.inputValue(), 'beta')
    await model.fill('private-model')
    assert.equal(await available.inputValue(), '')
  }
  await screenshot(page, 'discovery-340')
  await audit(page)
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  await button(page, 'Connection').click()
  await button(page, 'Fetch models').click()
  await available.waitFor()
  assert.equal(requests.length, 8)
  assert.equal(requests.at(-1).auth, 'Bearer ' + key)
  await label(page, 'Endpoint base URL').fill('https://different.example/v1')
  assert.equal(await available.count(), 0)
  assert.equal(await secret.inputValue(), '')
  await button(page, 'Fetch models').click()
  await page.getByText('Enter an API key for this endpoint.', { exact: true }).waitFor()
  assert.equal(requests.length, 8)
  assert.equal(await model.inputValue(), 'private-model')
})

test('Official presets scope discovery, inference and saved keys to the edited gateway URL', async t => {
  const page = await openPane(t, 340, 680)
  const proxy = 'https://proxy.example.com'
  const requests = []
  const replies = new Map()
  await page.route(proxy + '/**', async route => {
    const request = route.request()
    const headers = request.headers()
    requests.push([
      request.method(),
      request.url(),
      headers.authorization ?? headers['x-api-key'] ?? headers['x-goog-api-key'],
    ])
    const cors = { 'Access-Control-Allow-Origin': '*' }
    if (request.method() === 'GET') return route.fulfill({ headers: cors, json: { data: [{ id: 'gateway-model' }] } })
    const reply = replies.get(request.url())
    if (!reply) return route.fulfill({ headers: cors, status: 404 })
    return route.fulfill({ headers: cors, contentType: 'text/event-stream', body: await reply().text() })
  })
  await button(page, 'Connect model').click()
  const endpoint = label(page, 'Endpoint base URL')
  const key = label(page, 'Provider API key')
  for (const [id, official, prefix, operation] of [
    ['openai_responses', 'https://api.openai.com/v1', '/openai/v1', '/responses'],
    ['anthropic', 'https://api.anthropic.com', '/anthropic', '/messages'],
    [
      'gemini',
      'https://generativelanguage.googleapis.com/v1beta',
      '/gemini/v1beta',
      '/models/gateway-model:streamGenerateContent?alt=sse',
    ],
    ['groq', 'https://api.groq.com/openai/v1', '/groq/openai/v1', '/chat/completions'],
  ]) {
    const base = proxy + prefix + (id === 'anthropic' ? '/v1' : '')
    replies.set(base + operation, sdkReplies[id])
    await label(page, 'Provider').selectOption(id)
    assert.equal(await endpoint.inputValue(), official)
    await key.fill('official-key')
    await endpoint.fill(proxy + prefix + '/')
    assert.equal(await key.inputValue(), '')
    await key.fill('gateway-key')
    await button(page, 'Fetch models').click()
    await label(page, 'Available models').selectOption('gateway-model')
    const auth = ['anthropic', 'gemini'].includes(id) ? 'gateway-key' : 'Bearer gateway-key'
    assert.deepEqual(requests.at(-1), ['GET', base + '/models', auth])
    await button(page, 'Test connection').click()
    await page.getByText('The model returned a response.', { exact: true }).waitFor()
    assert.deepEqual(requests.at(-1), ['POST', base + operation, auth])
  }
  await button(page, 'Save and use model').click()
  await send(page, 'Check this connection')
  assert.deepEqual(requests.at(-1), ['POST', proxy + '/groq/openai/v1/chat/completions', 'Bearer gateway-key'])
  await button(page, 'Connection').click()
  assert.equal(await endpoint.inputValue(), proxy + '/groq/openai/v1')
  await endpoint.fill(proxy + '/other/openai/v1')
  await button(page, 'Fetch models').click()
  await page.getByText('Enter an API key for this endpoint.', { exact: true }).waitFor()
  assert.equal(requests.length, 9)
})

test('Anthropic sends the raw Word body in a cacheable system block, separate from each user prompt', async t => {
  const page = await openWord(t)
  const requests = []
  await page.route('https://api.anthropic.com/v1/messages', async route => {
    requests.push(route.request().postDataJSON())
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg',
          type: 'message',
          model: 'claude-sonnet-4-6',
          role: 'assistant',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 25, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Result' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]
    await route.fulfill({
      contentType: 'text/event-stream',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: events.map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''),
    })
  })
  await button(page, 'Connect model').click()
  await label(page, 'Provider').selectOption('anthropic')
  await label(page, 'Provider API key').fill('synthetic-key')
  await button(page, 'Save and use model').click()
  const body = 'Budget "A"\rLine 2\n票据 🌏'
  await page.evaluate(text => {
    globalThis.wordTest.text = text
    globalThis.wordTest.selection = [0, 0]
  }, body)
  await send(page, 'Summarize')
  await send(page, 'What is the title?')
  assert.equal(requests.length, 2)
  const [system] = requests[0].system
  assert.deepEqual(system.cache_control, { type: 'ephemeral' })
  assert.equal(system.type, 'text')
  assert.ok(system.text.endsWith('<document>\n' + body + '\n</document>'))
  assert.deepEqual(requests[1].system, requests[0].system)
  assert.doesNotMatch(JSON.stringify(requests[1].messages), /Budget|票据/)
  assert.match(JSON.stringify(requests[1].messages), /What is the title/)
})

test('A transient gateway recovers before streaming and Stop cancels pending backoff without replay', async t => {
  const page = await openPane(t)
  await connect(page)
  let attempts = 0
  const headers = { 'Access-Control-Allow-Origin': '*' }
  await page.route('http://localhost:11434/v1/chat/completions', async route => {
    attempts++
    if (attempts === 3)
      return route.fulfill({
        headers,
        contentType: 'text/plain',
        body: 'data: {}\n\ndata: {"choices":[{"delta":{"content":"Recovered"},"finish_reason":"end_turn"}]}\n\ndata: [DONE]\n\n',
      })
    return route.fulfill({
      headers,
      status: attempts === 1 ? 429 : 503,
      json: { error: { message: 'Upstream temporarily busy' } },
    })
  })
  await send(page, 'Try this')
  assert.equal(attempts, 3)
  assert.equal(await page.locator('.markdown').innerText(), 'Recovered')
  const firstError = page.waitForResponse(response => response.status() === 503)
  await label(page, 'Message').fill('Stop before next retry')
  await button(page, 'Send message').click()
  await firstError
  await button(page, 'Stop response').click()
  await button(page, 'Retry generation').waitFor()
  // Wait past the first retry delay to catch a request that survived Stop.
  await new Promise(resolve => setTimeout(resolve, 500))
  assert.equal(attempts, 4)
  assert.equal(await button(page, 'Copy response').count(), 1)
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
  const startAnswer = Promise.withResolvers()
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
    response.write(line('<thi', false) + line('nk>Local thought🌍', false))
    await startAnswer.promise
    const bytes = Buffer.from(line('</think>**Local 🌍**', false))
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
    startAnswer.resolve()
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
  const thought = page.getByTestId('thinking')
  await thought.getByText('Thinking… · 14 chars', { exact: true }).waitFor()
  assert.equal(await page.getByTestId('chat-phase').textContent(), 'Thinking…')
  assert.equal(await thought.evaluate(d => d.open), false)
  assert.equal(await page.locator('.markdown').count(), 0)
  await screenshot(page, 'thinking-live')
  startAnswer.resolve()
  await page.getByText('Local 🌍', { exact: true }).first().waitFor()
  await button(page, 'Stop response').waitFor()
  assert.equal(await page.locator('.streaming.markdown strong').innerText(), 'Local 🌍')
  assert.equal(await thought.locator('summary').innerText(), 'Thinking')
  assert.equal(await page.getByTestId('chat-phase').textContent(), 'streaming')
  assert.equal(await thought.evaluate(d => d.open), false)
  await thought.locator('summary').click()
  assert.equal(await thought.locator('p').innerText(), 'Local thought🌍')
  await screenshot(page, 'progressive-markdown')
  await page.evaluate(() => {
    globalThis.wordTest.selection = [0, 4]
    globalThis.wordTest.notify()
  })
  finish.resolve()
  await page.getByText('Local 🌍 reply', { exact: true }).first().waitFor()
  await button(page, 'Copy response').waitFor()
  assert.equal(await thought.evaluate(d => d.open), true)
  assert.equal(await page.locator('.markdown strong').innerText(), 'Local 🌍')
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
  assert.match(body.messages[0].content, /Ship on Monday\./)
  assert.doesNotMatch(body.messages.at(-1).content, /Ship on Monday\./)
  assert.match(body.messages.at(-1).content, /Current selection\s+Monday/)
})

test('Authentication failures show the HTTP status and upstream message, keep the prompt editable and do not retry', async t => {
  const page = await openPane(t)
  await connect(page)
  let attempts = 0
  await page.route('http://localhost:11434/v1/chat/completions', route => {
    attempts++
    return route.fulfill({
      status: 401,
      json: { error: { message: 'Project is not authorized for this model.' } },
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await label(page, 'Message').fill('A prompt to recover')
  await label(page, 'Message').press('Enter')
  await button(page, 'Check connection').waitFor()
  assert.match(await page.getByTestId('chat-error').innerText(), /API key/)
  assert.equal(await button(page, 'Retry generation').count(), 0)
  await page.getByText('Request details', { exact: true }).click()
  assert.match(await page.getByTestId('provider-error').innerText(), /HTTP 401[\s\S]*Project is not authorized/)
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
  assert.match(requests[0].messages[0].content, /Ship on Monday/)
  assert.doesNotMatch(messages.at(-1).content, /Ship on Monday/)
  assert.match(messages.at(-1).content, /Attached notes for the new model/)
  assert.equal(await page.getByRole('checkbox', { name: /Include earlier messages/ }).count(), 0)
})
