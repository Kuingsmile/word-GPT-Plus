import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ProductionStructuralWordPort } from '../packages/office/src/document-context.ts'
import { answer, transport, workspace } from './fixtures.mjs'

const edit = { kind: 'insert_content', text: 'Revised text', mode: 'replace' }

function host(t, mode = 'TrackMineOnly') {
  const writes = []
  const selection = {
    insertText(text, location) {
      writes.push({ text, location })
    },
    insertOoxml(xml, location) {
      writes.push({ xml, location })
    },
    getOoxml() {
      assert.fail('Inserting a reply should not require an OOXML readback')
    },
  }
  const document = { getSelection: () => selection, changeTrackingMode: mode, load() {} }
  const context = { document, async sync() {} }
  globalThis.Office = { context: { document: { mode: 'ReadWrite' } }, DocumentMode: { ReadOnly: 'ReadOnly' } }
  globalThis.Word = { run: async fn => fn(context) }
  t.after(() => {
    delete globalThis.Word
    delete globalThis.Office
  })
  const port = new ProductionStructuralWordPort(async work => work())
  return { writes, context, document, port }
}

for (const mode of ['Off', 'TrackAll', 'TrackMineOnly'])
  test('Direct text and Markdown insertion leave Word tracking set to ' + mode, async t => {
    const { port, document, writes } = host(t, mode)
    const { pane } = await workspace(t)
    pane.setDocumentPort(port)
    await pane.edits.insert(edit)
    await pane.edits.insert({ ...edit, format: 'markdown', text: '## A heading\n\n**Important**' })
    assert.equal(writes.length, 2)
    assert.deepEqual(writes[0], { text: edit.text, location: 'Replace' })
    assert.match(writes[1].xml, /Heading2/)
    assert.match(writes[1].xml, /Important/)
    assert.equal(pane.edits.receipt.outcome, 'completed')
    assert.equal(document.changeTrackingMode, mode)
  })

test('A read-only document identifies the permission error before writing', async t => {
  const { port, writes } = host(t)
  const { pane } = await workspace(t)
  pane.setDocumentPort(port)
  globalThis.Office.context.document.mode = 'ReadOnly'
  await pane.edits.insert(edit)
  assert.equal(pane.edits.receipt.code, 'permission_denied')
  assert.equal(pane.edits.receipt.outcome, 'failed')
  assert.deepEqual(writes, [])
})

for (const mode of ['Off', 'TrackMineOnly', 'TrackAll'])
  test('Opt-in tracking sets TrackAll only for the write, then restores ' + mode, async t => {
    const { document, port, context, writes } = host(t, mode)
    const seen = []
    context.sync = async () => seen.push(document.changeTrackingMode)
    const options = { trackChanges: true, notice: assert.fail }
    await port.apply(edit, { aborted: false }, options)
    assert.equal(document.changeTrackingMode, mode)
    assert.equal(writes.length, 1)
    assert.deepEqual(
      seen,
      mode === 'TrackAll' ? ['TrackAll', 'TrackAll'] : [mode, 'TrackAll', 'TrackAll', 'TrackAll', mode],
    )
  })

test('Tracking cleanup survives cancellation and a lost sync without replaying the write', async t => {
  const { document, port, context, writes } = host(t, 'Off')
  const controller = new AbortController()
  let syncs = 0
  context.sync = async () => {
    if (++syncs === 3) {
      controller.abort()
      throw Object.assign(new Error('lost'), { code: 'GeneralException' })
    }
  }
  await assert.rejects(port.apply(edit, controller.signal, { trackChanges: true, notice: assert.fail }), {
    code: 'sync_failed',
    dispatched: true,
  })
  assert.equal(document.changeTrackingMode, 'Off')
  assert.equal(writes.length, 1)
  assert.equal(syncs, 5)
})

test('Tracking fallback and cleanup warnings never cause an edit to be dispatched twice', async t => {
  const { document, port, context, writes } = host(t, 'Off')
  const warnings = []
  const options = { trackChanges: true, notice: status => warnings.push(status) }
  delete document.changeTrackingMode
  await port.apply(edit, { aborted: false }, options)
  document.changeTrackingMode = 'Off'
  let syncs = 0
  context.sync = async () => {
    if (++syncs === 4) throw new Error('closed')
  }
  await port.apply(edit, { aborted: false }, options)
  assert.deepEqual(warnings, ['unsupported', 'restore_failed'])
  assert.equal(writes.length, 2)
})

test('A failed Word sync records the Office code and never automatically replays a dispatched write', async t => {
  const { port, writes, context } = host(t)
  context.sync = async () => {
    throw Object.assign(new Error('Document contents'), { code: 'GeneralException' })
  }
  const { pane, repo } = await workspace(t)
  await repo.newChat()
  pane.setDocumentPort(port)
  await pane.edits.insert(edit)
  const receipt = repo.data.operations[0]
  assert.equal(receipt.outcome, 'unknown')
  assert.equal(receipt.officeCode, 'GeneralException')
  assert.doesNotMatch(repo.exportData(), /Document contents|Revised text/)
  await pane.newChat()
  await pane.reopen(receipt.conversationId)
  assert.equal(writes.length, 1)
})

test('Stop while Word finishes the final sync keeps a successful result and prevents duplicate actions', async t => {
  const { port, writes, context } = host(t)
  const started = Promise.withResolvers(),
    finish = Promise.withResolvers()
  context.sync = async () => {
    started.resolve()
    await finish.promise
  }
  const { pane } = await workspace(t)
  pane.setDocumentPort(port)
  const applying = pane.edits.insert(edit)
  await started.promise
  await assert.rejects(pane.edits.insert(edit), /run_active/)
  pane.stop()
  finish.resolve()
  await applying
  assert.equal(writes.length, 1)
  assert.equal(pane.edits.receipt.outcome, 'completed')
})

test('A storage failure cannot turn a synced Word edit into a failed edit', async t => {
  const { port, writes } = host(t)
  const { pane, repo } = await workspace(t, {
    async commit(data) {
      if (data.operations.length) throw new DOMException('Full', 'QuotaExceededError')
    },
  })
  pane.setTransport(transport(answer(edit.text)))
  await pane.send('Write', 'ask')
  pane.setDocumentPort(port)
  await pane.edits.insert(edit)
  assert.equal(repo.mode, 'blocked')
  assert.equal(pane.edits.receipt.outcome, 'completed')
  assert.equal(writes.length, 1)
})
