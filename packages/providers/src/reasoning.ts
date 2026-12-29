import type { Piece } from './shared.ts'

// A tag can be split at any byte boundary. Hold back only a possible tag prefix,
// so thinking is never briefly shown as a reply (even on cancellation).
export async function* separateThinking(stream: AsyncIterable<Piece>): AsyncGenerator<Piece> {
  let carry = ''
  let thinking = false
  for await (const piece of stream) {
    if (piece.type !== 'text') {
      if (piece.type === 'finish' && carry) {
        yield { type: thinking ? 'reasoning' : 'text', text: carry }
        carry = ''
      }
      yield piece
      continue
    }
    carry += piece.text
    while (carry) {
      const tag = thinking ? '</think>' : '<think>'
      const at = carry.search(thinking ? /<\/think>/i : /<think>/i)
      let end = at
      if (at === -1) {
        end = carry.length
        const tail = carry.lastIndexOf('<')
        if (tail !== -1 && tag.startsWith(carry.slice(tail).toLowerCase())) end = tail
      }
      if (end) yield { type: thinking ? 'reasoning' : 'text', text: carry.slice(0, end) }
      if (at === -1) {
        carry = carry.slice(end)
        break
      }
      carry = carry.slice(at + tag.length)
      thinking = !thinking
    }
  }
}
