import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, before } from 'node:test'

import { chromium } from 'playwright-core'
import { preview } from 'vite'

import { scratchPath, taskpaneOutput } from '../../scripts/scratch.mjs'
import { wordFixture } from './word-fixture.mjs'

let server, browser, origin
const require = createRequire(import.meta.url)
before(async () => {
  server = await preview({
    configFile: false,
    publicDir: false,
    build: { outDir: taskpaneOutput() },
    preview: { host: '127.0.0.1', port: 0, open: false },
  })
  origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }),
    headless: true,
  })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

// Exercise the production build with an isolated browser profile. No document or provider credentials are needed.
async function openPane(
  t,
  width = 360,
  height = 760,
  office = 'window.Office = { onReady: async () => ({ host: null }) }',
  shared,
) {
  const context = shared ?? (await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }))
  const page = await context.newPage()
  const errors = []
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  t.after(async () => {
    if (!shared) await context.close()
    else if (!page.isClosed()) await page.close()
    assert.deepEqual(errors, [])
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    if (url.hostname === 'appsforoffice.microsoft.com')
      return route.fulfill({
        contentType: 'application/javascript',
        body: office,
      })
    errors.push('Unexpected external request to ' + url.hostname)
    return route.abort()
  })
  await page.goto(origin)
  await button(page, 'Connect model')
    .or(page.getByLabel('Switch model', { exact: true }))
    .first()
    .waitFor()
  return page
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function screenshot(page, name) {
  // Only nested panels may scroll. An absolute child escaping the transcript
  // can otherwise scroll the toolbar out of the Word viewport after a focus move.
  const box = await page.evaluate(() => {
    const root = globalThis.document.documentElement
    return {
      x: globalThis.scrollX,
      y: globalThis.scrollY,
      overflowX: Math.max(0, root.scrollWidth - globalThis.innerWidth - 1),
      overflowY: Math.max(0, root.scrollHeight - globalThis.innerHeight - 1),
    }
  })
  assert.deepEqual(box, { x: 0, y: 0, overflowX: 0, overflowY: 0 }, name + ' should keep the app frame anchored')
  if (process.env.WORD_GPT_SCRATCH)
    await page.screenshot({ path: scratchPath('screenshots', name + '.png'), animations: 'disabled' })
}
async function audit(page) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  const issues = await page.evaluate(async () => {
    const result = await globalThis.axe.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    })
    return result.violations.map(v => [v.id, v.nodes.map(n => n.target)])
  })
  assert.deepEqual(issues, [])
}

const label = (page, name) => page.getByLabel(name, { exact: true })

async function connect(page, model = 'local-test', tools = false, contextTokens) {
  await button(page, 'Connect model').click()
  await label(page, 'Provider').selectOption('compatible_chat')
  await label(page, 'Endpoint base URL').fill('http://localhost:11434/v1')
  await label(page, 'Authentication').selectOption('none')
  await label(page, 'Model name').fill(model)
  if (tools) {
    await page.getByText('Model options', { exact: true }).click()
    await label(page, 'This model supports tool calling').check()
    if (contextTokens) await label(page, 'Context token limit').fill(String(contextTokens))
  }
  await button(page, 'Save and use model').click()
  await button(page, 'Send message').waitFor()
}

async function mockChat(page, replies) {
  const requests = []
  await page.route('http://localhost:11434/v1/chat/completions', async route => {
    requests.push(route.request().postDataJSON())
    const next = replies.shift()
    const reply = typeof next === 'function' ? await next(requests.at(-1)) : next
    const calls = typeof reply === 'object' && reply?.tools
    const response = calls
      ? {
          tool_calls: calls.map(({ id, name, args }, index) => ({
            id,
            index,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })),
        }
      : { content: reply }
    const chunks = [
      { index: 0, delta: { role: 'assistant', ...response }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: calls ? 'tool_calls' : 'stop' },
    ]
    const body =
      chunks.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n').join('') + 'data: [DONE]\n\n'
    await route.fulfill({ contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body })
  })
  return requests
}

async function send(page, text) {
  const count = await button(page, 'Copy response').count()
  await label(page, 'Message').fill(text)
  await label(page, 'Message').press('Enter')
  await button(page, 'Copy response').nth(count).waitFor()
}

async function openWord(t, ...options) {
  const page = await openPane(t, 360, 760, wordFixture(...options))
  await label(page, 'Context scope').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  return page
}

async function assertWord(page, selector) {
  await page.locator(selector).or(page.getByTestId('chat-error')).first().waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  assert.equal(
    await page
      .getByTestId('chat-error')
      .textContent({ timeout: 150 })
      .catch(() => null),
    null,
  )
}

export async function assertAgentReplyVisible(page) {
  try {
    await page.waitForFunction(() => {
      const scroll = globalThis.document.querySelector('.chat-scroll').getBoundingClientRect()
      const answer = globalThis.document.querySelector('.turns:last-child .assistant-body')?.getBoundingClientRect()
      return answer && answer.y >= scroll.y && answer.bottom <= scroll.bottom
    })
  } catch (error) {
    await screenshot(page, 'agent-reply-position-failure')
    throw error
  }
}

async function sendWithReply(page, prompt, reply) {
  await mockChat(page, [reply])
  await send(page, prompt)
  await page.getByText(reply, { exact: true }).first().waitFor()
}

export { assertWord, audit, button, connect, label, mockChat, openPane, openWord, screenshot, send, sendWithReply }
