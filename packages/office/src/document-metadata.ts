import {
  ContextFailure,
  type ContextScope,
  type DocumentComments,
  type DocumentProperties,
  utf8Bytes,
} from '@word-gpt-plus/core'

import { readStoryBody, separateStory } from './story.ts'

/** Request only these four fields. Author, last editor, custom properties and paths stay in Word. */
export async function documentProperties(host: Word.Document, sync: () => Promise<void>): Promise<DocumentProperties> {
  const properties = host.properties
  properties.load('title,subject,category,keywords')
  await sync()
  const short = (value: string) => value.slice(0, 512)
  return {
    title: short(properties.title),
    subject: short(properties.subject),
    category: short(properties.category),
    keywords: short(properties.keywords),
  }
}

export async function documentComments(
  host: Word.Document,
  scope: ContextScope,
  sync: () => Promise<void>,
  budget: number,
): Promise<DocumentComments> {
  const body = separateStory(scope.mode) ? await readStoryBody(host, scope, sync) : host.body
  const range = scope.mode === 'selection' ? host.getSelection() : body.getRange('Content')
  const collection = range.getComments()
  const max = 50
  collection.load({ content: true, resolved: true, $top: max + 1 })
  await sync()
  const comments: DocumentComments['comments'] = []
  let bytes = 80
  for (const item of collection.items.slice(0, max)) {
    const comment = { content: item.content, resolved: item.resolved }
    bytes += utf8Bytes(JSON.stringify(JSON.stringify(comment))) + 1
    if (bytes > budget) break
    comments.push(comment)
  }
  if (!comments.length && collection.items.length) throw new ContextFailure('context_limit')
  return { comments, hasMore: comments.length < collection.items.length }
}
