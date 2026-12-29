import assert from 'node:assert/strict'
import { test } from 'node:test'

import { conversationTitle } from '../packages/core/src/conversation-history.ts'
import { ContextFailure } from '../packages/core/src/document-context.ts'
import { answer, messages, transport, word, workspace } from './fixtures.mjs'

test('Edit and regenerate keep the chat and earlier messages, prune discarded state, and resolve current context', async t => {
  const { pane, repo } = await workspace(t)
  const released = []
  const model = transport(
    answer('First answer'),
    [{ type: 'reasoning_delta', text: 'Old thinking' }, ...answer('Discarded answer')],
    answer('Later'),
    [{ type: 'provider_state', stateId: 'state_edited' }, ...answer('Edited answer')],
    answer('Regenerated'),
    answer('Reopened'),
  )
  model.release = id => released.push(id)
  pane.setTransport(model)
  await pane.send('One', 'ask')
  pane.sources.paste('Old', 'Earlier evidence')
  await pane.send('Two', 'ask')
  await pane.send('Three', 'ask')
  const original = pane.runtime.archive()
  const [first, reply, second] = original.conversation.turns
  pane.sources.clear()
  pane.session.setMessage('Unsent draft')
  await pane.editAndResend(second.id, 'Two edited')
  assert.deepEqual(messages(model.calls[3]), ['One', 'First answer', 'Two edited'])
  const edited = pane.runtime.archive()
  assert.equal(edited.id, original.id)
  assert.deepEqual(edited.conversation.turns.slice(0, 2), [first, reply])
  assert.equal(edited.conversation.turns[2].id, second.id)
  assert.deepEqual(
    edited.conversation.turns.map(turn => turn.sequence),
    [0, 1, 2, 3],
  )
  assert.deepEqual(
    edited.outcomes.map(o => o.requestTurnId),
    [first.id, second.id],
  )
  assert.equal(pane.chatView.contexts.length, 0)
  assert.doesNotMatch(JSON.stringify(pane.chatView), /Discarded answer|Old thinking|Earlier evidence|Three/)
  pane.sources.paste('Fresh', 'New reference')
  pane.setDocumentPort(word())
  await pane.regenerate(edited.conversation.turns[3].id)
  assert.deepEqual(released, ['state_edited'])
  assert.equal(model.calls[4].stateId, undefined)
  assert.deepEqual(messages(model.calls[4]), [
    'One',
    'First answer',
    'Two edited',
    'Current selection\nConclusion.\n\n[S1] Fresh\nNew reference',
  ])
  assert.match(model.calls[4].conversation.instructions, /Opening paragraph/)
  assert.equal(pane.chatView.contexts[0].assistantTurnId, pane.chatView.conversation.turns[3].id)
  assert.equal(pane.session.message, 'Unsent draft')
  assert.equal(repo.data.conversations.length, 1)
  assert.doesNotMatch(repo.exportData(), /Discarded answer|Edited answer|Earlier evidence|New reference|Three/)
  await pane.newChat()
  await pane.reopen(original.id)
  assert.equal(pane.chatView.conversation.turns[3].parts[0].text, 'Regenerated')
  await pane.regenerate(reply.id)
  assert.equal(pane.chatView.conversation.turns.length, 2)
  assert.equal(pane.chatView.outcomes.length, 1)
  assert.doesNotMatch(repo.exportData(), /Two edited|Regenerated/)
})

test('Revisions require a valid idle prompt and preserve renamed titles, retry and cancellation', async t => {
  const { pane, repo } = await workspace(t)
  const ready = Promise.withResolvers()
  const release = Promise.withResolvers()
  const model = transport(
    answer('Original'),
    answer('Updated'),
    async function* () {
      ready.resolve()
      await release.promise
      yield* answer('Late reply')
    },
    answer('New answer'),
  )
  pane.setTransport(model)
  await pane.send('Old title', 'ask')
  const [user, answerTurn] = pane.chatView.conversation.turns
  const before = pane.runtime.archive()
  await assert.rejects(pane.editAndResend(user.id, '  '), /invalid_request/)
  await assert.rejects(pane.editAndResend(answerTurn.id, 'Wrong role'), /history_not_found/)
  await assert.rejects(pane.regenerate(user.id), /history_not_found/)
  await assert.rejects(pane.regenerate('missing'), /history_not_found/)
  assert.deepEqual(pane.runtime.archive(), before)
  await pane.editAndResend(user.id, 'New title')
  assert.equal(pane.chatView.conversation.title, 'New title')
  await pane.rename(before.id, 'Manual title')
  const work = pane.editAndResend(user.id, 'Edited prompt')
  await ready.promise
  await assert.rejects(pane.editAndResend(user.id, 'Too early'), /run_active/)
  await assert.rejects(pane.regenerate(answerTurn.id), /run_active/)
  pane.stop()
  release.resolve()
  await work
  assert.equal(pane.chatView.phase, 'cancelled')
  await pane.retry()
  assert.equal(pane.chatView.conversation.title, 'Manual title')
  assert.deepEqual(messages(model.calls.at(-1)), ['Edited prompt'])
  assert.doesNotMatch(repo.exportData(), /Old title|New title|Late reply/)
})

test('Context errors or cancellation before a revision is dispatched preserve the previous transcript and evidence', async t => {
  const { pane, repo } = await workspace(t)
  const model = transport(
    [{ type: 'reasoning_delta', text: 'Earlier reasoning' }, ...answer('First reply')],
    answer('Later reply'),
  )
  pane.setTransport(model)
  pane.sources.paste('Source', 'Original evidence')
  await pane.send('First', 'ask')
  await pane.send('Later', 'ask')
  const previous = pane.runtime.archive()
  const [user, reply] = previous.conversation.turns
  pane.setDocumentPort(
    word({
      async readContext() {
        throw new ContextFailure('context_unavailable')
      },
    }),
  )
  await pane.regenerate(reply.id)
  assert.equal(pane.chatView.error.code, 'context_unavailable')
  assert.equal(pane.chatView.retryAvailable, false)
  assert.deepEqual(pane.runtime.archive(), previous)
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  pane.setDocumentPort(
    word({
      readContext() {
        started.resolve()
        return resume.promise
      },
    }),
  )
  const pending = pane.editAndResend(user.id, 'New prompt')
  await started.promise
  await pane.flush()
  assert.deepEqual(repo.data.conversations[0], previous)
  pane.stop()
  resume.resolve({ body: 'Late document', selection: '' })
  await pending
  assert.deepEqual(pane.runtime.archive(), previous)
  assert.equal(pane.chatView.conversation.turns[1].reasoning, 'Earlier reasoning')
  assert.equal(pane.chatView.contexts.length, 2)
  assert.equal(model.calls.length, 2)
})

test('A regenerated Agent answer starts from the original prompt without replaying any Word calls or losing receipts', async t => {
  const { pane, repo } = await workspace(t)
  const host = word()
  pane.setDocumentPort(host)
  const model = transport(
    [
      {
        type: 'tool_call_delta',
        name: 'insert_content',
        callId: 'insert',
        argumentsDelta: '{"text":"Inserted","mode":"end"}',
      },
      { type: 'completed', finishReason: 'tool_calls' },
    ],
    answer('Done'),
    answer('Fresh answer'),
  )
  pane.setTransport(model)
  await pane.send('Insert once', 'agent')
  const answerId = pane.chatView.conversation.turns.at(-1).id
  assert.equal(host.writes.length, 1)
  await pane.regenerate(answerId, 'agent')
  assert.ok(model.calls[2].tools.length)
  assert.equal(model.calls[2].conversation.turns.length, 1)
  assert.equal(model.calls[2].conversation.turns[0].parts[0].text, 'Insert once')
  assert.equal(host.writes.length, 1)
  assert.equal(repo.data.operations.length, 1)
  assert.equal(repo.data.conversations[0].conversation.turns.length, 2)
  assert.equal(pane.agent.view.activity.length, 0)
})

test('New chat is lazy, titles work in Chinese and reopening does not repeat an action', async t => {
  const { pane, repo } = await workspace(t)
  await repo.patchPreferences({ language: 'zh-cn' })
  pane.setTransport(transport(answer()))
  await pane.newChat()
  await pane.newChat()
  assert.equal(repo.data.conversations.length, 0)
  await pane.send('  修订\n    第一段   ', 'ask')
  assert.equal(repo.data.conversations[0].conversation.title, '修订 第一段')
  await pane.rename('chat_1', ' 新\n标题 ')
  await pane.newChat()
  assert.equal(pane.chatView, null)
  await pane.reopen('chat_1')
  assert.equal(pane.chatView.conversation.title, '新 标题')
  assert.equal(pane.chatView.retryAvailable, false)
  assert.equal(pane.edits.receipt, null)
  assert.equal(pane.agent.view, null)
  assert.equal(conversationTitle('a'.repeat(79) + '🍃'), 'a'.repeat(79))
})

test('A branch stops at the selected answer and remaps all turn and outcome identities', async t => {
  const { pane, repo } = await workspace(t)
  pane.setTransport(transport(answer('First'), answer('Second')))
  await pane.send('One', 'ask')
  const first = pane.chatView.conversation.turns[1].id
  await pane.send('Two', 'ask')
  await assert.rejects(pane.branch('missing'), /history_not_found/)
  await pane.branch(first)
  const [original, branch] = repo.data.conversations
  assert.equal(original.conversation.turns.length, 4)
  assert.equal(branch.conversation.turns.length, 2)
  assert.equal(branch.outcomes.length, 1)
  assert.equal(branch.outcomes[0].assistantTurnId, branch.conversation.turns[1].id)
  assert.notEqual(branch.outcomes[0].assistantTurnId, first)
  assert.equal(branch.conversation.archived, true)
  assert.deepEqual(pane.chatView.contexts, [])
})

test('Thinking, images and provider details are live-only and excluded from saved and future messages', async t => {
  const { pane, repo } = await workspace(t)
  const model = transport(
    [{ type: 'reasoning_delta', text: 'private notes' }, ...answer('Visible')],
    [{ type: 'failed', errorCode: 'invalid_request', message: 'Model input too large', status: 400 }],
  )
  pane.setTransport(model)
  await pane.session.prepare()
  await pane.runtime.send('Describe', [], async () => ({
    images: [{ type: 'image', mediaType: 'image/png', data: 'YWJj' }],
    text: '',
    sources: [],
  }))
  assert.equal(pane.chatView.conversation.turns.at(-1).reasoning, 'private notes')
  assert.equal(model.calls[0].conversation.turns[0].parts[1].data, 'YWJj')
  await pane.send('Next', 'ask')
  assert.equal(pane.chatView.error.status, 400)
  assert.equal(pane.chatView.error.message, 'Model input too large')
  assert.deepEqual(messages(model.calls[1]), ['Describe', 'Visible', 'Next'])
  assert.doesNotMatch(repo.exportData(), /private notes|YWJj|Model input too large/)
})

test('A failed request stays visible but is not sent with a new prompt', async t => {
  const { pane } = await workspace(t)
  const provider = transport(
    [
      { type: 'text_delta', text: 'partial' },
      { type: 'failed', errorCode: 'auth' },
    ],
    answer('ok'),
  )
  pane.setTransport(provider)
  await pane.send('do not repeat', 'ask')
  assert.equal(pane.chatView.error.code, 'auth')
  assert.equal(pane.chatView.conversation.turns[1].parts[0].text, 'partial')
  await pane.send('next', 'ask')
  assert.deepEqual(messages(provider.calls[1]), ['next'])
  assert.equal(pane.chatView.conversation.turns.length, 4)
})

test('Explicit retry uses the original prompt once, excludes partial text and keeps usage', async t => {
  const { pane, repo } = await workspace(t)
  const provider = transport(
    [{ type: 'text_delta', text: 'partial' }],
    [{ type: 'usage', inputTokens: 42, outputTokens: 3 }, ...answer('full')],
    answer('next'),
  )
  pane.setTransport(provider)
  await pane.send('write please', 'ask')
  assert.equal(pane.chatView.error.code, 'protocol')
  await pane.retry()
  assert.deepEqual(messages(provider.calls[1]), ['write please'])
  assert.deepEqual(repo.data.conversations[0].outcomes.at(-1).usage, { inputTokens: 42, outputTokens: 3 })
  await pane.send('continue', 'ask')
  assert.deepEqual(messages(provider.calls[2]), ['write please', 'full', 'continue'])
})

test('Cancellation is synchronous and a late chunk cannot overwrite the next conversation', async t => {
  const { pane, repo } = await workspace(t)
  const ready = Promise.withResolvers(),
    resume = Promise.withResolvers()
  const provider = transport(async function* (signal) {
    yield { type: 'text_delta', text: 'kept' }
    ready.resolve()
    await resume.promise
    assert.equal(signal.aborted, true)
    yield* answer('late')
  }, answer('fresh'))
  pane.setTransport(provider)
  const running = pane.send('Old', 'ask')
  await ready.promise
  pane.stop()
  assert.equal(pane.chatView.phase, 'cancelled')
  await pane.newChat()
  await pane.send('New', 'ask')
  resume.resolve()
  await running
  assert.equal(pane.chatView.conversation.turns[1].parts[0].text, 'fresh')
  assert.equal(repo.data.conversations[0].conversation.turns[1].parts[0].text, 'kept')
  assert.equal(repo.data.conversations[0].outcomes[0].outcome, 'cancelled')
})

test('Unsent composer text follows its conversation and stays out of backups', async t => {
  const { pane, repo } = await workspace(t)
  pane.setTransport(transport(answer(), answer()))
  await pane.send('First', 'ask')
  pane.session.setMessage('private unsent text')
  await pane.newChat()
  assert.equal(pane.session.message, '')
  await pane.send('Second', 'ask')
  await pane.reopen('chat_1')
  assert.equal(pane.session.message, 'private unsent text')
  assert.doesNotMatch(repo.exportData(), /private unsent text/)
})

test('Switching providers preserves completed messages through a retry', async t => {
  const { pane } = await workspace(t)
  const original = { ...transport(answer('Original')), providerOrigin: 'https://writer.test' }
  const second = {
    ...transport([{ type: 'failed', errorCode: 'timeout' }], answer('Retried'), answer('More')),
    providerOrigin: 'https://editor.test',
  }
  pane.setTransport(original)
  await pane.send('Private prompt', 'ask')
  pane.setTransport(second)
  await pane.send('Next', 'ask')
  assert.equal(pane.chatView.error.code, 'timeout')
  assert.deepEqual(messages(second.calls[0]), ['Private prompt', 'Original', 'Next'])
  await pane.retry()
  assert.deepEqual(messages(second.calls[1]), ['Private prompt', 'Original', 'Next'])
  await pane.send('Again', 'ask')
  assert.deepEqual(messages(second.calls[2]), ['Private prompt', 'Original', 'Next', 'Retried', 'Again'])
  const sameOrigin = { ...transport(answer('Yes')), providerOrigin: second.providerOrigin, endpointId: 'other' }
  pane.setTransport(sameOrigin)
  await pane.send('Same provider', 'ask')
  assert.deepEqual(messages(sameOrigin.calls[0]), [
    'Private prompt',
    'Original',
    'Next',
    'Retried',
    'Again',
    'More',
    'Same provider',
  ])
})

test('Imported conversations continue with or without legacy delivery metadata', async t => {
  const source = await workspace(t)
  const providerOrigin = 'https://writer.test'
  source.pane.setTransport({ ...transport(answer('Original')), providerOrigin })
  await source.pane.send('Private prompt', 'ask')
  const backup = JSON.parse(source.repo.exportData())
  for (const legacy of [false, true]) {
    const { pane, repo } = await workspace(t)
    if (legacy) backup.data.conversations[0].outcomes = []
    await repo.importData(JSON.stringify(backup))
    const destination = { ...transport(answer('New'), answer('More')), providerOrigin }
    pane.setTransport(destination)
    await pane.reopen('chat_1')
    await pane.send('Continue', 'ask')
    assert.deepEqual(messages(destination.calls[0]), ['Private prompt', 'Original', 'Continue'])
    await pane.send('Include previous messages', 'ask')
    assert.deepEqual(messages(destination.calls[1]), [
      'Private prompt',
      'Original',
      'Continue',
      'New',
      'Include previous messages',
    ])
    await pane.newChat()
  }
})
test('Changing models after only cancelled or failed messages does not share or ask about those messages', async t => {
  const { pane } = await workspace(t)
  pane.setTransport({ ...transport([{ type: 'failed', errorCode: 'auth' }]), providerOrigin: 'https://writer.test' })
  await pane.send('Not for another model', 'ask')
  const destination = { ...transport(answer('Public')), providerOrigin: 'https://editor.test' }
  pane.setTransport(destination)
  await pane.send('Public question', 'ask')
  assert.deepEqual(messages(destination.calls[0]), ['Public question'])
})

test('Visible text deltas update only the active turn and leave prior render snapshots unchanged', async t => {
  const { pane } = await workspace(t)
  const paused = Promise.withResolvers()
  const more = Promise.withResolvers()
  const finish = Promise.withResolvers()
  pane.setTransport(
    transport(answer('Already formatted'), async function* () {
      yield { type: 'text_delta', text: 'One' }
      paused.resolve()
      await more.promise
      yield { type: 'text_delta', text: ' two' }
      await finish.promise
      yield { type: 'completed', finishReason: 'stop' }
    }),
  )
  await pane.send('First', 'ask')
  const run = pane.send('Second', 'ask')
  const visible = async expected => {
    for (let i = 0; i < 200; i++) {
      if (pane.chatView.conversation.turns.at(-1).parts[0]?.text === expected) return
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    assert.fail('Missing streamed text ' + expected)
  }
  try {
    await paused.promise
    const original = pane.chatView
    await visible('One')
    const partial = pane.chatView
    assert.notEqual(original, partial)
    assert.equal(original.conversation.turns[1], partial.conversation.turns[1])
    more.resolve()
    await visible('One two')
    assert.equal(pane.chatView.contexts, partial.contexts)
    assert.equal(pane.chatView.outcomes, partial.outcomes)
    assert.equal(pane.chatView.conversation.turns[1], partial.conversation.turns[1])
    assert.equal(partial.conversation.turns.at(-1).parts[0].text, 'One')
  } finally {
    more.resolve()
    finish.resolve()
    await run
  }
  assert.equal(pane.chatView.phase, 'completed')
  assert.equal(pane.chatView.conversation.turns.at(-1).parts[0].text, 'One two')
})
