import assert from 'node:assert/strict'
import { test } from 'node:test'

import { PersistenceFailure, workspaceChanges } from '../apps/taskpane/src/data/backend.ts'
import { ConversationSaves } from '../apps/taskpane/src/data/conversation-saves.ts'
import { transcriptText } from '../apps/taskpane/src/downloads.ts'
import { styleRecipes } from '../packages/core/src/organization.ts'
import { emptyWorkspace, WorkspaceExportSchema } from '../packages/core/src/persistence.ts'
import { decodeContract } from '../packages/core/src/validation.ts'
import { answer, transport, workspace } from './fixtures.mjs'

test('Atomic workspace changes contain only touched records and always persist the initial settings', () => {
  const before = emptyWorkspace()
  const first = { ...before, revision: 1 }
  assert.deepEqual(workspaceChanges(before, first), [{ store: 'settings', put: [first.settings], remove: [] }])
  const old = {
    ...first,
    profiles: [{ id: 'keep' }, { id: 'drop' }, { id: 'update', label: 'a' }],
    conversations: [{ id: 'chat' }],
  }
  const next = {
    ...structuredClone(old),
    revision: 2,
    profiles: [{ id: 'keep' }, { id: 'update', label: 'b' }, { id: 'new' }],
  }
  assert.deepEqual(workspaceChanges(old, next), [{ store: 'profiles', put: next.profiles.slice(1), remove: ['drop'] }])
  assert.deepEqual(workspaceChanges(next, structuredClone(next)), [])
})
test('Overlapping saves coalesce and an older acknowledgement never discards a newer snapshot', async () => {
  const started = Promise.withResolvers(),
    gate = Promise.withResolvers()
  let current
  const saved = [],
    states = []
  const queue = new ConversationSaves(
    {
      data: { conversations: [{ id: 'a' }] },
      mode: 'persistent',
      async saveConversation(record) {
        saved.push(record.value)
        if (saved.length === 1) {
          started.resolve()
          await gate.promise
        }
      },
    },
    () => ({
      takeCheckpoint() {
        const checkpoint = current
        current = null
        return checkpoint
      },
    }),
    state => states.push(state),
  )
  current = { id: 'a', value: 1 }
  const first = queue.flush()
  await started.promise
  current = { id: 'a', value: 2 }
  const second = queue.flush()
  current = { id: 'a', value: 3 }
  const final = queue.flush()
  assert.equal(queue.latest('a').value, 3)
  gate.resolve()
  await Promise.all([first, second, final])
  assert.deepEqual(saved, [1, 3])
  assert.equal(queue.hasPending, false)
  assert.deepEqual(states, ['saving', 'saved'])
  queue.dispose()
})

test('A queued rename uses the latest saved conversation and leaves unrelated records intact', async t => {
  const { repo } = await workspace(t)
  await repo.newChat()
  await repo.newChat()
  const [first, second] = repo.data.conversations
  const settings = repo.settings
  const updated = { ...first, conversation: { ...first.conversation, instructions: 'Recent checkpoint' } }
  await Promise.all([repo.saveConversation(updated), repo.renameConversation(first.id, '  Earlier chat  ')])
  assert.equal(repo.data.conversations[0].conversation.instructions, 'Recent checkpoint')
  assert.equal(repo.data.conversations[0].conversation.title, 'Earlier chat')
  assert.equal(repo.data.conversations[1], second)
  assert.equal(repo.settings, settings)
  await repo.deleteConversation(first.id)
  await assert.rejects(repo.renameConversation(first.id, 'Gone'), /history_not_found/)
  assert.equal(repo.activeConversationId, second.id)
})

test('A failed IndexedDB checkpoint keeps the latest chat exportable and recoverable in memory', async t => {
  const { repo, pane } = await workspace(t, {
    async saveConversation(record) {
      if (record.conversation.turns.length) throw new PersistenceFailure('conflict')
    },
  })
  pane.setTransport(transport(answer('Unsaved reply')))
  await pane.send('Keep this message', 'ask')
  assert.equal(repo.mode, 'blocked')
  assert.equal(repo.failure, 'conflict')
  assert.equal(pane.saveState, 'unsaved')
  assert.equal(repo.data.conversations[0].conversation.turns.length, 0)
  const parsed = decodeContract(WorkspaceExportSchema, await pane.exportWorkspace())
  assert.equal(parsed.data.conversations[0].conversation.turns.at(-1).parts[0].text, 'Unsaved reply')
  await assert.rejects(pane.newChat(), /storage_commit_failed/)
  repo.useMemoryOnly()
  await pane.flush()
  assert.equal(repo.mode, 'memory')
  assert.equal(pane.saveState, 'memory')
  assert.equal(repo.data.conversations[0].conversation.turns.length, 2)
})
test('Quota failure while saving a model does not partially change credentials or the selected profile', async t => {
  const { repo } = await workspace(t, {
    async commit() {
      throw new DOMException('full', 'QuotaExceededError')
    },
  })
  await assert.rejects(repo.saveProfile(profile(), { scope: 'scope', key: 'fake-test-value' }), /storage_commit_failed/)
  assert.equal(repo.failure, 'quota')
  repo.useMemoryOnly()
  assert.equal(repo.profiles.length, 0)
  assert.equal(repo.settings.selectedProfileId, null)
  assert.equal(await repo.readCredential('test'), undefined)
})
function profile() {
  return {
    schemaVersion: 1,
    kind: 'stored_provider',
    id: 'test',
    label: 'Test',
    adapter: 'compatible_chat',
    model: 'test',
    endpoint: 'http://localhost:11434/v1',
    temperature: null,
    maxTokens: 1024,
    azureDeployment: '',
    azureApiVersion: '',
    connection: { protocol: 'chat_completions', auth: 'bearer', contextTokens: 8192, tools: false },
  }
}
test('Workspace commits serialize changes, permit independent settings patches, and omit credentials from backups', async t => {
  const commits = []
  const { repo } = await workspace(t, {
    async commit(data, previous, credentials) {
      commits.push({ revision: data.revision, base: previous.revision, credentials })
    },
  })
  await Promise.all([
    repo.patchPreferences({ theme: 'dark' }),
    repo.patchPreferences({ language: 'zh-cn' }),
    repo.saveProfile(profile(), { scope: 's', key: 'fake-test-value' }, false),
  ])
  assert.deepEqual(
    commits.map(c => [c.base, c.revision]),
    [
      [0, 1],
      [1, 2],
      [2, 3],
    ],
  )
  assert.equal(repo.settings.theme, 'dark')
  assert.equal(repo.settings.language, 'zh-cn')
  assert.equal(commits.at(-1).credentials.credential, null)
  assert.equal((await repo.readCredential('test')).key, 'fake-test-value')
  assert.equal(repo.exportData().includes('fake-test-value'), false)
  await repo.removeProfile('test')
  assert.equal(repo.settings.selectedProfileId, null)
  assert.equal(await repo.readCredential('test'), undefined)
})
test('Backups restore old preferences, keep history inert, and reject collisions atomically', async t => {
  const a = await workspace(t)
  a.pane.setTransport(transport(answer('First')))
  await a.pane.send('Question', 'ask')
  const backup = JSON.parse(a.repo.exportData())
  delete backup.data.settings.theme
  const b = await workspace(t)
  await b.pane.importWorkspace(JSON.stringify(backup))
  assert.equal(b.repo.settings.theme, 'system')
  assert.equal(b.repo.activeConversationId, null)
  assert.equal(b.repo.data.conversations[0].origin, 'import')
  assert.equal(b.repo.data.conversations[0].conversation.archived, true)
  const before = b.repo.exportData()
  await assert.rejects(b.pane.importWorkspace(before), /import_identity_conflict/)
  assert.equal(before, b.repo.exportData())
  await b.repo.patchPreferences({ theme: 'light' })
  await b.repo.deleteConversation('chat_1')
  assert.equal(b.repo.data.conversations.length, 0)
})
test('Plain-text chat download contains visible messages without instructions, raw tool records or keys', async t => {
  const { repo, pane } = await workspace(t)
  await repo.patchPreferences({ defaultSystemPrompt: 'SENSITIVE SYSTEM TEXT' })
  pane.setTransport(transport(answer('Hi there')))
  await pane.send('Hello', 'ask')
  const text = transcriptText(pane.chatView.conversation, role => role)
  assert.match(text, /user\nHello/)
  assert.match(text, /assistant\nHi there/)
  assert.ok(!text.includes('SENSITIVE SYSTEM TEXT'))
  assert.deepEqual(decodeContract(WorkspaceExportSchema, repo.exportData()).data, repo.data)
})

test('A multi-megabyte chat survives save, export and import with legacy preferences', async t => {
  const { pane, repo } = await workspace(t)
  const prompt = '中文'.repeat(400000)
  pane.setTransport(transport(answer('Done')))
  await pane.send(prompt, 'ask')
  const data = JSON.parse(repo.exportData())
  data.data.settings.selectedRecipeId = 'builtin_draft'
  data.data.settings.maxIterations = 12345
  const restored = await workspace(t)
  await restored.repo.importData(JSON.stringify(data))
  assert.equal(restored.repo.selectedRecipe.task.workflow, 'ask')
  assert.equal(restored.repo.data.conversations[0].conversation.turns[0].parts[0].text, prompt)
  await assert.rejects(restored.repo.importData('{"invalid":true}'), { code: 'invalid_contract' })
})

test('Older task packs and edit receipts reopen with two chat workflows and no pending actions', async t => {
  const { pane, repo } = await workspace(t)
  pane.setTransport(transport(answer('Earlier answer')))
  await pane.send('Original question', 'ask')
  const backup = JSON.parse(repo.exportData())
  const { data } = backup
  data.settings.maxIterations = 0
  const parameters = Array.from({ length: 12 }, (_, i) => ({
    id: 'key_' + i,
    label: 'Item ' + i,
    value: 'x'.repeat(512),
  }))
  data.recipes = ['draft', 'propose', 'style'].map((workflow, i) => ({
    schemaVersion: 1,
    kind: 'stored_recipe',
    id: 'personal_' + i,
    revision: 1,
    name: 'Recipe ' + i,
    systemPrompt: 'Notes',
    userPrompt: 'Rewrite',
    origin: 'user',
    sourceId: '',
    task: { workflow, context: 'document', parameters, ...(workflow === 'style' ? { style: styleRecipes[0] } : {}) },
  }))
  const chat = data.conversations[0]
  chat.outcomes[0].proposal = true
  const fingerprint = 'sha256:' + '0'.repeat(64)
  data.operations.push({
    schemaVersion: 1,
    kind: 'edit_execution_receipt',
    id: 'legacy_edit',
    conversationId: chat.id,
    runId: 'run_1',
    proposalId: 'old_proposal',
    proposalVersion: 1,
    contentFingerprint: fingerprint,
    direction: 'apply',
    parentReceiptId: null,
    at: backup.exportedAt,
    outcome: 'completed',
    code: 'ok',
    recovery: 'native_undo_or_saved_copy',
    operations: [
      {
        changeId: 'change_1',
        status: 'applied',
        code: 'ok',
        dispatched: true,
        syncFailed: false,
        before: fingerprint,
        after: fingerprint,
      },
    ],
  })
  const restored = await workspace(t)
  await restored.repo.importData(JSON.stringify(backup))
  assert.deepEqual(
    restored.repo.data.recipes.map(r => r.task.workflow),
    ['ask', 'ask', 'ask'],
  )
  assert.equal(restored.repo.data.recipes.at(-1).task.style.id, styleRecipes[0].id)
  assert.equal(restored.repo.data.recipes[0].task.parameters[11].value.length, 512)
  await restored.pane.reopen(chat.id)
  assert.equal(restored.pane.edits.receipt, null)
  assert.equal(restored.repo.data.operations[0].id, 'legacy_edit')
  assert.equal(restored.pane.running, false)
  assert.equal(restored.pane.chatView.conversation.turns.at(-1).parts[0].text, 'Earlier answer')
  const before = restored.repo.data.conversations
  await restored.repo.patchPreferences({ workflow: 'agent' })
  assert.equal(restored.repo.data.conversations, before)
  assert.equal(restored.repo.settings.workflow, 'agent')
  await assert.rejects(restored.repo.patchPreferences({ selectedProfileId: 'missing' }), { code: 'invalid_contract' })
  const receipt = { ...restored.repo.data.operations[0], id: 'second' }
  await restored.repo.saveExecutionReceipt(receipt)
  assert.equal(restored.repo.data.conversations, before)
  assert.equal(restored.repo.data.operations.length, 2)
  await restored.repo.deleteConversation(chat.id)
  assert.equal(restored.repo.activeConversationId, null)
  assert.equal(restored.pane.runtime, null)
  assert.deepEqual(restored.repo.data.operations, [])
  await assert.rejects(restored.repo.saveExecutionReceipt(receipt), { code: 'invalid_contract' })
  await assert.rejects(restored.repo.deleteConversation(chat.id), /history_not_found/)
})
