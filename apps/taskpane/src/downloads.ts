import type { Conversation } from '@word-gpt-plus/core'
import type { DeepReadonly } from 'vue'

export function downloadText(text: string, filename: string): void {
  const type = filename.endsWith('.json')
    ? 'application/json'
    : filename.endsWith('.md')
      ? 'text/markdown'
      : 'text/plain'
  downloadBlob(new Blob([text], { type: type + ';charset=utf-8' }), filename)
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

// Plain-text transcripts include the visible conversation, never system instructions or raw tool records.
export function transcriptText(conversation: DeepReadonly<Conversation>, roleName: (role: string) => string): string {
  const lines = [conversation.title]
  for (const turn of conversation.turns) {
    if (!['user', 'assistant'].includes(turn.role)) continue
    const text = turn.parts
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('\n')
    if (text) lines.push(roleName(turn.role) + '\n' + text)
  }
  return lines.join('\n\n') + '\n'
}
export function downloadChat(conversation: DeepReadonly<Conversation>, roleName: (role: string) => string): void {
  downloadText(
    transcriptText(conversation, roleName),
    'word-gpt-plus-chat-' + conversation.updatedAt.slice(0, 10) + '.txt',
  )
}
