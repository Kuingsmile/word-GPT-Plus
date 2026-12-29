import { ContextFailure, type LabeledReference, type ReferenceSource } from '@word-gpt-plus/core'

type ReferenceEntry = { source: ReferenceSource; selected: boolean }

/** New references are included immediately and remain available when switching models. */
export class SourceSelection {
  entries: ReferenceEntry[] = []
  reading = false

  clear() {
    this.reading = false
    this.entries = []
  }
  get selected() {
    return this.entries.filter(entry => entry.selected)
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
    return this.selected.map(({ source }, index) => ({ label: 'S' + (index + 1), source }))
  }
}
