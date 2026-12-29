import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  assertAgentReplyVisible,
  audit,
  button,
  connect,
  label,
  mockChat,
  openPane,
  openWord,
  screenshot,
  send,
} from './support.mjs'

const batch = (...actions) => ({
  tools: actions.map(([name, args = {}, id = name]) => ({ name, args, id: 'agent_' + id })),
})
const results = payload => payload.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content).result)
const last = payload => results(payload).at(-1)

async function start(page, replies, include = true) {
  await connect(page, 'agent-demo')
  const requests = await mockChat(page, replies)
  if (!include) await label(page, 'Include current document').uncheck()
  await label(page, 'Workflow').selectOption('agent')
  await label(page, 'Message').fill('Use the available tools for this task.')
  await button(page, 'Send message').click()
  return requests
}

async function completed(page) {
  const status = page.locator('[data-testid="agent-status"]:not([data-phase="running"]):not([data-phase="idle"])')
  await status.waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest?.unexpected ?? []), [])
  assert.equal(await status.getAttribute('data-phase'), 'completed', await page.locator('.chat-view').innerText())
  await button(page, 'Copy response').waitFor()
}

test('Agent reads any Word story and can navigate to a previous result without a scope or automatic attachment', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.comments = [{ content: 'Verify dates', resolved: false, authorName: 'Reviewer' }]
  })
  const requests = await start(
    page,
    [
      batch(
        ['read_document', { scope: 'header' }, 'header'],
        ['read_document', { scope: 'footer' }, 'footer'],
        ['read_document', { scope: 'section', section: 2 }, 'section'],
        ['read_document', { scope: 'footnote' }, 'footnote'],
        ['read_document', { scope: 'endnote' }, 'endnote'],
        ['read_document', { scope: 'selection' }, 'selection'],
      ),
      batch(
        ['navigate_source', { label: 'S1', position: 'end' }],
        ['read_properties'],
        ['read_comments', { scope: 'document' }],
      ),
      'Found the schedule.',
    ],
    false,
  )
  await completed(page)
  assert.equal(requests[0].tools.length, 12)
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /Ship on Monday/)
  assert.deepEqual(
    results(requests[1]).map(r => r.blocks[0].text),
    ['Company header', 'Footer content', 'Part two', 'Source one', 'Notes at end', 'Ship on Monday.'],
  )
  const [navigation, properties, comments] = results(requests[2]).slice(-3)
  assert.equal(navigation.position, 'end')
  assert.equal(properties.title, 'Shipment schedule')
  assert.deepEqual(comments.comments, [{ content: 'Verify dates', resolved: false }])
  assert.equal(await page.evaluate(() => globalThis.wordTest.navigations[0].story), 'header')
  await page.waitForFunction(() => globalThis.wordTest.tracked === 0)
  await button(page, 'Show details').click()
  assert.equal(await page.getByTestId('agent-activity').locator('li').count(), 9)
  await screenshot(page, 'agent-activity')
  await audit(page)
})

test('One Agent response can edit text, insert a paragraph and update the body directly', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const requests = await start(page, [
    batch(
      ['edit_text', { changes: [{ original: 'Monday', text: 'Tuesday' }] }],
      ['insert_content', { mode: 'end', text: 'Second paragraph' }],
      ['insert_content', { mode: 'start', text: 'Introduction' }, 'intro'],
    ),
    'Updated the schedule.',
    'Continued conversation.',
  ])
  await completed(page)
  assert.equal(requests.length, 2)
  assert.match(JSON.stringify(requests[0]), /Ship on Monday/)
  assert.deepEqual(
    results(requests[1]).map(result => result.outcome),
    ['completed', 'completed', 'completed'],
  )
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Introduction\rShip on Tuesday.\rSecond paragraph')
  assert.equal(await page.getByTestId('proposal-preview').count(), 0)
  assert.equal(await page.getByTestId('agent-execution-mode').count(), 0)
  assert.equal(await page.getByTestId('edit-receipt').getAttribute('data-outcome'), 'completed')
  await page.getByText('Updated the schedule.', { exact: true }).waitFor()
  await assertAgentReplyVisible(page)
  await screenshot(page, 'agent-completed')
  await label(page, 'Workflow').selectOption('ask')
  await send(page, 'Keep going')
  assert.equal(
    requests[2].messages.some(m => m.role === 'tool'),
    false,
  )
  assert.match(JSON.stringify(requests[2]), /Updated the schedule/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 3)
})

test('Agent can format many paragraphs, build a native list and navigate headings', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
    globalThis.wordTest.setOutline(620)
  })
  const requests = await start(page, [
    batch(['read_document']),
    payload => {
      const blocks = last(payload).blocks
      return batch(
        ['organize', { targetIds: [blocks[0].targetId], style: 'Heading2', leftIndent: 72 }, 'style'],
        ['organize', { targetIds: blocks.slice(1, 5).map(b => b.targetId), list: 'number' }, 'list'],
        ['navigate_source', { label: 'S620' }],
      )
    },
    'Formatted.',
  ])
  await completed(page)
  assert.equal(last(requests[1]).blocks.length, 620)
  assert.deepEqual(
    results(requests[2])
      .slice(-3)
      .map(r => r.count ?? r.label),
    [1, 4, 'S620'],
  )
  const state = await page.evaluate(() => ({
    style: globalThis.wordTest.paragraph(0).styleBuiltIn,
    indent: globalThis.wordTest.paragraph(0).leftIndent,
    calls: globalThis.wordTest.listCalls,
  }))
  assert.deepEqual(state, {
    style: 'Heading2',
    indent: 72,
    calls: [
      [1, 2, 0],
      [2, 2, 0],
      [3, 2, 0],
      [4, 2, 0],
    ],
  })
  await page.waitForFunction(() => globalThis.wordTest.tracked === 0)
})

test('Table inspection, cell writes and table formatting work from a document read', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
    globalThis.wordTest.setCell()
  })
  const requests = await start(page, [
    batch(['read_document'], ['inspect_table', { table: 1, row: 1, column: 1 }]),
    payload => {
      const [document, cell] = results(payload)
      return batch(
        ['replace_cell', { targetId: cell.targetId, text: 'New adjacent cell' }],
        ['organize', { targetIds: [document.blocks[0].targetId], tableStyle: 'PlainTable1' }],
        ['inspect_table', {}, 'selected'],
      )
    },
    batch(['replace_cell', { text: 'Updated current cell' }]),
    'Table updated.',
  ])
  await completed(page)
  assert.equal(last(requests[1]).text, 'Adjacent')
  assert.equal(last(requests[2]).column, 2)
  assert.deepEqual(last(requests[2]).cells, [['New adjacent cell', 'Ship on Monday.']])
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Updated current cell')
  assert.equal(await page.evaluate(() => globalThis.wordTest.paragraph(0).parentTable.styleBuiltIn), 'PlainTable1')
})

test('Agent edits around a Word picture without replacing it, even after reading a footer', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
    globalThis.wordTest.text = 'Before\uFFFCafter'
  })
  const requests = await start(page, [
    batch(['read_document'], ['read_document', { scope: 'footer' }, 'footer']),
    payload => {
      const [document, footer] = results(payload)
      return batch([
        'edit_text',
        {
          changes: [
            { targetId: document.blocks[0].targetId, original: 'after', text: 'after the image' },
            { targetId: footer.blocks[0].targetId, original: 'Footer content', text: 'Updated footer' },
          ],
        },
      ])
    },
    'Done.',
  ])
  await completed(page)
  assert.equal(results(requests[1])[0].blocks[0].textSpans.length, 2)
  assert.equal(last(requests[2]).count, 2)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Before\uFFFCafter the image')
  assert.equal(await page.evaluate(() => globalThis.wordTest.story('footer')), 'Updated footer')
})

test('Host-specific picture markers leave nearby text readable and editable', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
    globalThis.wordTest.pictureMarker = '[Image]'
    globalThis.wordTest.text = 'Intro\uFFFCmiddle\uFFFCend'
  })
  const requests = await start(page, [
    batch(['read_document']),
    payload =>
      batch([
        'edit_text',
        { changes: [{ targetId: last(payload).blocks[0].targetId, original: 'middle', text: 'caption' }] },
      ]),
    'Done.',
  ])
  await completed(page)
  assert.deepEqual(
    last(requests[1]).blocks[0].textSpans.map(span => span.start),
    [0, 12, 25],
  )
  assert.equal(last(requests[2]).count, 1)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Intro\uFFFCcaption\uFFFCend')
})

test('A failed tool does not disable later calls or require recovery controls', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const requests = await start(page, [
    batch(
      ['insert_content', { text: 'Bad placement', mode: 'elsewhere' }, 'invalid'],
      ['edit_text', { changes: [{ original: 'Missing', text: 'Not used' }] }],
      ['replace_cell', { text: 'Not in a table' }],
      ['insert_content', { text: 'Done', mode: 'append' }],
    ),
    batch(['insert_content', { text: '!', mode: 'append' }, 'another']),
    'Completed what I could.',
  ])
  await completed(page)
  assert.deepEqual(
    results(requests[1]).map(r => r.code),
    ['agent_invalid_call', 'stale_target', 'invalid_request', 'ok'],
  )
  assert.equal(last(requests[2]).outcome, 'completed')
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.Done!')
})

test('An Agent without Word offers utility tools and shows their results', async t => {
  const page = await openPane(t)
  const requests = await start(page, [
    batch(['calculate', { expression: '(20 + 1) * 2' }], ['get_datetime', { timeZone: 'UTC' }]),
    '42',
  ])
  await completed(page)
  assert.deepEqual(requests[0].tools.map(t => t.function.name).sort(), ['calculate', 'get_datetime'])
  assert.equal(results(requests[1])[0].value, 42)
  await page.locator('.tool-record summary').first().click()
  assert.match(await page.locator('.tool-record').first().innerText(), /42/)
})

test('Hundreds of changes in a long selection use a single batch of Word searches', async t => {
  const page = await openWord(t)
  const before = 'long paragraph '.repeat(600)
  const tail = '😃'.repeat(220)
  await page.evaluate(
    value => {
      globalThis.wordTest.writable = true
      globalThis.wordTest.text = value
      globalThis.wordTest.syncs = 0
    },
    before + tail + '!',
  )
  const changes = Array.from({ length: 600 }, (_, i) => ({ start: i * 15, original: 'long', text: 'short' }))
  changes.push({ start: before.length, original: tail, text: 'END' })
  const requests = await start(page, [batch(['edit_text', { changes }]), 'Done.'])
  await completed(page)
  const result = last(requests[1])
  assert.equal(result.count, 601)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'short paragraph '.repeat(600) + 'END!')
  assert.ok((await page.evaluate(() => globalThis.wordTest.syncs)) <= 5)
})
