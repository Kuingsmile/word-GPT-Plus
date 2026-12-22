import assert from 'node:assert/strict'
import { test } from 'node:test'

import { unzipSync } from 'fflate'

import { scratchPath } from '../../scripts/scratch.mjs'
import {
  assertAgentReplyVisible,
  assertWord,
  audit,
  button,
  connect,
  label,
  mockChat,
  openWord,
  screenshot,
} from './support.mjs'

async function proposal(page, multiple = false, replacement = 'Tuesday') {
  const requests = await mockChat(page, [
    payload => {
      const text = JSON.stringify(payload.messages.at(-1).content)
      const ids = text.match(/(?:source|target)_[0-9a-f]+/g) ?? []
      const change = {
        targetId: ids.find(v => v.startsWith('target_')),
        sourceIds: [ids.find(v => v.startsWith('source_'))],
        start: 8,
        end: 14,
        original: 'Monday',
        operation: 'replace_text',
        text: replacement,
        rationale: 'Revised schedule',
      }
      return JSON.stringify({
        schemaVersion: 1,
        kind: 'edit_suggestions',
        intent: 'Reschedule',
        changes: multiple
          ? [change, { ...change, start: 0, end: 4, original: 'Ship', text: 'Depart', rationale: 'Clearer verb' }]
          : [change],
      })
    },
  ])
  return requests
}

test('Selection proposals are shown as a diff and require one explicit approval', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await proposal(page)
  await button(page, 'Improve selection').click()
  assert.equal(await label(page, 'Workflow').inputValue(), 'propose')
  await button(page, 'Send message').click()
  await assertWord(page, '.proposal-preview')
  assert.equal(requests.length, 1)
  await page.getByTestId('proposal-original').waitFor()
  assert.match(await page.getByTestId('proposal-original').innerText(), /Monday/)
  assert.match(await page.getByTestId('proposal-replacement').innerText(), /Tuesday/)
  assert.equal(await page.getByRole('checkbox', { name: /Allow document edits/ }).count(), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
  await button(page, 'Show chat').waitFor()
  assert.ok(await label(page, 'Message').isHidden())
  await screenshot(page, 'word-review')
  await audit(page)
  await button(page, 'Actions').click()
  assert.ok(await page.getByTestId('apply-proposal').isEnabled())
  await page.getByText('Revise proposed text', { exact: true }).click()
  await label(page, 'Revise proposed text 1').fill('Wednesday')
  assert.ok(await page.getByTestId('apply-proposal').isDisabled())
  await button(page, 'Discard revision').click()
  assert.equal(await label(page, 'Revise proposed text 1').inputValue(), 'Tuesday')
  await label(page, 'Revise proposed text 1').fill('Thursday')
  await button(page, 'Update preview').click()
  await page.getByTestId('proposal-replacement').filter({ hasText: 'Thursday' }).waitFor()
  await button(page, 'Show chat').click()
  assert.ok(await label(page, 'Message').isVisible())
  await button(page, 'Review edits').click()
  await button(page, 'Reject proposal').click()
  await label(page, 'Message').waitFor()
  assert.equal(await page.getByTestId('apply-proposal').count(), 0)
  assert.equal(await page.getByTestId('proposal-status').getAttribute('data-status'), 'rejected')
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
  assert.equal(requests.length, 1)
})

test('Review navigation, selective approval and revalidation work in a narrow Word pane', async t => {
  const page = await openWord(t)
  await connect(page)
  await proposal(page, true)
  await button(page, 'Improve selection').click()
  await button(page, 'Send message').click()
  await assertWord(page, '.proposal-preview')
  await page.setViewportSize({ width: 300, height: 540 })
  await label(page, 'Jump to change').selectOption('1')
  assert.equal(await page.evaluate(() => globalThis.document.activeElement.getAttribute('aria-label')), 'Change 2')
  await screenshot(page, 'word-multiple')
  assert.ok(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth))
  await button(page, 'Deselect all').click()
  await page.getByTestId('selected-count').filter({ hasText: '0 of 2' }).waitFor()
  assert.ok(await page.getByTestId('apply-proposal').isDisabled())
  await label(page, 'Include change 2').check()
  await page.getByTestId('selected-count').filter({ hasText: '1 of 2' }).waitFor()
  await button(page, 'Approve and apply selected changes').waitFor()
  await button(page, 'Select all').click()
  await page.getByTestId('selected-count').filter({ hasText: '2 of 2' }).waitFor()
  await page.evaluate(() => {
    globalThis.wordTest.moved = true
    globalThis.wordTest.notify()
  })
  await page.locator('[data-testid="proposal-status"][data-status="stale"]').waitFor()
  assert.ok(await page.getByTestId('apply-proposal').isDisabled())
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
})

export async function editableSelection(page, options = {}, replacement) {
  await page.evaluate(values => Object.assign(globalThis.wordTest, { writable: true }, values), options)
  const requests = await proposal(page, false, replacement)
  await button(page, 'Improve selection').click()
  await button(page, 'Send message').click()
  await page.getByTestId('proposal-preview').waitFor()
  return requests
}

export async function applyOnce(page, expected = 'completed', code = 'ok') {
  await page.getByTestId('apply-proposal').click()
  const status = page.locator('[data-testid="execution-status"]:not([data-outcome="planned"])')
  await status.waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.unexpected), [])
  assert.equal(await status.getAttribute('data-code'), code)
  assert.equal(await status.getAttribute('data-outcome'), expected)
}

test('Approved Word text changes run once, produce an inert receipt and support one live restoration', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await editableSelection(page)
  await applyOnce(page)
  const restore = button(page, 'Undo these edits if unchanged')
  await restore.waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Tuesday.')
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [{ start: 8, end: 14, text: 'Tuesday' }])
  await screenshot(page, 'word-applied')
  await restore.click()
  await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
  await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 2)
  assert.equal(await restore.count(), 0)
  assert.equal(requests.length, 1)
  await page.reload()
  await button(page, 'Send message').waitFor()
  await button(page, 'Chat history').click()
  await page.locator('.history-item').first().click()
  await page.getByTestId('saved-edit-receipts').waitFor()
  assert.equal(await page.getByTestId('apply-proposal').count(), 0)
  assert.equal(await restore.count(), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
})

test('Word comments added after review prevent any mutation', async t => {
  const page = await openWord(t)
  await connect(page)
  await editableSelection(page)
  await page.evaluate(() => {
    globalThis.wordTest.comments = true
  })
  await applyOnce(page, 'failed', 'protected_content')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
  assert.equal(await button(page, 'Undo these edits if unchanged').count(), 0)
})

test('Word sync rejection after dispatch is classified by readback and never retried', async t => {
  const page = await openWord(t)
  await connect(page)
  await editableSelection(page, { failAfterWrite: true })
  await applyOnce(page, 'completed', 'sync_failed')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Tuesday.')
  assert.equal(await button(page, 'Undo these edits if unchanged').count(), 0)
})

test('Word restoration never overwrites intervening edits', async t => {
  const page = await openWord(t)
  await connect(page)
  await editableSelection(page)
  await applyOnce(page)
  const restore = button(page, 'Undo these edits if unchanged')
  await restore.waitFor()
  await page.evaluate(() => {
    globalThis.wordTest.text = 'An intervening edit.'
  })
  await restore.click()
  await page.locator('[data-testid="execution-status"][data-code="stale_target"]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'An intervening edit.')
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
  assert.equal(await restore.count(), 0)
})

test('Word releases old edit handles across 18 consecutive chat sessions', async t => {
  const page = await openWord(t)
  await connect(page)
  for (let i = 0; i < 18; i++) {
    if (i) await button(page, 'New chat').click()
    await editableSelection(page, { text: 'Ship on Monday.' })
    await applyOnce(page)
    await button(page, 'Undo these edits if unchanged').waitFor()
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), i + 1)
  }
  await button(page, 'New chat').click()
  await button(page, 'Improve selection').waitFor()
  await page.waitForFunction(() => globalThis.wordTest.tracked === 0)
})

test('Draft placement stays local and the exact revised text reaches Word only after approval', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  await connect(page)
  const requests = await mockChat(page, ['Original draft'])
  await label(page, 'Workflow').selectOption('draft')
  await label(page, 'Message').fill('Write one sentence')
  await button(page, 'Send message').click()
  await label(page, 'Edit draft').fill('Send on Friday.')
  const placement = label(page, 'Placement for this draft')
  assert.equal(await placement.inputValue(), 'replace')
  await placement.selectOption('none')
  assert.equal(await button(page, 'Review draft insertion').count(), 0)
  await placement.selectOption('append')
  await screenshot(page, 'word-draft')
  await audit(page)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  await button(page, 'Review draft insertion').click()
  await page.getByTestId('proposal-preview').waitFor()
  await page.getByTestId('review-insertion-mode').filter({ hasText: 'Append to selection' }).waitFor()
  assert.match(await page.getByTestId('proposal-replacement').innerText(), /Send on Friday\./)
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  await applyOnce(page)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.Send on Friday.')
  assert.equal(requests.length, 1)
  assert.doesNotMatch(JSON.stringify(requests), /Friday|Ship on Monday/)
  await button(page, 'Preferences').click()
  assert.equal(await label(page, 'Insertion preference').inputValue(), 'replace')
})

test('Markdown drafts preview formatting, reject remote images and can be exported without contacting Word', async t => {
  const page = await openWord(t)
  await connect(page)
  const requests = await mockChat(page, ['# Report\n\n**Milestone**'])
  await label(page, 'Workflow').selectOption('draft')
  await label(page, 'Message').fill('Draft a report')
  await button(page, 'Send message').click()
  await label(page, 'Draft content format').selectOption('markdown')
  await page.getByTestId('new-content-preview').locator('.content-bold').filter({ hasText: 'Milestone' }).waitFor()
  await button(page, 'Close draft').click()
  await button(page, 'Resume draft').click()
  assert.equal(await label(page, 'Draft content format').inputValue(), 'markdown')
  const pending = page.waitForEvent('download')
  await button(page, 'Export draft text').click()
  const download = await pending
  assert.equal(download.suggestedFilename(), 'draft.md')
  const stream = await download.createReadStream()
  let content = ''
  for await (const chunk of stream) content += chunk.toString()
  assert.equal(content, '# Report\n\n**Milestone**')
  await label(page, 'Edit draft').fill('![Hidden](https://example.com/ignore.png)')
  await page.getByTestId('content-limitation').waitFor()
  assert.ok(await button(page, 'Download DOCX').isDisabled())
  assert.ok(await button(page, 'Review draft insertion').isDisabled())
  assert.equal(await page.getByTestId('draft-insertion').locator('img').count(), 0)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  assert.equal(requests.length, 1)
})

test('Long text can be inserted and drafts beyond the live block limit can still be downloaded', async t => {
  const page = await openWord(t)
  await connect(page)
  await mockChat(page, ['Short'])
  await label(page, 'Workflow').selectOption('draft')
  await label(page, 'Message').fill('Make a draft.')
  await button(page, 'Send message').click()
  await label(page, 'Edit draft').fill('A'.repeat(8191) + '🌍\nNotes & 中文')
  assert.ok(await button(page, 'Review draft insertion').isEnabled())
  await label(page, 'Edit draft').fill('A'.repeat(8191) + '🌍\nNotes & 中文' + '\nLine'.repeat(256))
  await page.getByText(/too long to insert at once/).waitFor()
  assert.ok(await button(page, 'Review draft insertion').isDisabled())
  const pending = page.waitForEvent('download')
  await button(page, 'Download DOCX').click()
  const download = await pending
  const chunks = []
  for await (const bytes of await download.createReadStream()) chunks.push(bytes)
  const xml = Buffer.from(unzipSync(Buffer.concat(chunks))['word/document.xml']).toString()
  assert.match(xml, /🌍.*Notes &amp; 中文/)
  assert.doesNotMatch(xml, /�/)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})

test('Word downloads include the reviewed draft, styles, lists and tables even on a read-only host', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  await connect(page)
  const requests = await mockChat(page, ['Original response'])
  await label(page, 'Workflow').selectOption('draft')
  await label(page, 'Message').fill('Plan a review.')
  await button(page, 'Send message').click()
  await label(page, 'Edit draft').fill(
    [
      '# Editorial review plan',
      'Send the revised brief to the editorial team by **Thursday**. Confirm the release date once both reviewers have signed off.',
      '## What to check',
      '- Confirm the figures against the source workbook.\n- Check that the chart labels match the text.',
      '## Review schedule',
      '| Task | Owner | Hours |\n|---|---|---|\n| Copy edit | Alex | 3 |\n| Figures & charts | Lin | 2 |',
      'Use the [review guide](https://example.com/review?a=1&b=2) for the final check.',
    ].join('\n\n'),
  )
  await label(page, 'Draft content format').selectOption('markdown')
  const preview = page.getByTestId('new-content-preview')
  await preview.locator('table').waitFor()
  await screenshot(page, 'draft-download')
  const format = await label(page, 'Draft content format').boundingBox()
  assert.ok(
    format.y > 50 && format.y + format.height < 540,
    'The added preview must not move the editor outside the viewport',
  )
  assert.equal(await button(page, 'Jump to latest').count(), 0)
  assert.equal(await preview.getByRole('columnheader').count(), 3)
  assert.equal(await preview.getByRole('heading', { level: 2 }).count(), 2)
  assert.deepEqual(await preview.locator('.content-marker').allTextContents(), ['•', '•'])
  assert.equal(await preview.locator('a').count(), 0)
  assert.equal(await preview.locator('.preview-links bdi').textContent(), 'https://example.com/review?a=1&b=2')
  await preview.evaluate(node => node.scrollIntoView({ block: 'start' }))
  await screenshot(page, 'draft-preview')
  await audit(page)
  const pending = page.waitForEvent('download')
  await button(page, 'Download DOCX').click()
  const download = await pending
  assert.equal(download.suggestedFilename(), 'draft.docx')
  if (process.env.WORD_GPT_SCRATCH) await download.saveAs(scratchPath('downloads', 'draft.docx'))
  const chunks = []
  for await (const bytes of await download.createReadStream()) chunks.push(bytes)
  const zipped = Buffer.concat(chunks)
  const files = unzipSync(zipped)
  const read = path => Buffer.from(files[path]).toString()
  assert.match(read('word/document.xml'), /Figures &amp; charts/)
  assert.doesNotMatch(read('word/document.xml'), /Original response|Plan a review/)
  assert.match(read('word/document.xml'), /<w:tblHeader\/>/)
  assert.match(read('word/styles.xml'), /Heading1/)
  assert.match(read('word/numbering.xml'), /bullet/)
  assert.match(read('word/_rels/document.xml.rels'), /review\?a=1&amp;b=2/)
  assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  assert.equal(requests.length, 1)
  await button(page, 'Close draft').click()
  await button(page, 'Add references and tools').click()
  await button(page, 'Reference sources').click()
  await page.getByTestId('source-panel').locator('input[type="file"]').setInputFiles({
    name: 'draft.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: zipped,
  })
  const imported = await label(page, 'File excerpt').inputValue()
  assert.match(imported, /Editorial review plan[\s\S]*Figures & charts[\s\S]*review guide/)
  assert.doesNotMatch(imported, /a=1|Original response/)
  assert.equal(requests.length, 1)
})

test('A narrow draft shows continued numbering, nested bullets and inert links inside a wide table', async t => {
  const page = await openWord(t)
  await connect(page)
  await page.setViewportSize({ width: 280, height: 660 })
  await mockChat(page, [
    '# Priorities\n\n3. First\n   - Detail\n4. Last\n\n> A note\n\n| Id | Title | Author | Status | Year |\n|---|---|---|---|---|\n| 1 | [Guide](https://example.org) | Amy | Draft | 2026 |',
  ])
  await label(page, 'Workflow').selectOption('draft')
  await label(page, 'Message').fill('List priorities')
  await button(page, 'Send message').click()
  await label(page, 'Draft content format').selectOption('markdown')
  const preview = page.getByTestId('new-content-preview')
  await preview.locator('table').waitFor()
  await preview.evaluate(node => node.scrollIntoView({ block: 'start' }))
  assert.deepEqual(await preview.locator('.content-marker').allTextContents(), ['3.', '•', '4.'])
  assert.equal(await preview.locator('.preview-links bdi').textContent(), 'https://example.org')
  assert.equal(await preview.locator('[data-style="Quote"]').textContent(), 'A note')
  assert.ok(await preview.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  const table = preview.locator('.preview-table')
  assert.ok(await table.evaluate(el => el.scrollWidth > el.clientWidth))
  await table.focus()
  await table.press('ArrowRight')
  await page.waitForFunction(() => globalThis.document.activeElement.scrollLeft > 0)
  await screenshot(page, 'draft-table-narrow')
  await audit(page)
})

for (const mode of ['confirm', 'auto'])
  test(
    'Agent ' + mode + ' applies the exact plan, records a receipt and reads the changed text without a second pause',
    async t => {
      const page = await openWord(t)
      await page.evaluate(() => {
        globalThis.wordTest.writable = true
      })
      await connect(page, 'agent-with-tools', true, mode === 'auto' ? 8192 : 32768)
      const invoke = (name, args = {}) => ({ tools: [{ name, args, id: 'call_' + name }] })
      const result = payload => JSON.parse(payload.messages.at(-1).content).result
      const requests = await mockChat(page, [
        invoke('read_document'),
        payload => {
          const [target] = JSON.parse(result(payload).planning).targets
          return invoke('propose_edits', {
            outputJson: JSON.stringify({
              schemaVersion: 1,
              kind: 'edit_suggestions',
              intent: 'Update the schedule',
              changes: [
                {
                  operation: 'replace_text',
                  targetId: target.targetId,
                  sourceIds: [target.sourceId],
                  start: 8,
                  end: 14,
                  original: 'Monday',
                  text: 'Tuesday',
                  rationale: 'Move shipping by one day',
                },
              ],
            }),
          })
        },
        payload => {
          const { proposalId, version, fingerprint } = result(payload)
          return invoke('execute_approved', { proposalId, version, fingerprint })
        },
        { tools: [{ name: 'read_document', args: {}, id: 'call_read_after' }] },
        'Applied and verified.',
      ])
      await label(page, 'Workflow').selectOption('agent')
      const control = page.getByTestId('agent-execution-mode')
      assert.equal(await control.inputValue(), 'confirm')
      assert.ok(await control.isEnabled())
      if (mode === 'auto') await control.selectOption('auto')
      for (const name of ['read_document', 'propose_edits', 'execute_approved']) {
        assert.ok(await page.getByTestId('agent-tool-' + name).isChecked())
      }
      await screenshot(page, 'agent-' + mode)
      await label(page, 'Message').fill('Change Monday to Tuesday.')
      await button(page, 'Send message').click()
      if (mode === 'confirm') {
        await page.locator('[data-testid="agent-status"][data-phase="waiting_review"]').waitFor()
        assert.equal(requests.length, 3)
        assert.match(JSON.stringify(requests[0].messages), /propose_edits.outputJson.*edit_suggestions/)
        assert.deepEqual(await page.evaluate(() => globalThis.wordTest.writes), [])
        await page.getByTestId('proposal-replacement').filter({ hasText: 'Tuesday' }).waitFor()
        assert.ok(await page.getByTestId('apply-proposal').isEnabled())
        await applyOnce(page)
      }
      await page.getByText('Applied and verified.', { exact: true }).waitFor()
      assert.equal(await page.getByTestId('agent-status').getAttribute('data-phase'), 'completed')
      assert.equal(await button(page, 'Continue agent').count(), 0)
      assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Tuesday.')
      assert.equal(requests.length, 5)
      assert.equal(result(requests[3]).outcome, 'completed')
      assert.ok(result(requests[3]).receiptId)
      assert.ok(result(requests[3]).requiresFreshRead)
      assert.match(result(requests[4]).evidence, /Ship on Tuesday/)
      assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
      const reply = page.getByText('Applied and verified.', { exact: true })
      await assertAgentReplyVisible(page)
      assert.equal(await reply.count(), 1)
      await screenshot(page, 'agent-' + mode + '-receipt')
      await button(page, 'Undo these edits if unchanged').click()
      await page.getByTestId('execution-receipt').filter({ hasText: 'Restoration' }).waitFor()
      await page.locator('[data-testid="execution-status"][data-outcome="completed"]').waitFor()
      assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday.')
      assert.equal(requests.length, 5)
    },
  )
const imageDraft =
  '![1px](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=)'
const tableDraft = '# Team report\n\n| Team | Status |\n| --- | --- |\n| Blue | Ready |'
for (const [name, corrupt = '', image = false, endTable = false] of [
  ['accepts native paragraph and table defaults'],
  ['detects a different heading level', 'heading'],
  ['detects a changed table width', 'table'],
  ['detects a text replacement', 'text'],
  ['detects a changed list alignment', 'list'],
  ['verifies a final inline image', '', true],
  ['rejects different image data', 'image', true],
  ['accepts the closing paragraph after a table', '', false, true],
  ['rejects extra text after a terminal table', 'trailing', false, true],
]) {
  test('Native formatting ' + name, async t => {
    const page = await openWord(t)
    await page.evaluate(
      options => Object.assign(globalThis.wordTest, { writable: true, rich: true, volatileIds: true, ...options }),
      { omitLastStyle: !image && !endTable, corrupt, image, endTable },
    )
    await connect(page)
    const requests = await mockChat(page, [
      image ? imageDraft : endTable ? tableDraft : tableDraft + '\n\n- Review\n- Deliver',
    ])
    await label(page, 'Workflow').selectOption('draft')
    await label(page, 'Message').fill('Make a report')
    await button(page, 'Send message').click()
    await label(page, 'Draft content format').selectOption('markdown')
    await button(page, 'Review draft insertion').click()
    await page.getByTestId('proposal-preview').waitFor()
    await applyOnce(page, corrupt ? 'unknown' : 'completed', corrupt ? 'postcondition_failed' : 'ok')
    assert.equal(await page.evaluate(() => !!globalThis.wordTest.readMark), !endTable)
    assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 1)
    assert.equal(requests.length, 1)
  })
}
test('Local drafts open and download without a provider, Word read or chat history entry', async t => {
  const page = await openWord(t, 'AllowOnlyReading')
  await label(page, 'Message').fill('Keep this message')
  await button(page, 'Add references and tools').click()
  await button(page, 'Local draft').click()
  const editor = label(page, 'Edit draft')
  await editor.waitFor()
  await page.waitForFunction(() => globalThis.document.activeElement?.matches('[data-testid="draft-text"]'))
  assert.ok(await button(page, 'Download DOCX').isDisabled())
  assert.ok(!(await label(page, 'Message').isVisible()))
  await editor.fill('# A local document\n\nPrivate **notes**')
  await label(page, 'Draft content format').selectOption('markdown')
  await screenshot(page, 'local-draft')
  const pending = page.waitForEvent('download')
  await button(page, 'Download DOCX').click()
  const chunks = []
  for await (const bytes of await (await pending).createReadStream()) chunks.push(bytes)
  const xml = Buffer.from(unzipSync(Buffer.concat(chunks))['word/document.xml']).toString()
  assert.match(xml, /Heading1.*A local document.*Private.*notes/)
  assert.doesNotMatch(xml, /Keep this message/)
  await button(page, 'Back to conversation').click()
  assert.equal(await label(page, 'Message').inputValue(), 'Keep this message')
  await button(page, 'Chat history').click()
  assert.equal(await page.locator('.history-item').count(), 0)
  await page.keyboard.press('Escape')
  await button(page, 'Add references and tools').click()
  await button(page, 'Resume local draft').click()
  assert.equal(await editor.inputValue(), '# A local document\n\nPrivate **notes**')
  assert.equal(await label(page, 'Draft content format').inputValue(), 'markdown')
  await audit(page)
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  await page.reload()
  await button(page, 'Connect model').waitFor()
  await button(page, 'Add references and tools').click()
  await button(page, 'Local draft').waitFor()
})
test('Local drafts start a Word review only on request and keep placement during first use', async t => {
  const page = await openWord(t)
  await page.evaluate(() => {
    globalThis.wordTest.writable = true
  })
  await button(page, 'Add references and tools').click()
  await button(page, 'Local draft').click()
  await label(page, 'Edit draft').fill(' For review.')
  await label(page, 'Placement for this draft').selectOption('append')
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
  await button(page, 'Review draft insertion').click()
  await page.getByTestId('proposal-preview').waitFor()
  await page.getByTestId('review-insertion-mode').filter({ hasText: 'Append to selection' }).waitFor()
  assert.equal(await page.evaluate(() => globalThis.wordTest.writes.length), 0)
  await applyOnce(page)
  assert.equal(await page.evaluate(() => globalThis.wordTest.text), 'Ship on Monday. For review.')
  assert.equal(await label(page, 'Edit draft').inputValue(), ' For review.')
  await button(page, 'Back to conversation').click()
  await button(page, 'Connect model').waitFor()
})

test('Oversized pastes leave the selected message or local draft intact, with room for whole CRLF lines and emoji', async t => {
  const page = await openWord(t)
  const paste = (field, data, start, end) =>
    field.evaluate(
      (element, { data, start, end }) => {
        element.setSelectionRange(start, end)
        const clipboardData = new globalThis.DataTransfer()
        clipboardData.setData('text/plain', data)
        return element.dispatchEvent(
          new globalThis.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        )
      },
      { data, start, end },
    )
  const warning = page.getByTestId('paste-warning')
  const message = label(page, 'Message')
  await message.fill('A🌙')
  assert.equal(await paste(message, 'a'.repeat(32768), 1, 3), false)
  assert.equal(await message.inputValue(), 'A🌙')
  assert.deepEqual(await message.evaluate(element => [element.selectionStart, element.selectionEnd]), [1, 3])
  assert.match(await warning.innerText(), /32767/)
  assert.equal(await paste(message, 'a'.repeat(32766) + '\r\n', 1, 3), true)
  await warning.waitFor({ state: 'hidden' })
  await button(page, 'Add references and tools').click()
  await button(page, 'Local draft').click()
  const editor = label(page, 'Edit draft')
  await editor.fill('A🌙')
  assert.equal(await paste(editor, 'b'.repeat(32764) + '🍏', 0, 0), false)
  assert.match(await warning.innerText(), /32765/)
  await button(page, 'Dismiss paste warning').click()
  await warning.waitFor({ state: 'hidden' })
  assert.equal(await paste(editor, 'b'.repeat(32768), 0, 3), true)
  assert.equal(await editor.inputValue(), 'A🌙')
  assert.equal(await page.evaluate(() => globalThis.wordTest.reads), 0)
})
