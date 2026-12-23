import {
  type ContextBlock,
  ContextFailure,
  contextLimits,
  type ContextScope,
  type LocalPlanningRequest,
  parseContract,
  type StructuralSnapshot,
  StructuralSnapshotSchema,
  utf8Bytes,
} from '@word-gpt-plus/core'

import { contextFingerprint, contextMarkupFingerprint, inspectContextMarkup } from './context-markup.ts'
import { type Observation, trackedRanges, type Witness } from './context-witness.ts'
import { readCompleteText } from './full-text.ts'
import type { HeadingGuard } from './paragraph-window.ts'
import { inspectPictureParagraph } from './picture-paragraph.ts'
import { readPageIndices } from './range-metadata.ts'
import { resolveReadScope } from './read-scope.ts'
import { blockQueue, queueParagraphWindow, splitParagraphSelection } from './read-window.ts'

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`

export async function captureObservation(
  requested: ContextScope,
  query: string,
  local: LocalPlanningRequest | undefined,
  epoch: number,
  check: () => void,
  release: (ranges: Word.Range[]) => void,
  pagesAvailable: boolean,
): Promise<Observation> {
  const document = Office.context.document,
    url = document.url,
    started = performance.now()
  let batches = 0
  let pendingRanges: Word.Range[] = []
  return Word.run(async context => {
    const sync = async () => {
      check()
      if (performance.now() - started > 60_000) throw new ContextFailure('context_limit')
      await context.sync()
      batches++
      check()
      if (Office.context.document !== document || Office.context.document.url !== url)
        throw new ContextFailure('context_stale')
    }
    if (!Office.context.requirements.isSetSupported('WordApi', '1.3')) throw new ContextFailure('context_unavailable')
    const host = context.document
    const witnesses = new Map<number, Witness>()
    const guards: HeadingGuard[] = []
    const outline: StructuralSnapshot['outline'] = [],
      blocks: ContextBlock[] = []
    const coverage: StructuralSnapshot['coverage'] = ['annotations_incomplete']
    let scanned: number,
      hasMore = false,
      hasMoreChunks = false

    const { body, story, selection, root, anchor, localAnchor } = await resolveReadScope(host, requested, local, sync)
    const { addBlock, pendingBlocks } = blockQueue()
    if (anchor) {
      coverage.push('outside_selection_excluded')
      addBlock(anchor, 0, 0, ['Captured selection'], null, null, 'selection')
      scanned = 1
    } else if (requested.strategy === 'complete') {
      coverage.push('paragraph_text_only', 'other_stories_excluded')
      const page = await readCompleteText(body, root, sync)
      scanned = page.scanned
      for (const { block, range } of page.passages) {
        blocks.push(block)
        witnesses.set(block.ordinal, {
          range,
          text: block.text,
          rich: block.richFingerprint,
          before: null,
          after: null,
        })
      }
    } else {
      const page = await queueParagraphWindow(body, root, requested, query, coverage, addBlock, sync)
      guards.push(...page.guards)
      outline.push(...page.outline)
      scanned = page.paragraphs.length
      hasMore = page.hasMore
      hasMoreChunks = page.hasMoreChunks
    }
    if (pendingBlocks.length) await sync()
    const selectedParagraphs =
      anchor && !localAnchor && story === 'body' && !requested.keyword
        ? await splitParagraphSelection(anchor, pendingBlocks[0]!.markup.value, sync)
        : null
    const reads = selectedParagraphs ?? pendingBlocks
    if (selectedParagraphs) scanned = selectedParagraphs.length
    const pages =
      pagesAvailable && story === 'body'
        ? await readPageIndices(
            reads.map(read => read.range),
            sync,
            !!requested.page,
          )
        : []
    let blockBytes = 0
    for (const [index, { range, ordinal, heading, path, before, after, info, type, markup }] of reads.entries()) {
      const metadata = info?.()
      const list = metadata?.list ?? null
      const indices = pages[index]
      if (
        (requested.page && !indices?.includes(requested.page)) ||
        (type === 'paragraph' && metadata?.heading !== heading)
      )
        throw new ContextFailure('context_stale')
      if (
        requested.mode === 'selection' &&
        requested.keyword &&
        !range.text.toLowerCase().includes(requested.keyword.toLowerCase())
      )
        continue
      if (range.text.length > contextLimits.excerpt || markup.value.length > contextLimits.markup) {
        if (!coverage.includes('content_budget')) coverage.push('content_budget')
        continue
      }
      const inventory = inspectContextMarkup(markup.value)
      const pictures =
        type !== 'table' &&
        !list &&
        inventory.objects.includes('image') &&
        inventory.objects.every(kind => kind === 'drawing' || kind === 'image')
          ? inspectPictureParagraph(markup.value, range.text)
          : null
      if (inventory.objects.length && !coverage.includes('objects_not_interpreted'))
        coverage.push('objects_not_interpreted')
      if (inventory.objects.includes('complex_table') && !coverage.includes('complex_tables_omitted'))
        coverage.push('complex_tables_omitted')
      const rich = await contextMarkupFingerprint(markup.value)
      const block: ContextBlock = {
        id: `block_${ordinal}`,
        ordinal,
        type,
        text: range.text,
        heading: metadata?.heading ?? heading,
        path,
        textFingerprint: await contextFingerprint(range.text),
        richFingerprint: rich,
        before: before?.text.slice(-128) ?? '',
        after: after?.text.slice(0, 128) ?? '',
        list,
        ...(metadata ? { leftIndent: metadata.leftIndent, firstLineIndent: metadata.firstLineIndent } : {}),
        ...(indices ? { pages: indices } : {}),
        ...inventory,
        ...(pictures ? { textSpans: pictures.textSpans } : {}),
      }
      const bytes = utf8Bytes(JSON.stringify(block))
      if (blockBytes + bytes > contextLimits.blockBytes) {
        if (!coverage.includes('content_budget')) coverage.push('content_budget')
        continue
      }
      blockBytes += bytes
      blocks.push(block)
      witnesses.set(ordinal, { range, text: range.text, rich, before, after })
    }

    // Individual paragraph witnesses cannot establish whether the selection itself moved.
    const selectedRange = selection && (localAnchor || selectedParagraphs || !witnesses.size) ? selection : undefined
    pendingRanges = trackedRanges({ root, guards, witnesses, selection: selectedRange })
    for (const range of pendingRanges) range.track()
    await sync()
    const binding = { documentId: id('doc'), sessionId: id('session'), revision: epoch }
    const snapshot = parseContract(StructuralSnapshotSchema, {
      schemaVersion: 1,
      kind: 'structural_snapshot',
      id: id('context'),
      binding,
      capturedAt: new Date().toISOString(),
      scope: requested,
      story,
      version: await contextFingerprint(JSON.stringify({ requested, outline, blocks })),
      outline,
      blocks,
      coverage,
      hasMore,
      ...(hasMoreChunks ? { hasMoreChunks } : {}),
      scanned,
      batches,
      elapsedMs: performance.now() - started,
    })
    return {
      snapshot,
      witnesses,
      guards,
      root,
      document,
      url,
      epoch,
      ...(localAnchor ? { local: localAnchor } : {}),
      ...(selectedRange ? { selection: selectedRange } : {}),
    }
  }).catch(error => {
    release(pendingRanges)
    throw error
  })
}
