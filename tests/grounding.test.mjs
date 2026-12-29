import assert from 'node:assert/strict'
import { test } from 'node:test'

import { answer, messages, transport, word, workspace } from './fixtures.mjs'

test('Document answers stream before EOF and finish without requiring literal quotation or citation matches', async t => {
  const { pane } = await workspace(t)
  const ready = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const partial = '“A paraphrase” [S99]'
  const model = transport(async function* () {
    yield { type: 'text_delta', text: partial }
    ready.resolve()
    await finish.promise
    yield* answer(' and a conclusion')
  })
  pane.setTransport(model)
  pane.setDocumentPort(word())
  pane.sources.paste('Notes', 'original words')
  const work = pane.send('Explain', 'ask')
  try {
    await ready.promise
    assert.equal(pane.runtime.streamUpdate.turn.parts[0].text, partial)
    assert.equal(pane.chatView.phase, 'streaming')
  } finally {
    finish.resolve()
    await work
  }
  assert.equal(pane.chatView.phase, 'completed')
  assert.equal(pane.chatView.error, null)
  assert.equal(pane.chatView.conversation.turns.at(-1).parts[0].text, partial + ' and a conclusion')
})

test('Retry attaches current references once and associates labels with the successful response', async t => {
  const { pane } = await workspace(t)
  const model = transport([{ type: 'failed', errorCode: 'network' }], answer())
  pane.setTransport(model)
  pane.sources.paste('Reference A', 'previous text')
  await pane.send('Explain', 'ask')
  pane.sources.clear()
  pane.sources.paste('Reference B', 'current text')
  await pane.retry()
  assert.deepEqual(messages(model.calls[1]), ['Explain', '[S1] Reference B\ncurrent text'])
  assert.equal(pane.chatView.contexts.length, 1)
  assert.equal(pane.chatView.contexts[0].assistantTurnId, pane.chatView.conversation.turns.at(-1).id)
})

test('A delayed Word read can be stopped without publishing an answer or sending text', async t => {
  const { pane } = await workspace(t)
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers()
  pane.setDocumentPort(
    word({
      async readContext(signal) {
        started.resolve()
        await resume.promise
        assert.equal(signal.aborted, true)
        return { body: 'late', selection: '' }
      },
    }),
  )
  const model = transport(answer())
  pane.setTransport(model)
  const run = pane.send('Stop during read', 'ask')
  await started.promise
  pane.stop()
  assert.equal(pane.chatView.phase, 'cancelled')
  resume.resolve()
  await run
  assert.equal(model.calls.length, 0)
  pane.context.includeDocument = false
  await pane.retry()
  assert.deepEqual(messages(model.calls[0]), ['Stop during read'])
})
