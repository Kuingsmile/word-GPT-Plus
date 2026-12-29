/** References belong to the open conversation. Attachment text stays out of stored turns. */
export interface ReferenceSource {
  id: string
  title: string
  excerpt: string
  origin: 'pasted' | 'file'
}

export interface LabeledReference {
  label: string
  source: ReferenceSource
}
