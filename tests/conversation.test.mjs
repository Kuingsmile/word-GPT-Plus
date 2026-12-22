import assert from 'node:assert/strict'
import { test } from 'node:test'

import { conversationTitle } from '../packages/core/src/conversation-history.ts'
import { defaultContextScope } from '../packages/core/src/document-context.ts'
import { answer, messages, transport, workspace } from './fixtures.mjs'

test('New chat is lazy, titles work in Chinese and re-opening does not grant authority', async t => {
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
  assert.equal(pane.edits.proposalView, null)
  assert.equal(pane.edits.execution.receipt, null)
  assert.equal(pane.agent.executionMode, 'confirm')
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
  await pane.send('draft please', 'draft')
  assert.equal(pane.chatView.error.code, 'protocol')
  assert.equal(pane.drafts.active, null)
  await pane.retry()
  assert.equal(pane.drafts.active.text, 'full')
  assert.deepEqual(messages(provider.calls[1]), ['draft please'])
  assert.deepEqual(repo.data.conversations[0].outcomes.at(-1).usage, { inputTokens: 42, outputTokens: 3 })
  await pane.send('continue', 'draft')
  assert.deepEqual(messages(provider.calls[2]), ['draft please', 'full', 'continue'])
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

test('Draft edits and reuse never mutate the answer or grant editing permission', async t => {
  const { pane } = await workspace(t)
  pane.setTransport(transport(answer('Original')))
  await pane.send('make a draft', 'ask')
  const reply = pane.chatView.conversation.turns[1]
  pane.drafts.open(reply.id)
  pane.drafts.update('Revised')
  assert.equal(pane.drafts.active.text, 'Revised')
  assert.equal(pane.chatView.conversation.turns[1].parts[0].text, 'Original')
  assert.equal(pane.edits.proposalView, null)
  assert.equal(pane.edits.execution.receipt, null)
  assert.equal(pane.agent.executionMode, 'confirm')
  pane.drafts.update(null)
  assert.equal(pane.drafts.active, null)
  assert.throws(() => pane.drafts.open('unknown'))
})

test('Context expires on real scope, destination and Word changes while unrelated caret movement is harmless', async t => {
  const { pane } = await workspace(t)
  let invalidate
  pane.setTransport(transport())
  pane.setDocumentPort({
    supportedScopes: ['selection', 'document'],
    invalidate() {
      invalidate?.()
    },
    subscribeInvalidation(listener) {
      invalidate = listener
      return () => {
        invalidate = null
      }
    },
  })
  const context = pane.context
  const read = () => {
    context.observe({ id: 'scope' })
  }
  context.setScope(defaultContextScope())
  read()
  invalidate('selection')
  assert.equal(context.snapshot, null)
  read()
  context.setScope({ ...defaultContextScope(), mode: 'document' })
  assert.equal(context.snapshot, null)
  read()
  invalidate('selection')
  assert.equal(context.snapshot.id, 'scope')
  invalidate('host')
  assert.equal(context.snapshot, null)
  read()
  pane.setTransport(transport())
  assert.equal(context.snapshot, null)
  read()
  await pane.newChat()
  assert.equal(context.scope, null)
  assert.equal(context.snapshot, null)
})

test('Provider changes do not block sending, retries honor the current history setting', async t => {
  const { pane } = await workspace(t)
  const original = { ...transport(answer('Original')), providerOrigin: 'https://writer.test' }
  const second = {
    ...transport([{ type: 'failed', errorCode: 'timeout' }], answer('Retried'), answer('More')),
    providerOrigin: 'https://editor.test',
  }
  pane.setTransport(original)
  await pane.send('Private prompt', 'ask')
  pane.setTransport(second)
  assert.equal(pane.session.otherHistory, true)
  assert.equal(pane.session.includeOtherHistory, false)
  pane.session.includeOtherHistory = true
  await pane.send('Next', 'ask')
  assert.equal(pane.chatView.error.code, 'timeout')
  assert.deepEqual(messages(second.calls[0]), ['Private prompt', 'Original', 'Next'])
  pane.session.includeOtherHistory = false
  await pane.retry()
  assert.deepEqual(messages(second.calls[1]), ['Next'])
  await pane.send('Again', 'ask')
  assert.deepEqual(messages(second.calls[2]), ['Next', 'Retried', 'Again'])
  const sameOrigin = { ...transport(answer('Yes')), providerOrigin: second.providerOrigin, endpointId: 'other' }
  pane.setTransport(sameOrigin)
  await pane.send('Same provider', 'ask')
  assert.deepEqual(messages(sameOrigin.calls[0]), ['Next', 'Retried', 'Again', 'More', 'Same provider'])
})

test('Opting in on Retry reuses only the messages preceding the failed attempt', async t => {
  const { pane } = await workspace(t)
  pane.setTransport({ ...transport(answer('Earlier')), providerOrigin: 'https://writer.test' })
  await pane.send('Previous request', 'ask')
  const other = {
    ...transport([{ type: 'failed', errorCode: 'timeout' }], answer('Retried')),
    providerOrigin: 'https://other.test',
  }
  pane.setTransport(other)
  await pane.send('Try here', 'ask')
  assert.deepEqual(messages(other.calls[0]), ['Try here'])
  pane.session.includeOtherHistory = true
  await pane.retry()
  assert.deepEqual(messages(other.calls[1]), ['Previous request', 'Earlier', 'Try here'])
})

test('An imported profile ID or missing delivery metadata cannot pre-authorize sending an archive', async t => {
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
    assert.equal(pane.session.otherHistory, true)
    await pane.send('Continue', 'ask')
    assert.deepEqual(messages(destination.calls[0]), ['Continue'])
    pane.session.includeOtherHistory = true
    await pane.send('Include previous messages', 'ask')
    assert.deepEqual(messages(destination.calls[1]), [
      'Private prompt',
      'Original',
      'Continue',
      'New',
      'Include previous messages',
    ])
    await pane.newChat()
    assert.equal(pane.session.includeOtherHistory, false)
  }
})
test('Changing models after only cancelled or failed messages does not share or ask about those messages', async t => {
  const { pane } = await workspace(t)
  pane.setTransport({ ...transport([{ type: 'failed', errorCode: 'auth' }]), providerOrigin: 'https://writer.test' })
  await pane.send('Not for another model', 'ask')
  const destination = { ...transport(answer('Public')), providerOrigin: 'https://editor.test' }
  pane.setTransport(destination)
  assert.equal(pane.session.otherHistory, false)
  await pane.send('Public question', 'ask')
  assert.deepEqual(messages(destination.calls[0]), ['Public question'])
})

test('Temporary draft revisions are isolated from exports, branches and deleted conversations', async t => {
  const { pane, repo } = await workspace(t)
  pane.setTransport(transport(answer('Original')))
  await pane.send('Draft', 'draft')
  const turn = pane.chatView.conversation.turns.at(-1)
  pane.drafts.update('Volatile content')
  pane.drafts.setMessage('Volatile message')
  const archive = repo.exportData()
  assert.doesNotMatch(archive, /Volatile/)
  const runId = pane.drafts.active.runId
  await pane.branch(turn.id)
  pane.drafts.open(pane.chatView.conversation.turns.at(-1).id)
  assert.equal(pane.drafts.active.text, 'Original')
  assert.equal(pane.drafts.message, '')
  await pane.reopen(turn.conversationId)
  assert.equal(pane.drafts.message, 'Volatile message')
  pane.drafts.open(turn.id)
  assert.equal(pane.drafts.active.text, 'Volatile content')
  repo.acknowledgeExport()
  await repo.deleteConversation(turn.conversationId)
  assert.equal(pane.drafts.hasMessage(turn.conversationId), false)
  assert.equal(pane.drafts.hasRevision(turn.conversationId, runId), false)
  assert.equal(pane.drafts.active, null)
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
test('Local drafts need no conversation and stay separate from messages, model requests, branches and exports', async t => {
  const { pane, repo } = await workspace(t)
  pane.drafts.setMessage('Other text')
  pane.drafts.openLocal()
  pane.drafts.update('Private local draft')
  pane.drafts.setFormat('markdown')
  pane.drafts.update(null)
  assert.equal(pane.drafts.hasLocalDraft, true)
  assert.equal(pane.drafts.message, 'Other text')
  assert.equal(repo.data.conversations.length, 0)
  assert.doesNotMatch(repo.exportData(), /Private local draft/)
  const model = transport(answer('Reply'))
  pane.setTransport(model)
  await pane.send('Public message', 'ask')
  assert.deepEqual(messages(model.calls[0]), ['Public message'])
  const id = pane.chatView.conversation.id
  pane.drafts.openLocal()
  assert.equal(pane.drafts.active.text, 'Private local draft')
  assert.equal(pane.drafts.format, 'markdown')
  await pane.branch()
  assert.equal(pane.drafts.hasLocalDraft, false)
  pane.drafts.openLocal()
  assert.equal(pane.drafts.active.text, '')
  pane.drafts.update('Second local draft')
  await pane.reopen(id)
  pane.drafts.openLocal()
  assert.equal(pane.drafts.active.text, 'Private local draft')
  assert.doesNotMatch(repo.exportData(), /local draft/)
  pane.drafts.update('')
  pane.drafts.update(null)
  assert.equal(pane.drafts.hasLocalDraft, false)
})
