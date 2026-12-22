import {
  type ContentFormat,
  defaultContextScope,
  type DraftPlacement,
  draftPlacements,
  InsertionPreferenceSchema,
  planDraftInsertion,
  PlanningFailure,
  type Settings,
} from '@word-gpt-plus/core'
import { shallowReactive } from 'vue'

import type { ConversationController } from './conversation-controller.ts'
import { proposalFingerprint } from './document-pipeline.ts'
import { reviewMessages } from './locales/review.ts'

interface PaneDraft {
  local: boolean
  conversationId: string
  runId: string
  text: string
  original: string
}
type DraftDestination = Settings['insertionMode'] | Exclude<DraftPlacement, 'selection'>
const key = (conversationId: string, runId: string) => JSON.stringify([conversationId, runId])
// Model run IDs are nonempty. A single local draft can be resumed in each chat,
// including the untitled pane before a conversation has ever been saved.
const localKey = (conversationId: string) => key(conversationId, '')
type DraftOwner = Pick<
  ConversationController,
  'repository' | 'edits' | 'agentBusy' | 'runtime' | 'chatView' | 'message'
>

/** Text only, scoped to this open pane. Never carry a Word target, permission or preview between sessions. */
export class PaneDrafts {
  private readonly session: DraftOwner
  private readonly edited = shallowReactive(
    new Map<string, { conversationId: string; text: string; format: ContentFormat }>(),
  )
  private readonly messages = shallowReactive(new Map<string, string>())
  private current: PaneDraft | null = null
  binding = false
  format: ContentFormat = 'plain'
  private destinationOverride: DraftDestination | null = null

  constructor(
    session: DraftOwner,
    private readonly ensureSession: () => Promise<void>,
  ) {
    this.session = session
  }

  get active(): Readonly<PaneDraft> | null {
    return this.current
  }
  get modified(): boolean {
    return !!this.current && this.current.original !== this.current.text
  }
  get message(): string {
    return this.messages.get(this.session.runtime?.conversationId ?? '') ?? ''
  }
  setMessage(value: string): void {
    const id = this.session.runtime?.conversationId ?? ''
    if (value) this.messages.set(id, value)
    else this.messages.delete(id)
  }
  hasMessage(id: string): boolean {
    return this.messages.has(id)
  }
  hasRevision(conversationId: string, runId?: string): boolean {
    return !!runId && this.edited.has(key(conversationId, runId))
  }
  get hasLocalDraft(): boolean {
    return this.edited.has(localKey(this.session.runtime?.conversationId ?? ''))
  }
  promoteUntitled(): void {
    const text = this.messages.get('')
    if (text && this.session.runtime) {
      this.messages.delete('')
      this.setMessage(text)
    }
    const local = this.edited.get(localKey(''))
    const conversationId = this.session.runtime?.conversationId
    if (local && conversationId) {
      this.edited.delete(localKey(''))
      this.edited.set(localKey(conversationId), { ...local, conversationId })
      if (this.current?.local && !this.current.conversationId) this.current = { ...this.current, conversationId }
    }
  }
  prune(ids: ReadonlySet<string>): void {
    for (const id of this.messages.keys()) if (id && !ids.has(id)) this.messages.delete(id)
    for (const [id, entry] of this.edited)
      if (entry.conversationId && !ids.has(entry.conversationId)) this.edited.delete(id)
  }
  clear(): void {
    this.hide()
    this.edited.clear()
    this.messages.clear()
  }
  hide(): void {
    this.current = null
    this.format = 'plain'
    this.destinationOverride = null
  }
  get destination(): DraftDestination {
    return this.destinationOverride ?? this.session.repository.settings.insertionMode
  }
  setDestination(value: string): void {
    const destination =
      draftPlacements.find(position => position === value) ?? InsertionPreferenceSchema.safeParse(value).data
    if (!destination || this.destination === destination || this.session.edits.reviewing || this.session.edits.applying)
      return
    this.session.edits.invalidate()
    this.destinationOverride = destination
  }
  setFormat(format: ContentFormat): void {
    if (format !== 'plain' && format !== 'markdown') return
    this.session.edits.invalidate()
    this.format = format
    this.remember()
  }
  private remember(): void {
    if (!this.current) return
    const { conversationId, runId, text } = this.current
    const id = this.current.local ? localKey(conversationId) : key(conversationId, runId)
    if (this.modified || (!this.current.local && this.format !== 'plain'))
      this.edited.set(id, { conversationId, text, format: this.format })
    else this.edited.delete(id)
  }
  private get reviewText() {
    return reviewMessages(this.session.repository.settings.language)
  }
  private get busy(): boolean {
    return (
      this.binding ||
      this.session.edits.applying ||
      this.session.edits.reviewing ||
      !!this.session.runtime?.activeRunId ||
      this.session.agentBusy
    )
  }
  openLocal(): void {
    if (this.busy) return
    this.session.edits.invalidate()
    const conversationId = this.session.runtime?.conversationId ?? ''
    const saved = this.edited.get(localKey(conversationId))
    this.destinationOverride = null
    this.format = saved?.format ?? 'plain'
    this.current = {
      local: true,
      conversationId,
      runId: 'draft_' + crypto.randomUUID().replaceAll('-', ''),
      original: '',
      text: saved?.text ?? '',
    }
  }
  open(turnId: string): void {
    if (this.busy) return
    const view = this.session.chatView
    const turn = view?.conversation.turns.find(t => t.id === turnId && t.role === 'assistant')
    const outcome = view?.outcomes.find(o => o.assistantTurnId === turnId)
    if (!view || !turn || outcome?.outcome !== 'completed' || outcome.proposal)
      throw new PlanningFailure('proposal_unsupported')
    const text = turn.parts
      .filter(p => p.type === 'text')
      .map(p => p.text)
      .join('\n')
    if (!text.trim()) throw new PlanningFailure('proposal_invalid')
    this.session.edits.invalidate()
    const conversationId = view.conversation.id
    const runId = outcome.correlationId
    const saved = this.edited.get(key(conversationId, runId))
    this.destinationOverride = null
    this.format = saved?.format ?? 'plain'
    this.current = { local: false, text: saved?.text ?? text, original: text, conversationId, runId }
  }

  update(text: string | null): void {
    if (!this.current || this.busy) return
    this.session.edits.invalidate()
    if (text === null) this.hide()
    else {
      this.current = { ...this.current, text }
      this.remember()
    }
  }
  async prepareInsertion(): Promise<void> {
    if (this.busy) return
    const original = this.current
    if (!original) throw new PlanningFailure('proposal_stale')
    this.session.edits.invalidate()
    const destination = this.destination
    const placement = draftPlacements.find(position => position === destination)
    const mode = placement ? 'new_line' : InsertionPreferenceSchema.parse(destination)
    if (mode === 'none') {
      this.session.message = this.reviewText.noAction
      return
    }
    if (original.text === '') {
      this.session.message = this.reviewText.noChanges
      return
    }
    const port = this.session.edits.planningPort
    if (!port) throw new PlanningFailure('proposal_unsupported')
    const format = this.format
    // A Word review needs a conversation for its receipt. Writing, copying
    // and downloading a local draft do not create history or a connection.
    if (original.local && !this.session.runtime) {
      this.binding = true
      try {
        await this.ensureSession()
      } finally {
        this.binding = false
      }
    }
    const draft = this.current
    if (
      !draft ||
      this.session.runtime?.conversationId !== draft.conversationId ||
      draft.runId !== original.runId ||
      draft.text !== original.text ||
      this.format !== format ||
      this.destination !== destination ||
      port !== this.session.edits.planningPort ||
      this.busy
    )
      throw new PlanningFailure('proposal_stale')
    this.session.message = this.reviewText.preparing
    try {
      await this.session.edits.prepare(async signal => {
        const snapshot = await port.readForProposal(defaultContextScope(), '', signal, placement ?? 'draft')
        const plan = await planDraftInsertion(
          draft.text,
          mode,
          snapshot,
          {
            id: `proposal_${crypto.randomUUID().replaceAll('-', '')}`,
            conversationId: draft.conversationId,
            runId: draft.runId,
            createdAt: new Date().toISOString(),
          },
          proposalFingerprint,
          signal,
          format,
        )
        await port.assertPlanningFresh(snapshot, signal)
        if (
          signal.aborted ||
          draft !== this.current ||
          port !== this.session.edits.planningPort ||
          destination !== this.destination ||
          format !== this.format
        )
          throw new PlanningFailure('proposal_stale')
        this.session.edits.installProposal(plan, snapshot, 'draft', mode)
        this.session.message = this.reviewText.prepared
      })
    } catch (error) {
      this.session.message = this.reviewText.selectionNeeded
      throw error
    }
  }
}
