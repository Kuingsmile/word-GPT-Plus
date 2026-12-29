import type { WordEdit } from '@word-gpt-plus/core'

type Insertion = Extract<WordEdit, { kind: 'insert_content' }>

export async function insertionXml(input: Insertion) {
  if (input.format !== 'markdown') return
  const [{ convertNewContent }, { compileNewContent }] = await Promise.all([
    import('@word-gpt-plus/core/markdown'),
    import('./new-content-ooxml.ts'),
  ])
  return compileNewContent(convertNewContent(input.text, 'markdown'))
}

/** A collapsed selection inserts at the cursor. No document read or paragraph markup is needed. */
export function insertContent(host: Word.Document, { mode, text }: Insertion, xml: string | undefined) {
  if (mode === 'replace' || mode === 'append') {
    const selection = host.getSelection()
    const range = mode === 'append' ? selection.getRange('End') : selection
    const location = mode === 'replace' ? 'Replace' : 'Start'
    if (xml) range.insertOoxml(xml, location)
    else range.insertText(text, location)
    return
  }
  const content = xml ? '' : text
  const paragraph =
    mode === 'start' || mode === 'end'
      ? host.body.insertParagraph(content, mode === 'start' ? 'Start' : 'End')
      : host.getSelection().insertParagraph(content, mode === 'before' ? 'Before' : 'After')
  if (xml) paragraph.getRange('Content').insertOoxml(xml, 'Replace')
}
