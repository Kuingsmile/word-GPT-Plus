import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ExecutionFailure } from '../packages/core/src/edit-execution.ts'
import { readFullText } from '../packages/office/src/full-text.ts'
import { answer, messages, transport, word, workspace } from './fixtures.mjs'

test('The body and selection load together with no paragraph window or byte cutoff', async () => {
  const loaded = []
  const body = Array.from({ length: 3000 }, (_, i) => `¶${i} 中文🍃` + 'x'.repeat(200)).join('\r\n')
  const range = text => ({
    text,
    load(key) {
      loaded.push(key)
    },
  })
  const host = {
    body: {
      getRange(mode) {
        assert.equal(mode, 'Content')
        return range(body)
      },
    },
    getSelection() {
      return range('中文🍃')
    },
  }
  let syncs = 0
  assert.deepEqual(
    await readFullText(host, async () => {
      syncs++
      assert.deepEqual(loaded, ['text', 'text'])
    }),
    { body, selection: '中文🍃' },
  )
  assert.equal(syncs, 1)
})

for (const workflow of ['ask', 'agent'])
  test(workflow + ' automatically reads the current Word text and attaches all selected references', async t => {
    const { pane, repo } = await workspace(t)
    const model = transport(answer('One'), answer('Two'), answer('Three'))
    pane.setTransport(model)
    let reads = 0
    const body = 'long text '.repeat(100000) + 'last paragraph'
    pane.setDocumentPort(
      word({
        async readContext() {
          return ++reads === 1 ? { body, selection: 'selection one' } : { body: 'new body', selection: '' }
        },
      }),
    )
    for (let i = 1; i <= 6; i++)
      pane.sources.paste('Source ' + i, 'reference ' + i + ' ' + 'z'.repeat(8500), i === 6 ? 'file' : 'pasted')
    assert.equal(pane.sources.selected.length, 6)
    await pane.send('Read this', workflow)
    assert.equal(reads, 1)
    const attachment = messages(model.calls[0]).at(-1)
    assert.ok(model.calls[0].conversation.instructions.includes(body))
    assert.ok(!attachment.includes(body))
    assert.match(attachment, /Current selection\nselection one/)
    assert.ok(attachment.includes('[S6] Source 6\nreference 6 ' + 'z'.repeat(8500)))
    assert.equal(pane.chatView.contexts[0].sources.length, 6)
    assert.equal(model.calls[0].tools.length > 0, workflow === 'agent')
    pane.sources.clear()
    await pane.send('Read again', workflow)
    assert.deepEqual(messages(model.calls[1]), ['Read this', 'One', 'Read again'])
    assert.match(model.calls[1].conversation.instructions, /new body/)
    pane.context.includeDocument = false
    await pane.send('Plain message', workflow)
    assert.equal(reads, 2)
    assert.deepEqual(messages(model.calls[2]), ['Read this', 'One', 'Read again', 'Two', 'Plain message'])
    assert.doesNotMatch(model.calls[2].conversation.instructions, /Current Word document/)
    assert.doesNotMatch(repo.exportData(), /selection one|long text|reference 6|new body/)
  })

test('A whitespace selection is distinct from an empty cursor for formatting requests', async t => {
  const { pane } = await workspace(t)
  const model = transport(answer())
  pane.setTransport(model)
  pane.setDocumentPort(
    word({
      async readContext() {
        return { body: 'Intro\r\n\tEnd', selection: '\r\n\t' }
      },
    }),
  )
  await pane.send('Explain the selected spacing', 'ask')
  assert.equal(messages(model.calls[0]).at(-1), 'Current selection\n\r\n\t')
  assert.ok(model.calls[0].conversation.instructions.endsWith('<document>\nIntro\r\n\tEnd\n</document>'))
})

test('An empty document allows chat and a read failure reports the Office code without contacting a provider', async t => {
  const { pane } = await workspace(t)
  const model = transport(answer())
  pane.setTransport(model)
  const port = word({
    async readContext() {
      throw new ExecutionFailure('host_error', false, 'InvalidArgument')
    },
  })
  pane.setDocumentPort(port)
  await pane.send('New file', 'ask')
  assert.equal(model.calls.length, 0)
  assert.equal(pane.chatView.error.code, 'host_error')
  assert.equal(pane.chatView.error.officeCode, 'InvalidArgument')
  port.readContext = async () => ({ body: '', selection: '' })
  await pane.retry()
  assert.deepEqual(messages(model.calls[0]), ['New file'])
  assert.match(model.calls[0].conversation.instructions, /Current Word document/)
  assert.equal(pane.chatView.phase, 'completed')
})
