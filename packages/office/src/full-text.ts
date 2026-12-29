import type { CurrentDocument } from '@word-gpt-plus/core'

/** One round trip for the automatic chat attachment, including a blank document or collapsed cursor. */
export async function readFullText(host: Word.Document, sync: () => Promise<void>): Promise<CurrentDocument> {
  const body = host.body.getRange('Content')
  const selection = host.getSelection()
  body.load('text')
  selection.load('text')
  await sync()
  return { body: body.text, selection: selection.text }
}
