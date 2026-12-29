import assert from 'node:assert/strict'
import { test } from 'node:test'

import { answer, messages, transport, word, workspace } from './fixtures.mjs'

test('Only images in the dispatched snapshot expire. Quick actions, failed reads and later pastes keep their images', async t => {
  const { pane, repo } = await workspace(t)
  const entered = Promise.withResolvers()
  const reading = Promise.withResolvers()
  let firstRead = true
  const model = { ...transport(answer(), answer(), answer()), visionSupported: true }
  pane.setTransport(model)
  pane.setDocumentPort(
    word({
      async readSelection() {
        return 'selection'
      },
      async readContext() {
        if (firstRead) {
          firstRead = false
          throw new Error('Word unavailable')
        }
        entered.resolve()
        return reading.promise
      },
    }),
  )
  const image = (id, selected = true) => ({
    source: { id, title: id, origin: 'file', excerpt: '' },
    image: { type: 'image', mediaType: 'image/png', data: 'YWJj' },
    selected,
  })
  pane.sources.paste('Notes', 'persistent text')
  pane.sources.entries = [...pane.sources.entries, image('first'), image('off', false)]
  await pane.send('Quick action', 'ask', true)
  await pane.send('See this image', 'ask')
  assert.equal(model.calls.length, 1)
  assert.equal(pane.sources.images.length, 1)
  const retry = pane.retry()
  await entered.promise
  pane.sources.entries = [...pane.sources.entries, image('later')]
  reading.resolve({ body: 'A "quoted" line\nSecond', selection: '' })
  await retry
  assert.ok(model.calls[1].conversation.instructions.endsWith('<document>\nA "quoted" line\nSecond\n</document>'))
  assert.equal(model.calls[1].conversation.turns.at(-1).parts.at(-1).data, 'YWJj')
  assert.deepEqual(
    pane.sources.entries.map(e => e.source.title),
    ['Notes', 'off', 'later'],
  )
  await pane.send('Next message', 'agent')
  assert.equal(pane.sources.images.length, 0)
  assert.deepEqual(
    pane.sources.entries.map(e => e.source.title),
    ['Notes', 'off'],
  )
  assert.doesNotMatch(repo.exportData(), /YWJj|persistent text/)
})

test('A stable document prefix preserves session continuity and is invalidated on change or detach', async t => {
  const { pane, repo } = await workspace(t)
  const state = id => [{ type: 'provider_state', stateId: id }, ...answer('OK')]
  const model = transport(state('state_1'), state('state_2'), state('state_3'), answer())
  const released = []
  model.release = id => released.push(id)
  pane.setTransport(model)
  await pane.session.prepare()
  pane.runtime.setInstructions('Assistant')
  const context = body => async () => ({ document: { hash: body, body }, text: '', sources: [] })
  await pane.runtime.send('First', [], context('Content one'))
  await pane.runtime.send('Next', [], context('Content one'))
  assert.equal(model.calls[1].stateId, 'state_1')
  assert.equal(model.calls[0].conversation.instructions, model.calls[1].conversation.instructions)
  assert.match(model.calls[1].conversation.instructions, /Content one/)
  assert.deepEqual(messages(model.calls[1]), ['First', 'OK', 'Next'])
  await pane.runtime.send('Changed', [], context('Content two'))
  assert.equal(model.calls[2].stateId, undefined)
  assert.match(model.calls[2].conversation.instructions, /Content two/)
  assert.doesNotMatch(JSON.stringify(model.calls[2]), /Content one/)
  await pane.runtime.send('Plain')
  assert.equal(model.calls[3].stateId, undefined)
  assert.equal(model.calls[3].conversation.instructions, 'Assistant')
  assert.deepEqual(released, ['state_1', 'state_2', 'state_3'])
  await pane.flush()
  assert.doesNotMatch(repo.exportData(), /Content one|Content two/)
})

test('Retry after detaching an unchanged document drops the cached instructions and selection', async t => {
  const { pane } = await workspace(t)
  const model = transport(answer('First answer'), [{ type: 'failed', errorCode: 'network' }], answer())
  pane.setTransport(model)
  pane.setDocumentPort(word())
  await pane.send('Initial prompt', 'ask')
  await pane.send('Follow up', 'ask')
  assert.match(model.calls[1].conversation.instructions, /Opening paragraph/)
  pane.context.includeDocument = false
  await pane.retry()
  assert.deepEqual(messages(model.calls[2]), ['Initial prompt', 'First answer', 'Follow up'])
  assert.doesNotMatch(JSON.stringify(model.calls[2]), /Opening paragraph|Conclusion\./)
  assert.equal(model.calls[2].conversation.instructions, pane.runtime.archive().conversation.instructions)
})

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
