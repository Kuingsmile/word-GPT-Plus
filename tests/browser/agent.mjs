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

test('Agent timeline jumps to a live edited paragraph and drops navigation when the chat is reopened', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.writable = true
    host.text = 'First\rSecond\rThird'
    host.selection = [0, 0]
  })
  const requests = await start(page, [
    batch(['read_document']),
    payload => {
      const targetId = last(payload).blocks[2].targetId
      return batch(['edit_text', { changes: [{ targetId, original: 'Third', text: 'Final' }] }])
    },
    'Changed the last paragraph.',
  ])
  await completed(page)
  assert.equal(last(requests[2]).count, 1)
  const record = page.locator('.tool-record[data-tool="edit_text"]')
  assert.equal(await record.locator('summary').innerText(), 'Updated paragraph 3')
  await button(record, 'Go to paragraph 3').click()
  await page.waitForFunction(() => globalThis.wordTest.navigations.length === 1)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.navigations[0]), {
    story: 'body',
    start: 13,
    end: 18,
    mode: 'Select',
  })
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.trackingModes), [])
  await screenshot(page, 'agent-navigation')
  await button(page, 'New chat').click()
  await page.waitForFunction(() => globalThis.wordTest.tracked === 0)
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().click()
  await record.waitFor()
  assert.equal(await record.getAttribute('data-state'), 'completed')
  assert.equal(await page.locator('.tool-jump').count(), 0)
})

test('Opt-in tracking applies to native comments, find and replace and table operations, then restores the original mode', async t => {
  const page = await openWord(t)
  await connect(page)
  await page.evaluate(() => {
    const host = globalThis.wordTest
    host.writable = true
    host.text = 'Monday Monday'
    host.selection = [0, 6]
    host.trackingMode = 'TrackMineOnly'
  })
  const rows = [
    ['Date', 'Owner'],
    ['Tue', 'Lin'],
  ]
  const requests = await mockChat(page, [
    batch(
      ['add_comment', { text: 'Confirm date' }],
      ['create_table', { rows }],
      ['find_replace', { find: 'Monday', replace: 'Tuesday', matchWholeWord: true, matchCase: true }],
      ['edit_table', { table: 1, action: 'add_rows', position: 'start', count: 2 }, 'rows'],
      [
        'edit_table',
        { table: 1, action: 'update_cells', cells: [{ row: 1, column: 1, original: 'Adjacent', text: 'Revised' }] },
        'cells',
      ],
    ),
    'Reviewed and updated.',
  ])
  await button(page, 'Agent').click()
  await label(page, 'Edit with Track Changes').check()
  await send(page, 'Review dates and update tables')
  await completed(page)
  assert.deepEqual(
    results(requests[1]).map(r => r.count),
    [1, 1, 2, 2, 1],
  )
  const state = await page.evaluate(() => {
    const host = globalThis.wordTest
    return {
      text: host.text,
      other: host.story('otherCell'),
      comments: host.insertedComments,
      tables: host.insertedTables,
      changes: host.tableChanges,
      modes: host.trackingModes,
      current: host.trackingMode,
      written: host.writeModes,
    }
  })
  assert.equal(state.text, 'Tuesday Tuesday')
  assert.equal(state.other, 'Revised')
  assert.deepEqual(state.comments, [{ start: 0, end: 6, text: 'Confirm date' }])
  assert.deepEqual(state.tables, [{ start: 0, end: 6, rows: 2, columns: 2, position: 'After', values: rows }])
  assert.deepEqual(state.changes, [{ operation: 'add-rows', position: 'Start', count: 2 }])
  assert.deepEqual(state.modes, Array(5).fill(['TrackAll', 'TrackMineOnly']).flat())
  assert.equal(state.current, 'TrackMineOnly')
  assert.deepEqual(state.written, Array(6).fill('TrackAll'))
  assert.equal(await page.locator('.tool-record[data-state=completed]').count(), 5)
  assert.deepEqual(await page.locator('[data-tool="edit_table"] summary').allTextContents(), [
    'Added rows',
    'Updated cells',
  ])
  assert.equal(await page.getByTestId('tracking-notice').count(), 0)
  await screenshot(page, 'native-tools')
  await audit(page)
})

test('Hosts without tracking show a notice, keep the current mode and report unavailable comment tools inline', async t => {
  const page = await openWord(t, 'NoProtection', 'PC', false)
  await connect(page)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const requests = await mockChat(page, [
    batch(['add_comment', { text: 'Check this' }], ['insert_content', { mode: 'append', text: ' Done.' }]),
    'The comment was unavailable. The text was added.',
  ])
  await button(page, 'Agent').click()
  await label(page, 'Edit with Track Changes').check()
  await send(page, 'Review and append text')
  await completed(page)
  assert.deepEqual(
    results(requests[1]).map(r => r.code),
    ['unsupported', 'ok'],
  )
  assert.match(await page.getByTestId('tracking-notice').innerText(), /cannot enable Track Changes/)
  const failed = page.locator('.tool-record[data-state=failed]')
  assert.match(await failed.innerText(), /Add a comment · failed/)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writeModes), ['Off'])
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday. Done.')
  await screenshot(page, 'tracking-fallback')
  await audit(page)
})
const results = payload => payload.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content).result)
const last = payload => results(payload).at(-1)

async function start(page, replies, include = true) {
  await connect(page, 'agent-demo')
  const requests = await mockChat(page, replies)
  if (!include) await label(page, 'Include current document').uncheck()
  await button(page, 'Agent').click()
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

test('Agent reads inline pictures from tracked targets, selection and body without splitting a mixed tool batch', async t => {
  const page = await openWord(t)
  await connect(page)
  await button(page, 'Connection').click()
  await page.getByText('Model options', { exact: true }).click()
  await label(page, 'This model supports images (vision)').check()
  await button(page, 'Save and use model').click()
  await label(page, 'Include current document').uncheck()
  await button(page, 'Agent').click()
  await page.evaluate(() => {
    globalThis.wordTest.text = 'First\uFFFC\rSecond\uFFFC'
    globalThis.wordTest.selection = [5, 6]
  })
  const requests = await mockChat(page, [
    batch(['read_document']),
    payload => batch(['read_images', { targetId: last(payload).blocks[1].targetId }], ['read_properties']),
    batch(['read_images', { scope: 'selection' }, 'selected']),
    batch(['read_images', { scope: 'document', limit: 1 }, 'body']),
    'A pair of diagrams.',
    'New answer.',
  ])
  await send(page, 'Describe the diagrams')
  await completed(page)
  const [pictures, properties, user] = requests[2].messages.slice(-3)
  assert.deepEqual([pictures.role, properties.role, user.role], ['tool', 'tool', 'user'])
  assert.equal(pictures.tool_call_id, 'agent_read_images')
  assert.equal(properties.tool_call_id, 'agent_read_properties')
  assert.doesNotMatch(pictures.content, /iVBOR/)
  const target = JSON.parse(pictures.content).result
  assert.equal(target.scope, 'target')
  assert.equal(target.images[0].altTextTitle, 'Diagram 13')
  assert.equal(target.images[0].width, 128)
  assert.match(user.content[1].image_url.url, /^data:image\/png;base64,iVBOR/)
  assert.equal(last(requests[3]).scope, 'selection')
  assert.equal(last(requests[3]).images[0].altTextTitle, 'Diagram 5')
  assert.equal(last(requests[4]).total, 2)
  assert.equal(last(requests[4]).nextStart, 2)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.imageReads.map(r => r.offset)), [13, 5, 5])
  assert.deepEqual(
    await page.locator('[data-tool="read_images"] summary').allTextContents(),
    Array(3).fill('Read inline pictures'),
  )
  await button(page, 'Regenerate').click()
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /Previous Word edits remain. Agent may edit Word again./)
  await button(dialog, 'Regenerate').click()
  await page.getByText('New answer.', { exact: true }).waitFor()
  assert.doesNotMatch(JSON.stringify(requests[5].messages), /iVBOR|confidential diagram|A pair of diagrams/)
  assert.equal(await page.locator('.tool-record').count(), 0)
  await audit(page)
})

test('Text-only Agent explains how to enable vision before reading any pictures in either language', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.text = 'Private\uFFFC'
  })
  const requests = await start(page, [batch(['read_images']), 'Unable to inspect pictures.'], false)
  await completed(page)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.imageReads), [])
  assert.equal(last(requests[1]).code, 'vision_disabled')
  const record = page.locator('[data-tool="read_images"][data-state="denied"] summary')
  assert.match(await record.innerText(), /Enable vision in Connection settings/)
  await button(page, 'Preferences').click()
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  assert.match(await record.innerText(), /请在“连接”设置中为支持图片的模型启用视觉功能/)
  await audit(page)
})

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
  assert.equal(requests[0].tools.length, 17)
  assert.match(
    requests[0].tools.find(tool => tool.function.name === 'find_replace').function.description,
    /find to 255 characters.*edit_text/,
  )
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
  assert.ok(await page.evaluate(() => globalThis.wordTest.tracked > 0))
  const records = page.locator('.tool-record[data-state="completed"]')
  await records.nth(8).waitFor()
  assert.equal(await records.count(), 9)
  assert.deepEqual((await records.locator('summary').allTextContents()).slice(0, 6), [
    'Read header',
    'Read footer',
    'Read section 2',
    'Read footnote',
    'Read endnote',
    'Read selection',
  ])
  assert.equal(await records.nth(6).locator('.tool-jump').count(), 1)
  await records.first().locator('.tool-jump').click()
  await page.waitForFunction(() => globalThis.wordTest.navigations.length === 2)
  assert.equal(await page.evaluate(() => globalThis.wordTest.navigations[1].story), 'header')
  await screenshot(page, 'agent-activity')
  await audit(page)
  await button(page, 'New chat').click()
  await page.waitForFunction(() => globalThis.wordTest.tracked === 0)
})

test('An empty search reports no changes in the Agent timeline', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const requests = await start(page, [batch(['find_replace', { find: 'Missing', replace: 'Found' }]), 'No matches.'])
  await completed(page)
  assert.equal(last(requests[1]).outcome, 'noop')
  assert.equal(await page.locator('.tool-record summary').innerText(), 'No changes needed')
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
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
  await button(page, 'Ask').click()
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
  assert.match(await page.getByTestId('edit-receipt').innerText(), /Updated 4 places\s*· Press Ctrl\+Z in Word to undo/)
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
  const read = page.locator('.tool-record[data-tool="read_document"]')
  await read.locator('summary').click()
  await label(read, 'Word location').selectOption('619')
  await button(read, 'Go to paragraph 620').click()
  await page.waitForFunction(() => globalThis.wordTest.navigations.length === 2)
  const locate = page.locator('.tool-record[data-tool="navigate_source"]')
  await button(locate, 'Go to paragraph 620').click()
  await page.waitForFunction(() => globalThis.wordTest.navigations.length === 3)
  const navigations = await page.evaluate(() => globalThis.wordTest.navigations)
  assert.deepEqual(navigations[1], navigations[0])
  assert.deepEqual(navigations[2], navigations[0])
  await button(page, 'New chat').click()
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

test('Truncated gateway arguments leave previous tool records usable and never reach Word', async t => {
  const page = await openWord(t)
  const requests = await start(page, [
    batch(['calculate', { expression: '6 * 7' }]),
    { tools: [{ id: 'broken', name: 'insert_content', argumentsJson: '{"text":"incomplete' }] },
    'Back in chat.',
  ])
  await page.getByTestId('chat-error').waitFor()
  const record = page.locator('[data-tool="calculate"]')
  await record.locator('summary').press('Enter')
  assert.match(await record.innerText(), /42/)
  assert.equal(await page.locator('[data-tool="insert_content"]').count(), 0)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
  await button(page, 'Ask').click()
  await send(page, 'Continue safely')
  assert.equal(requests.length, 3)
  assert.doesNotMatch(JSON.stringify(requests[2].messages), /incomplete|calculate/)
  await page.getByText('Back in chat.', { exact: true }).waitFor()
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
  await page.getByTestId('selection-pill').waitFor()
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
