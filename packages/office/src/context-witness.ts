import {
  ContextFailure,
  contextLimits,
  type GroundedSource,
  type PlanningTarget,
  type StructuralSnapshot,
} from '@word-gpt-plus/core'

import { contextMarkupFingerprint } from './context-markup.ts'
import { readCompleteText } from './full-text.ts'
import { type HeadingGuard, inside, verifyParagraphPositions } from './paragraph-window.ts'
import { queuePageIndices, queueParagraphInfo } from './range-metadata.ts'
import { readStoryBody, separateStory } from './story.ts'

export interface Witness {
  range: Word.Range
  text: string
  rich: string
  before: Word.Range | null
  after: Word.Range | null
}
export interface Observation {
  snapshot: StructuralSnapshot
  witnesses: Map<number, Witness>
  guards: HeadingGuard[]
  root: Word.Range
  selection?: Word.Range
  local?: PlanningTarget['local']
  document: Office.Document
  url: string
  epoch: number
}

export function trackedRanges(observation: Pick<Observation, 'root' | 'selection' | 'guards' | 'witnesses'>) {
  return [
    observation.root,
    ...(observation.selection ? [observation.selection] : []),
    ...observation.guards.map(g => g.range),
    ...[...observation.witnesses.values()].flatMap(w =>
      [w.range, w.before, w.after].filter((r): r is Word.Range => r !== null),
    ),
  ]
}
export function checkObservation(observation: Observation, check: () => void) {
  check()
  if (Office.context.document !== observation.document || Office.context.document.url !== observation.url)
    throw new ContextFailure('context_stale')
}

export async function verifyObservation(observation: Observation, check: () => void) {
  checkObservation(observation, check)
  const witnesses = [...observation.witnesses.entries()]
  await Word.run(trackedRanges(observation), async context => {
    const { scope } = observation.snapshot
    const target = observation.selection ?? witnesses[0]?.[1].range
    const sameSelection =
      scope.mode === 'selection' && target ? context.document.getSelection().compareLocationWith(target) : undefined
    const story = separateStory(scope.mode)
      ? await readStoryBody(context.document, scope, async () => {
          await context.sync()
          check()
        })
      : undefined
    if (scope.strategy === 'complete') {
      const sync = async () => {
        check()
        await context.sync()
        check()
      }
      const body = story ?? context.document.body
      const liveRoot = body.getRange('Content')
      const sameRoot = liveRoot.compareLocationWith(observation.root)
      const fresh = await readCompleteText(body, liveRoot, sync)
      if (
        sameRoot.value !== 'Equal' ||
        fresh.scanned !== observation.snapshot.scanned ||
        fresh.passages.length !== observation.snapshot.blocks.length ||
        fresh.passages.some(({ block }, i) => {
          const old = observation.snapshot.blocks[i]!
          return (
            block.ordinal !== old.ordinal ||
            block.endOrdinal !== old.endOrdinal ||
            block.text !== old.text ||
            block.richFingerprint !== old.richFingerprint
          )
        })
      )
        throw new ContextFailure('context_stale')
      const positions = fresh.passages.map(({ range, block }) =>
        range.compareLocationWith(observation.witnesses.get(block.ordinal)!.range),
      )
      await sync()
      if (positions.some(position => position.value !== 'Equal')) throw new ContextFailure('context_stale')
      return
    }
    const sameStory = story?.getRange('Content').compareLocationWith(observation.root)
    const reads = witnesses.map(([ordinal, witness]) => {
      const block = observation.snapshot.blocks.find(b => b.ordinal === ordinal)!
      witness.range.load('text')
      witness.before?.load('text')
      witness.after?.load('text')
      return {
        block,
        witness,
        info: queueParagraphInfo(witness.range, block.type),
        pages: block.pages ? queuePageIndices(witness.range) : undefined,
        markup: witness.range.getOoxml(),
        membership: witness.range.compareLocationWith(observation.root),
        selected:
          !observation.local && observation.selection ? witness.range.compareLocationWith(observation.selection) : null,
      }
    })
    const headings = observation.guards.map(guard => {
      guard.range.load('text')
      const paragraph = guard.range.paragraphs.getFirstOrNullObject()
      paragraph.load('outlineLevel')
      return { guard, paragraph, membership: guard.range.compareLocationWith(observation.root) }
    })
    await context.sync()
    check()
    if ((scope.mode === 'selection' && sameSelection?.value !== 'Equal') || (sameStory && sameStory.value !== 'Equal'))
      throw new ContextFailure('context_stale')
    for (const { block, witness, markup, membership, selected, info, pages } of reads) {
      const metadata = info?.()
      if (
        JSON.stringify(pages?.()) !== JSON.stringify(block.pages) ||
        metadata?.leftIndent !== block.leftIndent ||
        metadata?.firstLineIndent !== block.firstLineIndent ||
        (metadata && metadata.heading !== block.heading) ||
        JSON.stringify(metadata?.list ?? null) !== JSON.stringify(block.list) ||
        !inside(membership.value) ||
        (selected && !inside(selected.value)) ||
        witness.range.text !== witness.text ||
        markup.value.length > contextLimits.markup ||
        (await contextMarkupFingerprint(markup.value)) !== witness.rich ||
        (witness.before?.text.slice(-128) ?? '') !== block.before ||
        (witness.after?.text.slice(0, 128) ?? '') !== block.after
      )
        throw new ContextFailure('context_stale')
    }
    for (const { guard, paragraph, membership } of headings)
      if (
        !inside(membership.value) ||
        guard.range.text !== guard.text ||
        paragraph.isNullObject ||
        paragraph.outlineLevel !== guard.level
      )
        throw new ContextFailure('context_stale')
  })

  checkObservation(observation, check)
}

export async function verifyPlanningPositions(observation: Observation, targets: PlanningTarget[], check: () => void) {
  // Ordinals only detect movement of an already exact tracked witness; they never resolve a replacement target.

  check()
  const started = performance.now()
  const ranges = [observation.root, ...[...observation.witnesses.values()].map(w => w.range)]
  if (observation.selection) ranges.push(observation.selection)
  await Word.run(ranges, async context => {
    await verifyParagraphPositions(
      observation.root.paragraphs,
      targets
        .filter(target => target.contentSupport !== 'unsupported' || target.organization?.kind === 'paragraph')
        .map(target => ({
          ordinal: target.ordinal,
          range: observation.witnesses.get(target.ordinal)!.range,
        })),
      async () => {
        check()
        if (performance.now() - started > 60_000) throw new ContextFailure('context_limit')
        await context.sync()
        check()
      },
    )
  })

  checkObservation(observation, check)
}

export function sourceWitness(observation: Observation | null, source: GroundedSource) {
  const block = observation?.snapshot.blocks.find(b => b.ordinal === source.ordinal)
  if (
    !observation ||
    !block ||
    JSON.stringify(source.target.binding) !== JSON.stringify(observation.snapshot.binding) ||
    JSON.stringify(source.source.binding) !== JSON.stringify(observation.snapshot.binding) ||
    source.source.version !== observation.snapshot.version ||
    JSON.stringify(source.pages) !== JSON.stringify(block.pages) ||
    source.target.blockFingerprint !== block.richFingerprint ||
    source.target.contentFingerprint !== block.textFingerprint ||
    source.target.expectedText !== block.text ||
    source.target.before !== block.before ||
    source.target.after !== block.after ||
    source.source.fingerprint !== block.textFingerprint ||
    source.source.excerpt !== block.text ||
    source.target.scope.story !== observation.snapshot.story ||
    source.target.scope.variant !== observation.snapshot.scope.variant ||
    source.target.blockId !== block.id ||
    source.target.start !== 0 ||
    source.target.end !== block.text.length
  )
    throw new ContextFailure('context_stale')
  if (
    observation.snapshot.blocks.filter(
      b =>
        b.textFingerprint === block.textFingerprint &&
        b.richFingerprint === block.richFingerprint &&
        b.before === block.before &&
        b.after === block.after &&
        JSON.stringify(b.path) === JSON.stringify(block.path),
    ).length > 1
  )
    throw new ContextFailure('ambiguous_source')

  return observation.witnesses.get(source.ordinal)!.range
}
