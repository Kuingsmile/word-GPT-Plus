import assert from 'node:assert/strict'
import { test } from 'node:test'

import { conversationTitle } from '../packages/core/src/conversation-history.ts'
import { answer, messages, transport, workspace } from './fixtures.mjs'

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
