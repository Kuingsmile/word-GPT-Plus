import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  contextLimits,
  ContextScopeSchema,
  defaultContextScope,
  resolveDocumentContext,
  StructuralSnapshotSchema,
} from '../packages/core/src/document-context.ts'
import { utf8Bytes } from '../packages/core/src/validation.ts'
import { groupParagraphs, readCompleteText } from '../packages/office/src/full-text.ts'

const scope = { ...defaultContextScope(), mode: 'document', strategy: 'complete' }

function fixture(texts, outside = -1) {
  const reads = []
  const ranges = texts.map((text, i) => ({
    text,
    ordinal: i,
    load(field) {
      assert.equal(field, 'text')
      reads.push(i)
    },
    compareLocationWith: () => ({ value: outside === i ? 'After' : 'Inside' }),
    expandTo: other => ({ start: i, end: other.ordinal }),
  }))
  const body = {
    paragraphs: {
      load(opts) {
        assert.deepEqual(opts, { outlineLevel: true, $top: contextLimits.fullParagraphs + 1 })
      },
      items: ranges.map(range => ({ getRange: () => range })),
    },
  }
  return { reads, read: () => readCompleteText(body, {}, async () => {}) }
}

test('Paragraph groups preserve empty lines, line breaks and Unicode up to the document limit', () => {
  for (const length of [1, 7, 48, 109, 256, contextLimits.fullParagraphs]) {
    const texts = Array.from({ length }, (_, i) => (i % 9 === 1 ? '' : '第' + (i + 1) + '段 👩‍💻\nnext'))
    const groups = groupParagraphs(texts)
    assert.ok(groups.length <= contextLimits.blocks)
    assert.equal(groups.map(group => group.text).join('\n'), texts.join('\n'))
    assert.equal(groups.at(-1).endOrdinal, texts.length - 1)
    for (const group of groups) {
      assert.equal(group.text, texts.slice(group.ordinal, group.endOrdinal + 1).join('\n'))
      assert.ok(group.text.length <= contextLimits.excerpt)
    }
  }
  const uneven = ['x'.repeat(4096), ...Array(47).fill('rest')]
  assert.equal(
    groupParagraphs(uneven)
      .map(p => p.text)
      .join('\n'),
    uneven.join('\n'),
  )
  assert.throws(() => groupParagraphs(['  ', '']), { code: 'context_empty' })
  for (const texts of [
    Array(contextLimits.fullParagraphs + 1).fill('a'),
    ['x'.repeat(contextLimits.excerpt + 1)],
    Array(10).fill('字'.repeat(Math.ceil(contextLimits.fullBytes / 30))),
    Array(6).fill('"'.repeat(Math.ceil(contextLimits.fullBytes / 12))),
  ])
    assert.throws(() => groupParagraphs(texts), { code: 'full_text_limit' })
})

test('Full reads check membership before loading text and never read past a failed batch', async () => {
  const overflow = fixture(Array(contextLimits.fullParagraphs + 1).fill('x'))
  await assert.rejects(overflow.read(), { code: 'full_text_limit' })
  assert.deepEqual(overflow.reads, [])
  const outside = fixture(Array(contextLimits.fullParagraphs).fill('x'), contextLimits.fullParagraphs - 1)
  await assert.rejects(outside.read(), { code: 'context_stale' })
  assert.deepEqual(outside.reads, [])
  const huge = fixture(Array(100).fill('x'.repeat(1024)))
  await assert.rejects(huge.read(), { code: 'full_text_limit' })
  assert.equal(huge.reads.length, Math.ceil((contextLimits.fullBytes + 1) / 1026 / 32) * 32)
})

test('The complete strategy admits an entire ordered body or section and never silently samples it', async () => {
  for (const override of [{ mode: 'header' }, { mode: 'selection' }, { window: 1 }, { chunk: 1 }])
    assert.equal(ContextScopeSchema.safeParse({ ...scope, ...override }).success, false)
  const texts = Array.from({ length: 110 }, (_, i) => (i === 54 ? '中间的关键段落' : 'Paragraph ' + (i + 1)))
  const { scanned, passages } = await fixture(texts).read()
  const snapshot = {
    schemaVersion: 1,
    kind: 'structural_snapshot',
    id: 'context_test',
    binding: { documentId: 'document_test', sessionId: 'session_test', revision: 1 },
    capturedAt: new Date().toISOString(),
    scope,
    story: 'body',
    version: 'sha256:' + '0'.repeat(64),
    outline: [],
    blocks: passages.map(p => p.block),
    coverage: ['paragraph_text_only', 'other_stories_excluded'],
    hasMore: false,
    scanned,
    batches: 6,
    elapsedMs: 1,
  }
  const request = budget => resolveDocumentContext(snapshot, budget, async () => {})
  const context = request(contextLimits.bytes)
  assert.equal(context.sources.map(s => s.source.excerpt).join('\n'), texts.join('\n'))
  assert.ok(context.text.includes(texts[54]))
  assert.ok(context.text.includes(texts[109]))
  assert.equal(request(utf8Bytes(context.text)).text, context.text)
  assert.throws(() => request(utf8Bytes(context.text) - 1), { code: 'full_text_limit' })
  assert.throws(() => resolveDocumentContext(snapshot, contextLimits.bytes, async () => {}, { tokenBudget: 256 }), {
    code: 'full_text_limit',
  })
  for (const override of [
    { hasMore: true },
    { scanned: 112 },
    { coverage: [] },
    { blocks: snapshot.blocks.slice(1) },
    { blocks: snapshot.blocks.toReversed() },
    { scope: { ...scope, strategy: 'overview' } },
  ])
    assert.equal(StructuralSnapshotSchema.safeParse({ ...snapshot, ...override }).success, false)
})
