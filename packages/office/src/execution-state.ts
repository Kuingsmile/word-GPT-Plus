import { type ExecutionResult, type OrganizationState } from '@word-gpt-plus/core'

import { type InsertedSpan } from './inserted-text.ts'
import { type CellProof, type ParagraphState } from './native-targets.ts'
import { type TrackedTextProof } from './tracked-text.ts'

export const onSide = (relation: string, side: 'Before' | 'After') => [side, `Adjacent${side}`].includes(relation)
export interface LiveState {
  state: ParagraphState
  paragraph: Word.Paragraph
  range: Word.Range
  inlinePictures: Word.InlinePictureCollection
  text: string
  rich: string
  style: string
  plain: boolean
  xml: string
  organization?: OrganizationState
  table?: Word.Table
  cell?: CellProof
}
export interface OwnedRevisions {
  state: ParagraphState
  before: string
  after: string
  start: number
  removed: string
  added: string
  proof: TrackedTextProof
}
export interface PendingReadback {
  state: ParagraphState
  inserted?: InsertedSpan[] | undefined
  tracked?: OwnedRevisions | undefined
}
export const unchanged = (live: LiveState) =>
  live.text === live.state.text &&
  live.rich === live.state.rich &&
  live.style === live.state.style &&
  live.cell?.anchor.tableFingerprint === live.state.cell?.anchor.tableFingerprint
export const failure = (
  code: 'sync_failed' | 'postcondition_failed',
  before: string,
  after: string | null,
  status: ExecutionResult['status'],
  syncFailed: boolean,
): ExecutionResult => ({
  status,
  code,
  dispatched: true,
  syncFailed,
  before,
  after,
})
