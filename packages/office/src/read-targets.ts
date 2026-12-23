import {
  type Cancellation,
  ContextFailure,
  contextLimits,
  planningContainer,
  type PlanningTarget,
  sealPlanningSnapshot,
} from '@word-gpt-plus/core'

import { contextFingerprint, contextMarkupFingerprint } from './context-markup.ts'
import type { Observation } from './context-witness.ts'
import { nativeOrganizationState } from './organization-markup.ts'
import { inspectPictureParagraph } from './picture-paragraph.ts'
import { inspectPlanningMarkup } from './planning-markup.ts'
import type { OfficeReport } from './types.ts'

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`

/** Bind executable planning targets only to the ranges tracked by this observation. */
export async function readPlanningTargets(
  observation: Observation,
  report: OfficeReport,
  signal: Cancellation,
  check: () => void,
) {
  if (report.access === 'simulated') throw new ContextFailure('context_unavailable')
  const evidence = observation.snapshot
  const { scope } = evidence
  const access = report.access

  check()
  const targets: PlanningTarget[] = []
  await Word.run([observation.root, ...[...observation.witnesses.values()].map(w => w.range)], async context => {
    const organizationAvailable = report.apiFacts.some(f => f.id === 'C26' && f.available)
    const pictureRanges = report.apiFacts.some(f => f.id === 'C31' && f.available)
    const reads = evidence.blocks.map(block => {
      const paragraph = observation.witnesses.get(block.ordinal)!.range.paragraphs.getFirstOrNullObject()
      const table = block.type === 'table' && organizationAvailable ? paragraph.parentTable : undefined
      if (organizationAvailable) {
        paragraph.load('style,styleBuiltIn,leftIndent,firstLineIndent')
        paragraph.listItemOrNullObject.load('level')
        paragraph.listOrNullObject.load('levelTypes')
        table?.load('styleBuiltIn')
      }
      return {
        block,
        paragraph,
        table,
        markup: observation.witnesses.get(block.ordinal)!.range.getOoxml(),
        whole: observation.witnesses
          .get(block.ordinal)!
          .range.compareLocationWith(
            observation.witnesses.get(block.ordinal)!.range.paragraphs.getFirstOrNullObject().getRange('Content'),
          ),
      }
    })
    await context.sync()
    check()
    for (const { block, markup, whole, paragraph, table } of reads) {
      if (
        markup.value.length > contextLimits.markup ||
        (await contextMarkupFingerprint(markup.value)) !== block.richFingerprint
      )
        throw new ContextFailure('context_stale')
      const container = planningContainer(scope)
      const pictures =
        block.textSpans &&
        evidence.story === 'body' &&
        whole.value === 'Equal' &&
        block.textSpans.some(span => span.start < span.end) &&
        pictureRanges
          ? inspectPictureParagraph(markup.value, block.text)
          : null
      const support =
        observation.local?.kind === 'cell' || block.textSpans ? null : inspectPlanningMarkup(markup.value, block.text)
      if (
        observation.local &&
        (whole.value !== 'Equal' || (observation.local.kind !== 'cell' && support?.contentSupport !== 'plain_text'))
      )
        throw new ContextFailure('context_unavailable')
      const organization =
        organizationAvailable && !block.textSpans ? nativeOrganizationState(paragraph, markup.value, table) : undefined
      targets.push({
        reference: {
          schemaVersion: 1,
          kind: 'target',
          id: id('target'),
          binding: evidence.binding,
          blockId: block.id,
          containerId: container,
          scope: { story: evidence.story, sectionId: container, variant: scope.variant },
          start: 0,
          end: block.text.length,
          expectedText: block.text,
          contentFingerprint: block.textFingerprint,
          blockFingerprint: block.richFingerprint,
          before: block.before,
          after: block.after,
          previousBlockId: evidence.blocks.find(b => b.ordinal === block.ordinal - 1)?.id ?? null,
          nextBlockId: evidence.blocks.find(b => b.ordinal === block.ordinal + 1)?.id ?? null,
        },
        source: {
          schemaVersion: 1,
          kind: 'source',
          id: id('source'),
          title: `${scope.mode} · ${block.path.join(' / ') || block.type}`.slice(0, 256),
          origin: 'document',
          scope: scope.mode === 'selection' ? 'selection' : scope.mode === 'document' ? 'document' : 'section',
          version: evidence.version,
          retrievedAt: evidence.capturedAt,
          excerpt: block.text,
          fingerprint: block.textFingerprint,
          binding: evidence.binding,
        },
        ordinal: block.ordinal,
        path: block.path,
        contentSupport: pictures
          ? 'text_spans'
          : block.type === 'table' || block.objects.length || block.list
            ? 'unsupported'
            : (support?.contentSupport ?? 'unsupported'),
        wholeParagraph:
          block.type === 'paragraph' ||
          (block.type === 'table' && !!organization) ||
          (block.type === 'selection' && whole.value === 'Equal'),
        style: pictures?.style ?? support?.style ?? null,
        ...(observation.local ? { local: observation.local } : {}),
        ...(organization ? { organization } : {}),
      })
    }
  })

  check()
  return await sealPlanningSnapshot(
    {
      schemaVersion: 1,
      kind: 'planning_snapshot',
      evidence,
      targets,
      capabilities: report.nativeCapabilities,
      access,
      protection: report.protection,
    },
    contextFingerprint,
    signal,
  )
}
