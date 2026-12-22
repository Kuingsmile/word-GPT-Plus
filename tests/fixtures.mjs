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
    contextCeiling: { contextTokens: 32768, outputTokens: 1024 },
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
export const messages = input => input.conversation.turns.flatMap(t => t.parts.map(p => p.text))
