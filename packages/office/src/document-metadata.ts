import { type AgentRead, type DocumentComment, type DocumentProperties } from '@word-gpt-plus/core'

import { readStoryBody } from './story.ts'

export async function documentProperties(host: Word.Document, sync: () => Promise<void>): Promise<DocumentProperties> {
  const properties = host.properties
  properties.load('title,subject,category,keywords')
  await sync()
  const { title, subject, category, keywords } = properties
  return { title, subject, category, keywords }
}

export async function documentComments(
  host: Word.Document,
  request: AgentRead,
  sync: () => Promise<void>,
): Promise<DocumentComment[]> {
  const range =
    request.scope === 'selection' ? host.getSelection() : (await readStoryBody(host, request, sync)).getRange('Content')
  const collection = range.getComments()
  collection.load({ content: true, resolved: true })
  await sync()
  return collection.items.map(({ content, resolved }) => ({ content, resolved }))
}
