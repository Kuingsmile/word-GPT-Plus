interface Segment {
  range: Word.Range
  start: number
  end: number
  text: string
}

/** Some hosts omit pictures from Range.text. Use the actual picture endpoints to edit nearby text. */
export function pictureSegments(range: Word.Range, pictures: Word.InlinePicture[]) {
  const ranges = Array.from({ length: pictures.length + 1 }, (_, i) => {
    const from = i ? pictures[i - 1]!.getRange('End') : range.getRange('Start')
    const to = i < pictures.length ? pictures[i]!.getRange('Start') : range.getRange('End')
    return from.expandTo(to).load('text')
  })
  return (): Segment[] => {
    const texts = ranges.map(part => part.text)
    const markerWidth = (range.text.length - texts.reduce((n, text) => n + text.length, 0)) / pictures.length
    // A host-specific picture marker should never prevent reading the rest of the story.
    // If its position cannot be mapped, expose the text but no editable spans for this range.
    if (markerWidth < 0 || !Number.isInteger(markerWidth)) return []
    const marker = range.text.slice(texts[0]!.length, texts[0]!.length + markerWidth)
    if (texts.join(marker) !== range.text) return []
    let offset = 0
    return ranges.map(part => {
      const start = offset
      const end = start + part.text.length
      offset = end + marker.length
      return { range: part, start, end, text: part.text }
    })
  }
}
