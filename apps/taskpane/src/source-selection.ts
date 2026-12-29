import { ContextFailure, type ImagePart, type LabeledReference, type ReferenceSource } from '@word-gpt-plus/core'

type ReferenceEntry = { source: ReferenceSource; selected: boolean; image?: ImagePart }

/** New references are included immediately and remain available when switching models. */
export class SourceSelection {
  entries: ReferenceEntry[] = []
  private reader: AbortController | null = null
  problem: 'fileError' | 'pdfError' | 'failed' | '' = ''

  get reading() {
    return !!this.reader
  }
  cancel() {
    this.reader?.abort()
    this.reader = null
  }

  clear() {
    this.cancel()
    this.problem = ''
    this.entries = []
  }
  get selected() {
    return this.entries.filter(entry => entry.selected)
  }
  get images() {
    return this.selected.flatMap(entry => (entry.image ? [entry.image] : []))
  }
  // A paste made while Word is reading belongs to the next message.
  consumeImages(sent: readonly ImagePart[]) {
    const images = new Set(sent)
    this.entries = this.entries.filter(entry => !entry.image || !images.has(entry.image))
  }
  // Picker, drop and clipboard all use the same cancellable, sequential parser.
  async attach(files: File[]) {
    if (this.reader || !files.length) return
    this.reader = new AbortController()
    const { signal } = this.reader
    this.problem = ''
    try {
      const { readImage, readReferenceFile } = await import('./reference-file.ts')
      for (const file of files) {
        if (signal.aborted) return
        try {
          if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
            const image = await readImage(file, signal)
            if (signal.aborted) return
            const source: ReferenceSource = { id: crypto.randomUUID(), title: file.name, excerpt: '', origin: 'file' }
            this.entries = [...this.entries, { source, image, selected: true }]
          } else {
            const text = await readReferenceFile(file, signal)
            if (signal.aborted) return
            this.paste(file.name, text, 'file')
          }
        } catch {
          if (signal.aborted) return
          this.problem = /\.pdf$/i.test(file.name) ? 'pdfError' : 'fileError'
        }
      }
    } catch {
      if (!signal.aborted) this.problem = 'fileError'
    } finally {
      if (!signal.aborted) this.reader = null
    }
  }
  remove(id: string) {
    this.entries = this.entries.filter(entry => entry.source.id !== id)
  }
  choose(id: string, selected: boolean) {
    this.entries = this.entries.map(entry => (entry.source.id === id ? { ...entry, selected } : entry))
  }
  paste(title: string, text: string, origin: ReferenceSource['origin'] = 'pasted') {
    if (!title.trim() || !text.trim() || text.includes('\0')) throw new ContextFailure('context_empty')
    const source = { id: crypto.randomUUID(), title: title.trim(), excerpt: text, origin }
    this.entries = [...this.entries, { source, selected: true }]
  }
  resolve(): LabeledReference[] {
    return this.selected
      .filter(entry => !entry.image)
      .map(({ source }, index) => ({ label: 'S' + (index + 1), source }))
  }
}
