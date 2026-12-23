import { ExecutionFailure, type ExecutionResult, type PlannedChange } from '@word-gpt-plus/core'

import { type NativeEditContext } from './edit-context.ts'
import { failure, type OwnedRevisions, unchanged } from './execution-state.ts'
import { afterInsertion } from './inserted-text.ts'
import { readLive } from './live-ranges.ts'
import { readVerifiedRevisions } from './native-revisions.ts'
import { type ParagraphState } from './native-targets.ts'
import { inspectPictureParagraph } from './picture-paragraph.ts'
import { inspectTrackedText } from './tracked-text.ts'

export async function classifyText(
  session: NativeEditContext,
  state: ParagraphState,
  expected: string,
  style: string,
  before: string,
  syncFailed: boolean,
  edit?: { change: PlannedChange; start: number; original: string; replacement: string },
): Promise<ExecutionResult> {
  try {
    await session.active()
    return await Word.run(session.seed.root, async context => {
      const trackedEdit = session.nativeTracking ? edit : undefined
      const inserted =
        edit && !trackedEdit && !state.cell
          ? afterInsertion(session.insertedText.get(state), edit.start, edit.original, edit.replacement)
          : undefined
      const current = await readLive(session, context, undefined, { state, inserted })
      const live = current.find(s => s.state === state)!
      const othersMatch = current.every(s => s.state === state || unchanged(s))
      let owned: OwnedRevisions | undefined
      if (trackedEdit && othersMatch && live.style === style && (live.text === expected || !live.plain)) {
        const proof = inspectTrackedText(
          live.xml,
          state.text,
          expected,
          trackedEdit.start,
          trackedEdit.original,
          trackedEdit.replacement,
        )
        if (proof.style !== null && proof.style !== style) throw new ExecutionFailure('postcondition_failed')
        owned = {
          state,
          before: state.text,
          after: expected,
          start: trackedEdit.start,
          removed: trackedEdit.original,
          added: trackedEdit.replacement,
          proof,
        }
        await readVerifiedRevisions(context, live.range, owned.proof, () => session.identity())
        live.text = proof.current
      }
      await session.safety(
        context,
        current.map(s => s.range),
        () => {},
        session.revisionEvidence(current, owned),
      )
      const final = await readLive(session, context, undefined, { state, inserted, tracked: owned })
      if (
        final.some(
          s =>
            s.rich !== current.find(c => c.state === s.state)!.rich ||
            s.text !== current.find(c => c.state === s.state)!.text ||
            s.style !== current.find(c => c.state === s.state)!.style ||
            s.cell?.anchor.tableFingerprint !== current.find(c => c.state === s.state)!.cell?.anchor.tableFingerprint,
        )
      )
        throw new ExecutionFailure('postcondition_failed')
      const pictures =
        state.pictures && edit && live.text === expected ? inspectPictureParagraph(live.xml, live.text, inserted) : null
      if (pictures && state.pictures && edit) {
        const index = edit.change.textSpan!
        const delta = edit.replacement.length - edit.original.length
        const expectedSpans = state.pictures.textSpans.map(({ start, end }, i) => ({
          start: i > index ? start + delta : start,
          end: i >= index ? end + delta : end,
        }))
        if (
          JSON.stringify(pictures.textSpans) !== JSON.stringify(expectedSpans) ||
          (await pictures.structure()) !== state.pictures.structure
        )
          throw new ExecutionFailure('postcondition_failed')
      }
      if (
        othersMatch &&
        live.text === expected &&
        live.style === style &&
        (trackedEdit ? !!owned : state.pictures ? !!pictures : live.plain) &&
        live.cell?.structure === state.cell?.structure
      ) {
        Object.assign(state, { text: live.text, style: live.style, rich: live.rich })
        if (pictures && state.pictures) state.pictures.textSpans = pictures.textSpans
        if (inserted) session.insertedText.set(state, inserted)
        if (owned && trackedEdit) session.tracked.set(trackedEdit.change.id, owned)
        return {
          status: 'applied',
          code: syncFailed ? 'sync_failed' : 'ok',
          dispatched: true,
          syncFailed,
          before,
          after: live.cell?.anchor.tableFingerprint ?? live.rich,
        }
      }
      if (current.every(unchanged))
        return failure(
          syncFailed ? 'sync_failed' : 'postcondition_failed',
          before,
          live.cell?.anchor.tableFingerprint ?? live.rich,
          'failed',
          syncFailed,
        )
      return failure(
        'postcondition_failed',
        before,
        live.cell?.anchor.tableFingerprint ?? live.rich,
        'unknown',
        syncFailed,
      )
    })
  } catch {
    return failure('postcondition_failed', before, null, 'unknown', syncFailed)
  }
}
