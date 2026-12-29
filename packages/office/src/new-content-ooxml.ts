import type { RichContent } from '@word-gpt-plus/core'

import { newContentParts, pkg } from './word-parts.ts'

/** Flat OPC for insertion into the current document. Standalone file styles never enter this path. */
export function compileNewContent(input: RichContent): string {
  const parts = newContentParts(input).map(part => {
    const data =
      'xml' in part ? `<pkg:xmlData>${part.xml}</pkg:xmlData>` : `<pkg:binaryData>${part.base64}</pkg:binaryData>`
    return `<pkg:part pkg:name="${part.name}" pkg:contentType="${part.type}">${data}</pkg:part>`
  })
  return `<pkg:package xmlns:pkg="${pkg}">${parts.join('')}</pkg:package>`
}
