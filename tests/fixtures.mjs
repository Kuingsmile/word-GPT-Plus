import { ConversationController } from '../apps/taskpane/src/conversation-controller.ts'
import { WorkspaceRepository } from '../apps/taskpane/src/data/repository.ts'
import { emptyWorkspace } from '../packages/core/src/persistence.ts'

export const at = '2026-01-01T00:00:00.000Z'

export async function workspace(t, backend = {}) {
  let next = 0
  const repo = new WorkspaceRepository(
    {
      read: async () => emptyWorkspace(),
      readCredential: async () => undefined,
      commit: async () => {},
      saveConversation: async () => {},
      close() {},
      ...backend,
    },
    () => at,
    () => 'chat_' + ++next,
  )
  const pane = ConversationController.create(repo)
  t.after(() => {
    pane.dispose()
    repo.dispose()
  })
  await repo.open()
  return { pane, repo }
}

export function transport(...streams) {
  const calls = []
  return {
    calls,
    endpointId: 'endpoint',
    label: 'Test',
    toolsSupported: true,
    async *stream(input, signal) {
      calls.push(input)
      let sequence = 0
      const event = data => ({
        schemaVersion: 1,
        kind: 'run_event',
        id: 'event_' + sequence,
        at,
        sequence: sequence++,
        runId: input.runId,
        conversationId: input.conversation.id,
        ...data,
      })
      yield event({ type: 'started' })
      const items = streams.shift()
      if (typeof items === 'function') {
        for await (const item of items(signal)) yield event(item)
      } else {
        for (const item of items ?? []) yield event(item)
      }
    },
  }
}
export const answer = (text = 'Result') => [
  { type: 'text_delta', text },
  { type: 'completed', finishReason: 'stop' },
]
export function word(overrides = {}) {
  const writes = []
  const reads = []
  const navigated = []
  return {
    adapterKind: 'test',
    writes,
    reads,
    navigated,
    async readContext() {
      return { body: 'Opening paragraph.\nConclusion.', selection: 'Conclusion.' }
    },
    async read(request) {
      reads.push(request)
      const scope = request.scope ?? 'document'
      return {
        scope,
        blocks: [
          {
            targetId: 'target_' + reads.length,
            type: 'paragraph',
            ordinal: 0,
            text: scope + ' text',
            heading: 0,
            path: [],
            list: null,
          },
        ],
      }
    },
    async navigate(id, signal, position) {
      navigated.push({ id, position })
    },
    async readProperties() {
      return { title: 'Document title', subject: 'Subject', category: 'Memo', keywords: '' }
    },
    async readComments({ scope }) {
      return [{ content: 'Comment on ' + scope, resolved: false }]
    },
    async inspectTable({ table, row, column }) {
      return {
        targetId: 'cell_' + (table ?? 1),
        text: 'Old cell',
        row,
        column,
        rows: 1,
        columns: 1,
        cells: [['Old cell']],
      }
    },
    async apply(edit) {
      writes.push(edit)
      return 1
    },
    releaseTargets() {},
    dispose() {},
    ...overrides,
  }
}

export const messages = input => input.conversation.turns.flatMap(t => t.parts.map(p => p.text))
