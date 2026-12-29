import type { EditExecutionPort, LibraryRecipe, Settings, StructuralWordPort } from '@word-gpt-plus/core'

export type Workflow = 'ask' | 'agent'
export type PaneWordPort = StructuralWordPort & EditExecutionPort

export function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`
}

export function requestInstructions(workflow: Workflow, settings: Settings, recipe: LibraryRecipe | null): string {
  return [
    workflow === 'agent'
      ? 'Use the available tools for the user’s task. Word editing tools apply changes directly. Report the actual results.'
      : 'Answer the user using the conversation and any attached material.',
    `Reply language: ${settings.replyLanguage}.`,
    recipe?.systemPrompt ?? settings.defaultSystemPrompt,
  ]
    .filter(Boolean)
    .join('\n')
}
