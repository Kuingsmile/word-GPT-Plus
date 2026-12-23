import assert from 'node:assert/strict'
import { test } from 'node:test'

import { assertAgentReplyVisible, audit, button, connect, label, mockChat, openWord, screenshot } from './support.mjs'

const tool = (name, args = {}, id = name) => ({ tools: [{ name, args, id: 'agent_' + id }] })
const results = payload => payload.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content).result)
const last = payload => results(payload).at(-1)
const execute = payload => {
  const { proposalId, version, fingerprint } = last(payload)
  return tool('execute_approved', { proposalId, version, fingerprint })
}
async function start(page, replies, scope = 'selection', mode = 'confirm') {
  await connect(page, 'agent-demo', true)
  const requests = await mockChat(page, replies)
  await label(page, 'Workflow').selectOption('agent')
  await label(page, 'Context scope').selectOption(scope)
  if (mode === 'auto') await page.getByTestId('agent-execution-mode').selectOption('auto')
  await label(page, 'Message').fill('Use the available tools for this task.')
  await button(page, 'Send message').click()
  return requests
}
async function phase(page, expected) {
  const status = page.locator('[data-testid="agent-status"]:not([data-phase="running"]):not([data-phase="idle"])')
  await status.waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  assert.equal(await status.getAttribute('data-phase'), expected, await page.locator('.chat-view').innerText())
}

test('Moving to a live source keeps the agent running and scopes properties and comments to the requested fields', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.notifyOnSelect = true
    globalThis.wordTest.toolComments = [{ content: 'Verify dates', resolved: false, authorName: 'Private Reviewer' }]
  })
  const requests = await start(page, [
    tool('read_document'),
    tool('navigate_source', { label: 'S1' }),
    {
      tools: [
        { name: 'read_properties', args: {}, id: 'metadata' },
        { name: 'read_comments', args: {}, id: 'comments' },
      ],
    },
    tool('read_document', { keyword: 'monday' }, 'second_read'),
    'Found the schedule.',
  ])
  await phase(page, 'completed')
  assert.equal(requests.length, 5)
  assert.equal(await page.evaluate(() => globalThis.wordTest.navigations), 1)
  assert.equal(last(requests[2]).status, 'selected')
  const [, , properties, comments] = results(requests[3])
  assert.deepEqual(properties, {
    title: 'Shipment schedule',
    subject: 'Schedule',
    category: 'Operations',
    keywords: 'shipping',
  })
  assert.deepEqual(comments.comments, [{ content: 'Verify dates', resolved: false }])
  assert.match(last(requests[4]).evidence, /Monday/)
  assert.doesNotMatch(JSON.stringify(requests), /Private Reviewer|Private Author|example\.test\/document/)
  assert.equal(await page.locator('.tool-record').count(), 5)
  await page.locator('.tool-record summary').nth(3).click()
  assert.doesNotMatch(await page.locator('.tool-record').nth(3).innerText(), /Verify dates/)
  await screenshot(page, 'agent-navigation')
  await audit(page)
})

test('Agent searches a heading and a keyword in a document window, paging within matches', async t => {
  const page = await openWord(t)
  await page.evaluate(() =>
    globalThis.wordTest.setOutline(240, { 3: 'Target A', 55: 'Target B', 78: 'Target C', 112: 'Target D' }),
  )
  const requests = await start(
    page,
    [
      tool('read_document', { scope: 'document', heading: 'section 2', keyword: 'target', chunkSize: 1, chunk: 2 }),
      tool(
        'read_document',
        { scope: 'document', heading: 'section 2', keyword: 'target', chunkSize: 1, chunk: 1 },
        'first_match',
      ),
      tool('read_document', { section: 1, keyword: 'Not present' }, 'no_match'),
      'The second matching paragraph is Target C.',
    ],
    'document',
  )
  await phase(page, 'completed')
  const first = last(requests[1])
  assert.equal(first.blocks, 1)
  assert.match(first.evidence, /Target C/)
  assert.doesNotMatch(JSON.stringify(first), /Target [ABD]/)
  assert.equal(first.hasMore, true)
  assert.equal(first.nextChunk, undefined)
  assert.equal(first.nextWindow, 2)
  assert.equal(last(requests[2]).nextChunk, 2)
  assert.match(last(requests[2]).evidence, /Target B/)
  assert.equal(last(requests[3]).matches, 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
})

test('Page and heading filters find a spanning heading and navigate to its actual boundaries', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.setOutline(50)
    globalThis.wordTest.pages = { 48: [2, 3], 49: [3] }
  })
  const requests = await start(
    page,
    [
      tool('read_document', { page: 3, headingLevel: 1 }),
      tool('navigate_source', { label: 'S1', position: 'start' }),
      async () => {
        assert.equal(await page.evaluate(() => globalThis.wordTest.navigationMode), 'Start')
        return tool('read_document', { page: 2 }, 'again')
      },
      tool('navigate_source', { label: 'S1', position: 'end' }, 'end'),
      'Moved to the heading.',
    ],
    'document',
  )
  await phase(page, 'completed')
  const first = last(requests[1])
  assert.equal(first.blocks, 1)
  assert.match(first.evidence, /Section 2/)
  assert.match(first.evidence, /"pages":\[2,3\]/)
  assert.doesNotMatch(first.evidence, /Section 1|Paragraph 50/)
  assert.equal(last(requests[2]).requiresFreshRead, true)
  assert.deepEqual(
    await page.evaluate(() => [globalThis.wordTest.navigationMode, globalThis.wordTest.selectedParagraphs]),
    ['End', [48, 48]],
  )
})

test('Collapsing a selection retires its edit targets without cancelling the agent', async t => {
  const page = await openWord(t)
  const requests = await start(page, [
    tool('read_document'),
    tool('navigate_source', { label: 'S1', position: 'start' }),
    async () => {
      // Word can deliver the selection event after the navigation batch has already finished.
      await page.evaluate(() => globalThis.wordTest.notify())
      return tool('navigate_source', { label: 'S1', position: 'end' }, 'stale')
    },
    'Moved to the start.',
  ])
  await phase(page, 'completed')
  assert.equal(last(requests[2]).status, 'cursor_placed')
  assert.equal(last(requests[3]).code, 'proposal_stale')
  assert.equal(await page.evaluate(() => globalThis.wordTest.navigations), 1)
})

test('Unavailable pagination never silently reads an unfiltered document', async t => {
  const page = await openWord(t, 'NoProtection', 'OfficeOnline')
  const requests = await start(page, [tool('read_document', { page: 3 }), 'Pages unavailable.'], 'document')
  await phase(page, 'completed')
  assert.equal(last(requests[1]).code, 'pages_unavailable')
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})

test('List labels, zero-based levels and indents are visible even on a read-only selection', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  await page.evaluate(() => globalThis.wordTest.setListItem(2, 'iii.'))
  const requests = await start(page, [tool('read_document'), 'Found a nested list.'])
  await phase(page, 'completed')
  const evidence = last(requests[1]).evidence
  assert.match(evidence, /"list":\{"level":2,"label":"iii\.","type":"number"\}/)
  assert.match(evidence, /"leftIndent":108,"firstLineIndent":-18/)
})

for (const [kind, selected, calls] of [
  [
    'number',
    [0, 1, 2],
    [
      [0, 10, 0],
      [1, 10, 0],
      [2, 10, 0],
    ],
  ],
  [
    'bullet',
    [0, 2],
    [
      [0, 10, 0],
      [2, 12, 0],
    ],
  ],
])
  test('Reviewed ' + kind + ' list joins only adjacent approved paragraphs', async t => {
    const page = await openWord(t)
    await page.evaluate(() => {
      globalThis.wordTest.writable = true
      globalThis.wordTest.setParagraphs('One\rTwo\rThree')
    })
    const requests = await start(page, [
      tool('read_document'),
      payload => {
        const { targets } = JSON.parse(last(payload).planning)
        return tool('organize', { targetIds: selected.map(i => targets[i].targetId), list: kind })
      },
      execute,
      'List created.',
    ])
    await phase(page, 'waiting_review')
    assert.deepEqual(await page.evaluate(() => globalThis.wordTest.listCalls), [])
    await page.getByTestId('apply-proposal').click()
    await page.getByText('List created.', { exact: true }).waitFor()
    await phase(page, 'completed')
    assert.equal(last(requests[3]).outcome, 'completed', JSON.stringify(last(requests[3])))
    assert.deepEqual(await page.evaluate(() => globalThis.wordTest.listCalls), calls)
  })

test('Chinese paragraphs leave room for the Agent continuation on a small model', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.setOutline(16, ['Section 1', ...Array(15).fill('这是完整的段落。'.repeat(40))])
  })
  await connect(page, 'small-model', true, 8192)
  const requests = await mockChat(page, [tool('read_document', { chunkSize: 12 }), 'Some paragraphs fit.'])
  await label(page, 'Workflow').selectOption('agent')
  await label(page, 'Context scope').selectOption('document')
  await label(page, 'Message').fill('请阅读这份文件。')
  await button(page, 'Send message').click()
  await phase(page, 'completed')
  assert.equal(requests.length, 2)
  const read = last(requests[1])
  assert.ok(read.blocks > 1 && read.blocks < 12)
  assert.ok(read.coverage.includes('content_budget'))
  assert.ok(read.evidence.includes('这是完整的段落。'.repeat(40)))
  assert.equal(read.nextChunk, 2)
})

test('A keyword miss in the selection returns zero and allows another read in the same run', async t => {
  const page = await openWord(t)
  const requests = await start(page, [
    tool('read_document', { keyword: 'Friday' }),
    tool('read_document', { keyword: 'Monday' }, 'found'),
    'The schedule mentions Monday.',
  ])
  await phase(page, 'completed')
  assert.equal(last(requests[1]).matches, 0)
  assert.doesNotMatch(JSON.stringify(last(requests[1])), /Monday/)
  assert.match(last(requests[2]).evidence, /Monday/)
})

test('Large excerpts report limits separately from keyword misses and keep smaller paragraphs readable', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    const paragraphs = Array(24).fill('"'.repeat(16_000))
    paragraphs[0] = 'Short introduction'
    paragraphs[1] = 'Oversized ' + '文'.repeat(17_000)
    globalThis.wordTest.setOutline(paragraphs.length, paragraphs)
  })
  const requests = await start(
    page,
    [
      tool('read_document', { keyword: 'oversized' }),
      tool('read_document', { chunkSize: 24 }, 'shorter'),
      'The introduction fits. Some paragraphs were omitted.',
    ],
    'document',
  )
  await phase(page, 'completed')
  assert.equal(last(requests[1]).code, 'context_limit')
  assert.equal(last(requests[1]).matches, undefined)
  const read = last(requests[2])
  assert.equal(read.blocks, 1)
  assert.match(read.evidence, /Short introduction/)
  assert.ok(read.coverage.includes('content_budget'))
  assert.deepEqual(read.retryFrom, { chunkSize: 1, chunk: 1 })
})

test('A model cannot widen a selection to the entire document', async t => {
  const page = await openWord(t)
  const requests = await start(page, [tool('read_document', { scope: 'document' })])
  await phase(page, 'failed')
  assert.equal(requests.length, 1)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})

test('Narrowing a document-body read rejects a header selection before loading its text', async t => {
  const page = await openWord(t)
  await page.evaluate(() => globalThis.wordTest.setSelectionStory('Header'))
  const requests = await start(
    page,
    [tool('read_document', { scope: 'selection' }), 'The selection is outside the body.'],
    'document',
  )
  await phase(page, 'completed')
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  assert.equal(requests.length, 2)
  assert.doesNotMatch(JSON.stringify(requests), /Ship on Monday/)
})

for (const [description, protection, platform] of [
  ['Word on the web', 'NoProtection', 'OfficeOnline'],
  ['protected document', 'AllowOnlyReading', 'PC'],
  ['unknown protection', 'Unknown', 'PC'],
]) {
  test('Agent can read but cannot execute on ' + description, async t => {
    const page = await openWord(t, protection, platform)
    const requests = await start(page, [tool('read_document'), 'Read the selection.'])
    await phase(page, 'completed')
    const names = requests[0].tools.map(t => t.function.name)
    assert.ok(names.includes('read_document'))
    assert.ok(!names.includes('execute_approved'))
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
    assert.match(last(requests[1]).evidence, /Monday/)
    await page.getByTestId('agent-panel').getByRole('button').first().click()
    assert.ok(await page.getByTestId('agent-execution-mode').isDisabled())
    assert.ok(await page.getByTestId('agent-tool-execute_approved').isDisabled())
  })
}

const deleteText = payload => {
  const [target] = JSON.parse(last(payload).planning).targets
  return tool('propose_edits', {
    outputJson: JSON.stringify({
      schemaVersion: 1,
      kind: 'edit_suggestions',
      intent: 'Remove date',
      changes: [
        {
          operation: 'delete_text',
          targetId: target.targetId,
          sourceIds: [target.sourceId],
          start: 8,
          end: 14,
          original: 'Monday',
          rationale: 'Remove date',
        },
      ],
    }),
  })
}

function pictureEdits(changes) {
  return tool('propose_edits', {
    outputJson: JSON.stringify({ schemaVersion: 1, kind: 'edit_suggestions', intent: 'Edit around pictures', changes }),
  })
}

function editAroundPictures(payload) {
  const read = last(payload)
  if (!read.planning) return 'No editable targets.'
  const [target] = JSON.parse(read.planning).targets
  const { textSpans } = JSON.parse(read.evidence.split('\n')[1])
  if (!textSpans) return 'No picture boundaries.'
  return pictureEdits(
    textSpans.map(({ start, end, text }, i) => ({
      operation: 'replace_text',
      targetId: target.targetId,
      sourceIds: [target.sourceId],
      start,
      end,
      original: text,
      text: 'Part ' + (i + 1),
      rationale: 'Revise this passage',
    })),
  )
}

test('Agent edits whole selected paragraphs on both sides of a picture-only paragraph', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.setPictureSelection()
    globalThis.wordTest.writable = true
  })
  const requests = await start(page, [
    tool('read_document'),
    payload => {
      const read = last(payload)
      if (!read.planning) return 'No editable targets.'
      const { targets } = JSON.parse(read.planning)
      return pictureEdits(
        [
          [0, 'First', 'Introduction'],
          [2, 'Last', 'Conclusion'],
        ].map(([i, original, text]) => ({
          operation: 'replace_text',
          targetId: targets[i].targetId,
          sourceIds: [targets[i].sourceId],
          start: 0,
          end: original.length,
          original,
          text,
          rationale: 'Revise wording',
        })),
      )
    },
    execute,
    'Revised both paragraphs.',
  ])
  await phase(page, 'waiting_review')
  assert.deepEqual(
    JSON.parse(last(requests[1]).planning).targets.map(t => t.contentSupport),
    ['plain_text', 'unsupported', 'plain_text'],
  )
  await page.getByTestId('apply-proposal').click()
  await page.getByText('Revised both paragraphs.', { exact: true }).waitFor()
  await phase(page, 'completed')
  assert.equal(last(requests[3]).outcome, 'completed', JSON.stringify(last(requests[3])))
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Introduction\r\uFFFC\rConclusion')
})

test('A document edit confines searches to each picture boundary and restores a deleted passage', async t => {
  const page = await openWord(t)
  const original = 'abc\uFFFCabc\uFFFCabc'
  await page.evaluate(text => {
    Object.assign(globalThis.wordTest, { text, writable: true })
  }, original)
  const requests = await start(
    page,
    [
      tool('read_document'),
      payload => {
        const [target] = JSON.parse(last(payload).planning).targets
        const fields = { targetId: target.targetId, sourceIds: [target.sourceId], rationale: 'Revise wording' }
        return pictureEdits([
          { ...fields, operation: 'delete_text', start: 0, end: 3, original: 'abc' },
          { ...fields, operation: 'replace_text', start: 4, end: 5, original: 'b', text: 'XX' },
          { ...fields, operation: 'insert_text', start: 7, end: 7, original: '', text: 'Y' },
        ])
      },
      execute,
      'Revised the document.',
    ],
    'document',
  )
  await phase(page, 'waiting_review')
  await page.getByTestId('apply-proposal').click()
  await page.getByText('Revised the document.', { exact: true }).waitFor()
  await phase(page, 'completed')
  assert.equal(last(requests[3]).outcome, 'completed', JSON.stringify(last(requests[3])))
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), '\uFFFCaXXc\uFFFCaYbc')
  await button(page, 'Undo these edits if unchanged').click()
  await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
  await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), original)
})

for (const [host, marker] of [
  ['no marker', ''],
  ['object replacement character', '\uFFFC'],
  ['control character', '\u0001'],
]) {
  test('Agent preserves inline pictures between repeated passages with ' + host, async t => {
    const page = await openWord(t)
    const original = '相同🌙\uFFFC相同🌙\uFFFC末尾'
    await page.evaluate(
      ({ original, marker }) => {
        Object.assign(globalThis.wordTest, { text: original, writable: true, pictureMarker: marker })
      },
      { original, marker },
    )
    const requests = await start(
      page,
      [tool('read_document'), editAroundPictures, execute, 'Text revised.'],
      'selection',
      'auto',
    )
    await phase(page, 'waiting_review')
    const read = last(requests[1])
    assert.equal(JSON.parse(read.planning).targets[0].contentSupport, 'text_spans')
    assert.equal(JSON.parse(read.evidence.split('\n')[1]).inlinePictures, 2)
    assert.equal(await page.getByText('Text after picture 2 in this paragraph', { exact: true }).count(), 1)
    assert.doesNotMatch(JSON.stringify(requests), /private-alt|private.png|AQIDBA|rId1|w:drawing/)
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
    assert.ok(await page.getByTestId('native-tracking').isDisabled())
    await page.getByTestId('apply-proposal').click()
    await page.getByText('Text revised.', { exact: true }).waitFor()
    await phase(page, 'completed')
    assert.equal(last(requests[3]).outcome, 'completed', JSON.stringify(last(requests[3])))
    assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Part 1\uFFFCPart 2\uFFFCPart 3')
    assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes.map(w => [w.start, w.end])), [
      [10, 12],
      [5, 9],
      [0, 4],
    ])
    await button(page, 'Undo these edits if unchanged').click()
    await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
    await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
    assert.equal(await page.evaluate(() => globalThis.wordTest.text), original)
  })
}

for (const [name, setup, expected] of [
  ['missing native pictures', { missingPictures: true }, 'failed'],
  ['missing picture markup', { omitPictureMarkup: true }, 'failed'],
  ['changed picture bytes', { changePicture: 'bytes' }, 'unknown'],
  ['moved picture', { changePicture: 'position' }, 'unknown'],
]) {
  test('Agent stops at ' + name + ' without issuing a second edit', async t => {
    const page = await openWord(t)
    await page.evaluate(
      setup => Object.assign(globalThis.wordTest, { text: 'First\uFFFCLast', writable: true, ...setup }),
      setup,
    )
    const preview = setup.omitPictureMarkup
      ? tool('insert_content', { mode: 'replace', format: 'plain', text: 'Replacement' })
      : editAroundPictures
    const requests = await start(page, [tool('read_document'), preview, execute, 'Stopped editing.'])
    await phase(page, 'waiting_review')
    await page.getByTestId('apply-proposal').click()
    await page.getByText('Stopped editing.', { exact: true }).waitFor()
    await phase(page, 'completed')
    assert.equal(last(requests[3]).outcome, expected)
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), expected === 'failed' ? 0 : 1)
    assert.equal(await button(page, 'Undo these edits if unchanged').count(), 0)
  })
}

for (const [name, text, floating] of [
  ['picture alone', '\uFFFC', false],
  ['floating picture', 'First\uFFFCLast', true],
]) {
  test('Agent reports a ' + name + ' without offering a replacement target', async t => {
    const page = await openWord(t)
    await page.evaluate(({ text, floating }) => Object.assign(globalThis.wordTest, { text, floating }), {
      text,
      floating,
    })
    const requests = await start(page, [tool('read_document'), 'Picture found.'])
    await phase(page, 'completed')
    const result = last(requests[1])
    assert.match(result.evidence, /"image"/)
    assert.equal(result.planningUnavailable, 'proposal_protected')
    assert.doesNotMatch(JSON.stringify(requests), /private-alt|private.png|AQIDBA|rId1|w:drawing/)
  })
}

for (const action of ['delete', 'invisible replacement', 'markdown', 'heading', 'page break', 'cell']) {
  const reject = action === 'delete' || action === 'invisible replacement'
  test('Auto mode still reviews ' + action + ' and resumes on a single decision', async t => {
    const page = await openWord(t)
    await page.evaluate(kind => {
      const word = globalThis.wordTest
      word.writable = true
      if (kind === 'cell') word.setCell()
      if (kind === 'markdown') word.rich = true
    }, action)
    const preview = {
      delete: deleteText,
      'invisible replacement': () => tool('insert_content', { text: '\u200b', mode: 'replace', format: 'plain' }),
      markdown: () =>
        tool('insert_content', {
          text: '# Updated schedule\n\n**Ship** tomorrow.',
          mode: 'replace',
          format: 'markdown',
        }),
      heading: payload =>
        tool('organize', { targetIds: [JSON.parse(last(payload).planning).targets[0].targetId], style: 'Heading2' }),
      'page break': payload =>
        tool('organize', {
          targetIds: [JSON.parse(last(payload).planning).targets[0].targetId],
          style: 'Heading1',
          pageBreak: true,
        }),
      cell: payload =>
        tool('replace_cell', {
          targetId: last(payload).targetId,
          original: last(payload).text,
          text: 'Ship on Wednesday.',
        }),
    }
    const requests = await start(
      page,
      [tool(action === 'cell' ? 'inspect_table' : 'read_document'), preview[action], execute, 'Decision recorded.'],
      'selection',
      'auto',
    )
    await phase(page, 'waiting_review')
    assert.equal(requests.length, 3)
    assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
    assert.equal(await page.evaluate(() => globalThis.wordTest.style()), 'Normal')
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
    if (action === 'cell') {
      const cell = last(requests[1])
      assert.deepEqual([cell.row, cell.column, cell.rows, cell.columns], [1, 2, 1, 2])
      assert.doesNotMatch(JSON.stringify(requests), /Adjacent|tableFingerprint/)
    }
    if (action === 'heading') {
      await button(page, 'Preferences').click()
      await label(page, 'Appearance').selectOption('dark')
      await button(page, 'Back to conversation').click()
      await phase(page, 'waiting_review')
      assert.equal(requests.length, 3)
    }
    if (action === 'page break')
      await page
        .getByTestId('organization-properties')
        .getByText('Insert a page break at the start of this paragraph.', { exact: true })
        .waitFor()
    await screenshot(page, 'agent-' + action + '-review')
    if (reject) await button(page, 'Reject proposal').click()
    else await page.getByTestId('apply-proposal').click()
    await page.getByText('Decision recorded.', { exact: true }).waitFor()
    await phase(page, 'completed')
    await assertAgentReplyVisible(page)
    assert.equal(requests.length, 4)
    const response = last(requests[3])
    if (reject) {
      assert.equal(response.status, 'rejected')
      assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
    } else {
      assert.equal(response.outcome, 'completed', JSON.stringify(response))
      assert.equal(response.code, 'ok')
      if (action === 'heading') assert.equal(await page.evaluate(() => globalThis.wordTest.style()), 'Heading2')
      if (action === 'page break') {
        assert.equal(await page.evaluate(() => globalThis.wordTest.style()), 'Heading1')
        assert.equal(await page.evaluate(() => globalThis.wordTest.text), '\fShip on Monday.')
      }
      if (action === 'cell') assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Wednesday.')
      if (action === 'markdown')
        assert.match(await page.evaluate(() => globalThis.wordTest.insertedXml), /Updated schedule/)
    }
  })
}

for (const when of ['review', 'before', 'after']) {
  test('Stop agent cancels pending work and preserves only verified writes at ' + when, async t => {
    const page = await openWord(t)
    await page.evaluate(when => {
      globalThis.wordTest.writable = true
      globalThis.wordTest.pauseWrite = when
    }, when)
    const requests = await start(
      page,
      [
        tool('read_document'),
        tool('insert_content', { text: 'Ship on Sunday.', mode: 'replace', format: 'plain' }),
        execute,
      ],
      'selection',
      when === 'review' ? 'confirm' : 'auto',
    )
    if (when === 'review') await phase(page, 'waiting_review')
    else await page.waitForFunction(() => !!globalThis.wordTest.resumeWrite)
    try {
      await button(page, 'Stop agent').click()
      await phase(page, 'cancelled')
    } finally {
      await page.evaluate(() => globalThis.wordTest.resumeWrite?.())
    }
    const undo = button(page, 'Undo these edits if unchanged')
    if (when === 'after') {
      await undo.waitFor()
      assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Sunday.')
      await undo.click()
      await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
      await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
    } else if (when === 'before') {
      await page.locator('[data-testid="execution-status"][data-outcome="cancelled"]').waitFor()
    } else {
      assert.equal(await page.getByTestId('proposal-status').getAttribute('data-status'), 'stale')
      assert.equal(await page.getByTestId('execution-receipt').count(), 0)
    }
    assert.equal(await undo.count(), 0)
    assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), when === 'after' ? 2 : 0)
    assert.equal(requests.length, 3)
  })
}

test('Revising a proposal keeps the Agent waiting for approval of the new version', async t => {
  const page = await openWord(t)
  await page.setViewportSize({ width: 320, height: 610 })
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const requests = await start(page, [
    tool('read_document'),
    tool('insert_content', { text: 'Ship on Sunday.', mode: 'replace', format: 'plain' }),
    execute,
    'Applied the revised text.',
  ])
  await phase(page, 'waiting_review')
  const requested = last(requests[2])
  await page.getByText('Revise proposed text', { exact: true }).click()
  await label(page, 'Revise proposed text 1').fill('Ship on Saturday.')
  await button(page, 'Update preview').click()
  await page.getByTestId('proposal-replacement').filter({ hasText: 'Saturday' }).waitFor()
  await phase(page, 'waiting_review')
  assert.equal(requests.length, 3)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  await page.getByTestId('apply-proposal').click()
  await page.getByText('Applied the revised text.', { exact: true }).waitFor()
  await phase(page, 'completed')
  await assertAgentReplyVisible(page)
  await screenshot(page, 'agent-revised-receipt')
  const receipt = last(requests[3])
  assert.equal(receipt.proposalId, requested.proposalId)
  assert.equal(receipt.version, requested.version + 1)
  assert.equal(receipt.outcome, 'completed')
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Saturday.')
  assert.doesNotMatch(JSON.stringify(receipt), /Saturday/)
})

test('Scrolling back during an Agent run holds the reading position until Jump to latest', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const reply = Promise.withResolvers()
  await start(
    page,
    [
      tool('read_document'),
      tool('insert_content', { text: 'Ship on Sunday.', mode: 'replace', format: 'plain' }),
      execute,
      () => reply.promise,
    ],
    'selection',
    'auto',
  )
  const scroll = page.locator('.chat-scroll')
  try {
    await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
    await page.waitForFunction(() => {
      const element = globalThis.document.querySelector('.chat-scroll')
      return element.scrollTop > 40 && element.scrollHeight - element.clientHeight - element.scrollTop < 2
    })
    await scroll.evaluate(element => {
      element.scrollTop = 0
    })
    await button(page, 'Jump to latest').waitFor()
  } finally {
    reply.resolve('A later answer.')
  }
  await phase(page, 'completed')
  await page.getByText('A later answer.', { exact: true }).waitFor()
  assert.equal(await scroll.evaluate(element => element.scrollTop), 0)
  await button(page, 'Jump to latest').click()
  await assertAgentReplyVisible(page)
})

test('Auto mode still checks live comments and returns a failed receipt without retrying the write', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
    globalThis.wordTest.comments = true
  })
  const requests = await start(
    page,
    [
      tool('read_document'),
      tool('insert_content', { text: 'Ship on Sunday.', mode: 'replace', format: 'plain' }),
      execute,
      'Word prevented the change.',
    ],
    'selection',
    'auto',
  )
  await phase(page, 'completed')
  assert.equal(requests.length, 4)
  const receipt = last(requests[3])
  assert.equal(receipt.code, 'protected_content')
  assert.equal(receipt.outcome, 'failed')
  assert.ok(receipt.receiptId)
  assert.equal(
    requests[3].tools.some(t => t.function.name === 'execute_approved'),
    false,
  )
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
  assert.equal(await page.getByTestId('execution-status').getAttribute('data-code'), 'protected_content')
})

test('Two automatic writes use fresh targets and both receipts can be undone in reverse order', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  const changeDay = (original, text) => payload => {
    const [target] = JSON.parse(last(payload).planning).targets
    return tool(
      'propose_edits',
      {
        outputJson: JSON.stringify({
          schemaVersion: 1,
          kind: 'edit_suggestions',
          intent: 'Update schedule',
          changes: [
            {
              operation: 'replace_text',
              targetId: target.targetId,
              sourceIds: [target.sourceId],
              start: 8,
              end: 8 + original.length,
              original,
              text,
              rationale: 'Change day',
            },
          ],
        }),
      },
      'propose_' + text,
    )
  }
  const requests = await start(
    page,
    [
      tool('read_document'),
      changeDay('Monday', 'Tuesday'),
      execute,
      tool('read_document', {}, 'read_update'),
      changeDay('Tuesday', 'Friday'),
      payload => {
        const { proposalId, version, fingerprint } = last(payload)
        return tool('execute_approved', { proposalId, version, fingerprint }, 'second_write')
      },
      'Both changes applied.',
    ],
    'selection',
    'auto',
  )
  await phase(page, 'completed')
  assert.equal(requests.length, 7)
  const first = last(requests[3]),
    second = last(requests[6])
  assert.equal(first.code, 'ok')
  assert.equal(second.code, 'ok')
  assert.notEqual(first.receiptId, second.receiptId)
  assert.match(last(requests[4]).evidence, /Ship on Tuesday/)
  const text = () => page.evaluate(() => globalThis.wordTest.text)
  assert.equal(await text(), 'Ship on Friday.')
  const undo = 'Undo these edits if unchanged'
  const history = page.getByTestId('saved-edit-receipts')
  await history.locator('summary').click()
  const older = history.locator('[data-receipt-id="' + first.receiptId + '"]')
  assert.equal(await older.getByRole('button', { name: undo }).count(), 0)
  assert.match(await older.innerText(), /Undo newer edits to this paragraph first/)
  await history.locator('summary').click()
  await page.getByTestId('execution-receipt').getByRole('button', { name: undo }).click()
  await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
  await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
  assert.equal(await text(), 'Ship on Tuesday.')
  await history.locator('summary').click()
  await screenshot(page, 'agent-edit-history')
  await history.getByRole('button', { name: undo }).click()
  await page.waitForFunction(() => globalThis.wordTest.text === 'Ship on Monday.')
  await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
  assert.equal(await text(), 'Ship on Monday.')
  assert.equal(requests.length, 7)
})

test('Writing tasks keep the Agent workflow and tool summaries follow the display language', async t => {
  const page = await openWord(t)
  await connect(page, 'writer', true)
  const requests = await mockChat(page, [tool('read_document', { keyword: 'Monday' }), 'Lundi'])
  await label(page, 'Workflow').selectOption('agent')
  await label(page, 'Message').fill('Translate the matching day')
  await button(page, 'Add references and tools').click()
  await button(page, 'Writing tasks').click()
  await label(page, 'Library task').selectOption('builtin_translate')
  await label(page, 'Target language').fill('French')
  await button(page, 'Use task').click()
  assert.equal(await label(page, 'Workflow').inputValue(), 'agent')
  assert.equal(await label(page, 'Context scope').inputValue(), 'selection')
  await button(page, 'Send message').click()
  await phase(page, 'completed')
  assert.equal(requests[0].messages.at(-1).content, 'Translate the matching day')
  assert.match(requests[0].messages[0].content, /Translate into French/)
  const record = page.locator('.tool-record')
  await record.locator('summary').click()
  assert.match(await record.innerText(), /Keyword Monday/)
  assert.match(await record.innerText(), /1 block/)
  await button(page, 'Preferences').click()
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  assert.match(await record.innerText(), /关键词 Monday/)
  assert.match(await record.innerText(), /1 个内容块/)
  await page.getByTestId('agent-panel').getByRole('button').first().click()
  const select = page.getByTestId('agent-execution-mode')
  assert.equal(await select.getAttribute('aria-label'), '智能体执行方式')
  assert.deepEqual(await select.locator('option').allTextContents(), ['应用前确认', '自动应用安全编辑'])
  assert.equal(requests.length, 2)
  await screenshot(page, 'agent-zh')
  await audit(page)
})
