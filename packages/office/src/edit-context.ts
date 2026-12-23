import {
  type EditPlan,
  ExecutionFailure,
  type ExecutionGuard,
  type NativeRevision,
  type PlanningSnapshot,
  type TrackingReport,
} from '@word-gpt-plus/core'

import { type LiveState, type OwnedRevisions } from './execution-state.ts'
import { type InsertedSpan } from './inserted-text.ts'
import { matchRevisions } from './native-revisions.ts'
import {
  acquireNativeTargets,
  captureRangeGuards,
  type NativeWriteSeed,
  type ParagraphState,
  type RangeGuard,
} from './native-targets.ts'
import { type TrackedTextProof } from './tracked-text.ts'
import { TrackingModeSession } from './tracking-mode.ts'

const consumed = new WeakMap<Office.Document, Set<string>>()
/** Private state for one acquired plan, also retained for exact readback and recovery. */
export class NativeEditContext {
  beginOperation() {
    this.started = performance.now()
  }
  get recoverySupported(): boolean {
    return (
      this.plan.proposal.tracking !== 'native' &&
      this.plan.proposal.changes.every(c => c.preservation === 'plain_text_only')
    )
  }
  readonly tracked = new Map<string, OwnedRevisions>()
  private readonly tracking: TrackingModeSession | undefined
  get nativeTracking(): boolean {
    return !!this.tracking
  }
  get trackingReport(): TrackingReport | undefined {
    return this.tracking?.report
  }
  get revisions(): NativeRevision[] {
    return [...this.tracked.entries()].flatMap(([changeId, owned]) =>
      owned.proof.revisions.map((r, index) => ({ ...r, changeId, index })),
    )
  }
  states = new Map<string, ParagraphState>()
  readonly insertedText = new Map<ParagraphState, InsertedSpan[]>()
  guards: RangeGuard[] = []
  readonly originals = new Map<string, { text: string; style: string }>()
  private started = performance.now()
  owned: Word.Range[] = []
  constructor(
    readonly seed: NativeWriteSeed,
    private readonly plan: EditPlan,
    readonly snapshot: PlanningSnapshot,
  ) {
    this.tracking = plan.proposal.tracking === 'native' ? new TrackingModeSession() : undefined
  }
  identity(): void {
    if (Office.context.document !== this.seed.document || Office.context.document.url !== this.seed.url)
      throw new ExecutionFailure('stale_target')
  }
  async active(guard?: ExecutionGuard): Promise<void> {
    this.identity()
    // A fresh ambient context is used only to prove identity, never as a mutation target.
    // This also fences a switch that reuses the Common Document object and an empty URL.
    try {
      await Word.run(async context => {
        const paragraphs = [...this.states.values()].map(state => {
          const paragraph = context.document.getParagraphByUniqueLocalId(state.id)
          paragraph.load('uniqueLocalId')
          return { state, paragraph }
        })
        await context.sync()
        this.identity()
        guard?.()
        if (paragraphs.some(p => p.paragraph.uniqueLocalId !== p.state.id)) throw new ExecutionFailure('stale_target')
      })
    } catch (error) {
      throw error instanceof ExecutionFailure ? error : new ExecutionFailure('stale_target')
    }
  }
  check(guard: ExecutionGuard): void {
    this.identity()
    guard()
    if (performance.now() - this.started > 180_000) throw new ExecutionFailure('unsupported')
    if (Office.context.document.mode !== Office.DocumentMode.ReadWrite) throw new ExecutionFailure('permission_denied')
    if (
      !Office.context.requirements.isSetSupported('WordApi', '1.6') ||
      !Office.context.requirements.isSetSupported('WordApiDesktop', '1.4')
    )
      throw new ExecutionFailure('unsupported')
  }
  async safety(
    context: Word.RequestContext,
    ranges: Word.Range[],
    guard: ExecutionGuard,
    expectedRevisions: TrackedTextProof['revisions'][] = [],
  ): Promise<void> {
    this.check(guard)
    const document = context.document
    if (this.snapshot.evidence.story !== 'body') await this.storySafety(context, guard)
    document.load('protectionType,changeTrackingMode')
    const inspected = ranges.map(range => {
      const control = range.parentContentControlOrNullObject
      control.load('isNullObject')
      const bookmarks = range.getBookmarks(true, true),
        comments = range.getComments(),
        revisions = range.getTrackedChanges()
      comments.load('items/id')
      revisions.load(this.nativeTracking ? 'items/author,items/date,items/text,items/type' : 'items/type')
      return { control, bookmarks, comments, revisions }
    })
    await context.sync()
    this.check(guard)
    if (document.protectionType !== 'NoProtection') throw new ExecutionFailure('protected_content')
    if (this.tracking) this.tracking.observe(document.changeTrackingMode)
    else if (document.changeTrackingMode !== 'Off') throw new ExecutionFailure('unsupported')
    for (const [index, value] of inspected.entries()) {
      if (!value.control.isNullObject || value.bookmarks.value.length || value.comments.items.length)
        throw new ExecutionFailure('protected_content')
      const expected = expectedRevisions[index] ?? []
      if (!expected.length && value.revisions.items.length) throw new ExecutionFailure('protected_content')
      matchRevisions(value.revisions.items, expected)
    }
  }
  private async storySafety(context: Word.RequestContext, guard: ExecutionGuard): Promise<void> {
    const scope = this.snapshot.evidence.scope
    if (
      !['header', 'footer'].includes(scope.mode) ||
      scope.section !== 0 ||
      this.nativeTracking ||
      this.plan.proposal.changes.some(
        c => !['replace_text', 'insert_text', 'delete_text', 'set_style'].includes(c.suggestion.operation),
      )
    )
      throw new ExecutionFailure('unsupported')
    const section = context.document.sections.getFirstOrNullObject()
    section.load('isNullObject')
    const next = section.getNextOrNullObject()
    next.load('isNullObject')
    const variant = scope.variant === 'first' ? 'FirstPage' : scope.variant === 'even' ? 'EvenPages' : 'Primary'
    const story = (scope.mode === 'header' ? section.getHeader(variant) : section.getFooter(variant)).getRange(
      'Content',
    )
    const location = story.compareLocationWith(this.seed.root)
    await context.sync()
    this.check(guard)
    if (section.isNullObject || !next.isNullObject || location.value !== 'Equal')
      throw new ExecutionFailure('unsupported')
  }
  revisionEvidence(live: LiveState[], candidate?: OwnedRevisions): TrackedTextProof['revisions'][] {
    return live.map(
      item =>
        (candidate?.state === item.state ? candidate : [...this.tracked.values()].find(t => t.state === item.state))
          ?.proof.revisions ?? [],
    )
  }
  async acquire(guard: ExecutionGuard): Promise<void> {
    this.seed.check()
    this.check(guard)
    if (!['body', 'header', 'footer'].includes(this.snapshot.evidence.story)) throw new ExecutionFailure('unsupported')
    const key = this.plan.contentFingerprint
    const used = consumed.get(this.seed.document) ?? new Set<string>()
    if (used.has(key)) throw new ExecutionFailure('duplicate_invocation')
    if (used.size >= 2048) throw new ExecutionFailure('unsupported')
    await Word.run(this.seed.root, async context => {
      const changes = this.plan.proposal.changes.filter(c => this.plan.order.includes(c.id))
      if (
        this.nativeTracking &&
        (changes.some(c => !['replace_text', 'insert_text', 'delete_text'].includes(c.suggestion.operation)) ||
          new Set(changes.map(c => c.target.blockId)).size !== changes.length)
      )
        throw new ExecutionFailure('unsupported')
      if (
        changes.some(
          c =>
            !['insert_content', 'organize'].includes(c.suggestion.operation) &&
            /[\r\n\t\f]/.test(c.original + c.replacement),
        )
      )
        throw new ExecutionFailure('unsupported')
      if (changes.some(c => c.suggestion.operation === 'insert_content') && changes.length !== 1)
        throw new ExecutionFailure('unsupported')
      const check = () => {
        this.seed.check()
        this.check(guard)
      }
      const { states, ranges, neighbors } = await acquireNativeTargets(
        context,
        this.seed,
        changes,
        this.snapshot.evidence,
        this.nativeTracking,
        check,
      )
      this.states = states
      await this.safety(context, ranges, guard)
      check()
      this.guards = await captureRangeGuards(context, this.seed, this.snapshot.evidence, ranges, neighbors, check)
      // Recovery must not depend on planning proxies which the read port releases on invalidation.
      const root = this.seed.root.getRange('Whole').track()
      this.owned.push(root)
      if (this.seed.selection) {
        this.seed.selection = this.seed.selection.getRange('Whole').track()
        this.owned.push(this.seed.selection)
      }
      this.guards = this.guards.map(g => {
        const range = g.range.getRange('Whole').track()
        this.owned.push(range)
        return { ...g, range }
      })
      await context.sync()
      this.seed.root = root
    })
    await this.active(guard)
    this.seed.check()
    this.check(guard)
    used.add(key)
    consumed.set(this.seed.document, used)
    this.seed.targets.clear()
    this.seed.guards = []
  }
  async release(): Promise<void> {
    if (!this.owned.length) return
    const ranges = this.owned
    this.owned = []
    await Word.run(ranges, async context => {
      for (const range of ranges) range.untrack()
      await context.sync()
    })
  }
  /** Recheck protection on both sides of the temporary mode change. */
  async beginTracking(context: Word.RequestContext, guard: ExecutionGuard): Promise<void> {
    if (!this.tracking || this.tracking.active) return
    await this.safety(context, [], guard)
    this.check(guard)
    await this.tracking.begin(context)
    await this.safety(context, [], guard)
  }
  /** Cleanup deliberately survives Stop and revocation. Identity and write access still apply. */
  async finishTracking(): Promise<void> {
    const tracking = this.tracking
    if (!tracking?.report) return
    try {
      await this.active()
      await Word.run(this.seed.root, context =>
        tracking.restore(
          context,
          () => this.identity(),
          () => Office.context.document.mode === Office.DocumentMode.ReadWrite,
        ),
      )
    } catch {
      tracking.failed()
    }
  }
}
