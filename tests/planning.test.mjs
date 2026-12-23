import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'

import { agentReadResult } from '../apps/taskpane/src/agent-read-result.ts'
import { requestedScope } from '../apps/taskpane/src/document-agent.ts'
import { acquireDocument } from '../apps/taskpane/src/document-pipeline.ts'
import { EditExecution } from '../apps/taskpane/src/edit-execution.ts'
import { safeForAutoApply } from '../apps/taskpane/src/edit-review.ts'
import { agentTools, toolResultCost } from '../packages/core/src/agent.ts'
import { contextLimits, defaultContextScope } from '../packages/core/src/document-context.ts'
import { planDraftInsertion } from '../packages/core/src/draft-insertion.ts'
import { ExecutionReceiptSchema, GuardedEditExecutor } from '../packages/core/src/edit-execution.ts'
import {
  approvalFor,
  EditPlanSchema,
  planEditProposal,
  proposalEvidence,
  proposalFromModel,
  proposalLimits,
  ProposalReview,
  sealPlanningSnapshot,
} from '../packages/core/src/edit-planning.ts'
import { convertNewContent } from '../packages/core/src/markdown.ts'
import { newContentText } from '../packages/core/src/rich-content.ts'
import { limits, measureJson } from '../packages/core/src/validation.ts'
import { at } from './fixtures.mjs'

const hash = async text => 'sha256:' + createHash('sha256').update(text).digest('hex')
const identity = { id: 'proposal', conversationId: 'conversation', runId: 'run', createdAt: at }
const signal = new AbortController().signal

async function selection(text = 'Schedule') {
  const binding = { documentId: 'word', sessionId: 'session', revision: 1 }
  const version = await hash('snapshot'),
    fingerprint = await hash(text)
  const scope = defaultContextScope()
  const block = {
    id: 'block',
    ordinal: 0,
    type: 'selection',
    text,
    heading: 0,
    path: [],
    textFingerprint: fingerprint,
    richFingerprint: version,
    before: '',
    after: '',
    list: null,
    objects: [],
    cells: [],
  }
  const evidence = {
    schemaVersion: 1,
    kind: 'structural_snapshot',
    id: 'snapshot',
    binding,
    capturedAt: at,
    scope,
    story: 'body',
    version,
    outline: [],
    blocks: [block],
    coverage: [],
    hasMore: false,
    scanned: 1,
    batches: 1,
    elapsedMs: 1,
  }
  const reference = {
    schemaVersion: 1,
    kind: 'target',
    id: 'target',
    binding,
    blockId: block.id,
    containerId: 'captured_selection',
    scope: { story: 'body', sectionId: 'captured_selection', variant: 'primary' },
    start: 0,
    end: text.length,
    expectedText: text,
    contentFingerprint: fingerprint,
    blockFingerprint: version,
    before: '',
    after: '',
    previousBlockId: null,
    nextBlockId: null,
  }
  const source = {
    schemaVersion: 1,
    kind: 'source',
    id: 'source',
    title: 'Selected paragraph',
    origin: 'document',
    scope: 'selection',
    version,
    retrievedAt: at,
    excerpt: text,
    fingerprint,
    binding,
  }
  const target = {
    reference,
    source,
    ordinal: 0,
    path: [],
    contentSupport: 'plain_text',
    wholeParagraph: true,
    style: 'Normal',
    organization: {
      kind: 'paragraph',
      style: { kind: 'builtin', name: 'Normal' },
      leftIndent: 0,
      firstLineIndent: 0,
      list: null,
      pageBreak: false,
    },
  }
  return sealPlanningSnapshot(
    {
      schemaVersion: 1,
      kind: 'planning_snapshot',
      evidence,
      targets: [target],
      capabilities: {
        schemaVersion: 1,
        kind: 'word_capabilities',
        read: true,
        plainTextEdits: true,
        richInsert: true,
        formatting: true,
        trackingMode: true,
        revisions: true,
        headersFooters: true,
        protectionInspection: true,
      },
      access: 'read_write',
      protection: 'none',
    },
    hash,
  )
}

const change = {
  targetId: 'target',
  sourceIds: ['source'],
  start: 0,
  end: 8,
  original: 'Schedule',
  operation: 'replace_text',
  text: 'Timeline',
  rationale: 'Simplify',
}
const generate = (snapshot, ...changes) =>
  proposalFromModel(
    JSON.stringify({ schemaVersion: 1, kind: 'edit_suggestions', intent: 'Edit', changes }),
    snapshot,
    identity,
    hash,
    signal,
  )

test('Agent targets point to the exact labelled passage, keeping long text in the request only once', async () => {
  const paragraph = 'Long paragraph. '.repeat(850)
  const captured = await selection(paragraph)
  const live = await acquireDocument({
    port: { readForProposal: async () => captured, assertPlanningFresh: async () => {} },
    scope: captured.evidence.scope,
    query: '',
    signal,
    planning: true,
    observed: () => {},
  })
  const budget = 16_384
  const { result, sources } = agentReadResult(live, budget)
  const [target] = JSON.parse(result.planning).targets
  assert.equal(target.source, 'S1')
  assert.equal(target.targetId, captured.targets[0].reference.id)
  assert.equal(sources[0].source.excerpt, paragraph)
  assert.equal(JSON.stringify(result).split(paragraph).length, 2)
  assert.ok(toolResultCost(JSON.stringify(result)).bytes <= budget)
  assert.equal(JSON.parse(live.targets(budget)).targets[0].text, paragraph)
  assert.throws(() => agentReadResult(live, 100), { code: 'context_limit' })
})

test('Picture boundaries bind the reviewed text spans and prohibit edits across a zero-width image', async () => {
  const input = await selection('Schedule')
  delete input.fingerprint
  const block = input.evidence.blocks[0]
  block.objects = ['drawing', 'image']
  block.textSpans = [
    { start: 0, end: 3 },
    { start: 3, end: 8 },
  ]
  const target = input.targets[0]
  await assert.rejects(sealPlanningSnapshot(input, hash), { code: 'invalid_contract' })
  target.contentSupport = 'text_spans'
  delete target.organization
  const snapshot = await sealPlanningSnapshot(input, hash)
  const { textSpans } = JSON.parse(proposalEvidence(snapshot, 4096)).targets[0]
  assert.deepEqual(
    textSpans.map(s => s.text),
    ['Sch', 'edule'],
  )
  const first = { ...change, end: 3, original: 'Sch', text: 'Start' }
  const last = { ...change, operation: 'delete_text', start: 3, original: 'edule' }
  delete last.text
  const plan = await generate(snapshot, first, last)
  assert.deepEqual(
    plan.proposal.changes.map(c => c.textSpan),
    [0, 1],
  )
  assert.deepEqual(plan.order, ['change_1', 'change_0'])
  assert.equal(safeForAutoApply(await generate(snapshot, first), snapshot), false)
  for (const format of ['plain', 'markdown'])
    await assert.rejects(planDraftInsertion('New text', 'replace', snapshot, identity, hash, signal, format), {
      code: 'proposal_unsupported',
    })
  assert.deepEqual(await planEditProposal(plan.proposal, snapshot, hash), plan)
  const insertion = { ...change, operation: 'insert_text', original: '', start: 4, end: 4 }
  assert.equal((await generate(snapshot, insertion)).proposal.changes[0].textSpan, 1)
  for (const unsafe of [
    change,
    { ...last, start: 2, original: 'hedule' },
    { ...insertion, start: 3, end: 3 },
    { ...last, start: 0, original: 'Schedule', operation: 'set_style', style: 'Heading1' },
    { ...first, text: 'a\nb' },
  ])
    await assert.rejects(generate(snapshot, unsafe), { code: 'proposal_unsupported' })
  await assert.rejects(planEditProposal({ ...plan.proposal, tracking: 'native' }, snapshot, hash), {
    code: 'proposal_unsupported',
  })
  plan.proposal.changes[0].textSpan = 1
  await assert.rejects(planEditProposal(plan.proposal, snapshot, hash), { code: 'proposal_stale' })
  block.textSpans[0].end = 4
  await assert.rejects(sealPlanningSnapshot(input, hash), { code: 'invalid_contract' })
})

test('Planning metadata leaves room for complete short paragraphs and identifies how to page through omissions', async () => {
  const snapshot = await selection('Short')
  const { evidence, targets } = snapshot
  evidence.scope = { ...defaultContextScope(), mode: 'document', strategy: 'sequential', chunkSize: 8, chunk: 1 }
  evidence.hasMoreChunks = true
  evidence.blocks = Array.from({ length: 8 }, (_, i) => ({
    ...evidence.blocks[0],
    id: 'block_' + i,
    ordinal: i + 8,
    type: 'paragraph',
  }))
  snapshot.targets = evidence.blocks.map(({ id, ordinal }) => ({
    ...targets[0],
    ordinal,
    reference: { ...targets[0].reference, id: 'target_' + ordinal, blockId: id },
    source: { ...targets[0].source, id: 'source_' + ordinal },
  }))
  const live = await acquireDocument({
    port: { readForProposal: async () => snapshot, assertPlanningFresh: async () => {} },
    scope: evidence.scope,
    query: '',
    signal,
    planning: true,
    observed: () => {},
  })
  const budget = 2_300
  const { result, sources } = agentReadResult(live, budget)
  assert.ok(sources.length > 0 && sources.length < evidence.blocks.length)
  assert.ok(toolResultCost(JSON.stringify(result)).bytes <= budget)
  assert.ok(result.coverage.includes('content_budget'))
  assert.equal(result.nextChunk, 3)
  assert.deepEqual(result.retryFrom, { chunkSize: 1, chunk: 9 })
  const planning = JSON.parse(result.planning)
  assert.equal(planning.hasMore, true)
  assert.deepEqual(
    planning.targets.map(t => t.source),
    sources.map(s => s.label),
  )
})

test('Only validated, plain body edits qualify for auto-apply and forged anchors never reach the Word port', async () => {
  const snapshot = await selection()
  const plan = await generate(snapshot, change)
  assert.equal(safeForAutoApply(plan, snapshot), true)
  assert.equal(safeForAutoApply(await generate(snapshot, { ...change, text: ' ' }), snapshot), false)
  assert.equal(safeForAutoApply(await generate(snapshot, { ...change, text: 'A\nB' }), snapshot), false)
  for (const text of ['\u200B', ' \u2060\u200D ', 'A\u0085B', 'A\u2028B', 'A\u2029B']) {
    assert.equal(safeForAutoApply(await generate(snapshot, { ...change, text }), snapshot), false, JSON.stringify(text))
  }
  assert.equal(safeForAutoApply(await generate(snapshot, { ...change, text: '开会 👩‍💻' }), snapshot), true)
  assert.equal(safeForAutoApply(await generate(snapshot, { ...change, text: change.original }), snapshot), false)
  assert.equal(safeForAutoApply({ ...plan, proposal: { ...plan.proposal, tracking: 'native' } }, snapshot), false)
  for (const override of [{ protection: 'unknown' }, { access: 'read_only' }, { evidence: { story: 'header' } }])
    assert.equal(safeForAutoApply(plan, { ...snapshot, ...override }), false)
  await assert.rejects(generate(snapshot, { ...change, approval: true }), { code: 'proposal_invalid' })
  await assert.rejects(generate(snapshot, change, change), { code: 'proposal_conflict' })
  const forged = structuredClone(plan)
  forged.proposal.changes[0].target.expectedText = 'Tampered'
  const review = new ProposalReview(forged)
  review.approve(approvalFor(forged))
  let opened = false
  const executor = new GuardedEditExecutor(
    {
      withExecution() {
        opened = true
      },
    },
    { hash, id: () => 'receipt', clock: () => at, save: async () => {} },
  )
  const receipt = await executor.apply(review, snapshot, { signal, current: () => true, permitted: () => true })
  assert.equal(receipt.outcome, 'failed')
  assert.equal(receipt.operations[0].dispatched, false)
  assert.equal(opened, false)
  const changedPreview = structuredClone(plan)
  changedPreview.diff[0].replacement = 'Different wording'
  const misleading = new ProposalReview(changedPreview)
  misleading.approve(approvalFor(changedPreview))
  const mismatch = await executor.apply(misleading, snapshot, { signal, current: () => true, permitted: () => true })
  assert.equal(mismatch.outcome, 'failed')
  assert.equal(opened, false)
  const stale = structuredClone(snapshot)
  stale.protection = 'restricted'
  await assert.rejects(planEditProposal(plan.proposal, stale, hash), { code: 'proposal_stale' })
})

async function recoveryFixture() {
  const snapshot = await selection()
  const plan = await generate(snapshot, change)
  const operations = new Map()
  const session = {
    runtime: { conversationId: identity.conversationId },
    repository: {
      mode: 'persistent',
      settings: { language: 'en' },
      saveExecutionReceipt: async receipt => operations.set(receipt.id, structuredClone(receipt)),
    },
  }
  let paragraph
  let onDispatch
  const writes = []
  const execution = new EditExecution(session, () => {})
  function operation(id, action) {
    return async (_change, guard, dispatch) => {
      guard()
      await dispatch()
      writes.push([id, action])
      onDispatch?.()
      return {
        status: 'applied',
        code: 'ok',
        dispatched: true,
        syncFailed: false,
        before: await hash('before'),
        after: await hash('after'),
      }
    }
  }
  execution.setPort({
    withExecution: (_plan, _snapshot, _guard, run) =>
      run({
        affectedParagraphIds: [paragraph],
        apply: operation(paragraph, 'apply'),
        inverse: operation(paragraph, 'inverse'),
      }),
    withRecovery: (_session, _guard, run) => run(),
  })
  async function apply(id, dispatched) {
    paragraph = id
    onDispatch = dispatched
    const review = new ProposalReview(plan)
    review.approve(approvalFor(plan))
    const receipt = await execution.apply(review, snapshot)
    onDispatch = undefined
    assert.equal(receipt.outcome, 'completed', receipt.code)
    return receipt
  }
  return { execution, session, apply, writes, history: () => execution.history([...operations.values()]) }
}

test('Undo preserves older handles on overlapping paragraphs and allows independent restores', async () => {
  const { execution, apply, writes } = await recoveryFixture()
  const earlier = await apply('paragraph-a')
  const other = await apply('paragraph-b')
  const latest = await apply('paragraph-a')
  assert.equal(execution.hasNewerEdits(earlier.id), true)
  assert.equal(execution.canRecover(earlier.id), false)
  await assert.rejects(execution.recover(earlier), { code: 'recovery_unavailable' })
  assert.equal(writes.length, 3)
  assert.equal(execution.canRecover(other.id), true)
  await execution.recover(other)
  await execution.recover(latest)
  assert.equal(execution.canRecover(earlier.id), true)
  await execution.recover(earlier)
  assert.deepEqual(writes.slice(3), [
    ['paragraph-b', 'inverse'],
    ['paragraph-a', 'inverse'],
    ['paragraph-a', 'inverse'],
  ])
  await assert.rejects(execution.recover(earlier), { code: 'recovery_unavailable' })
  assert.doesNotMatch(JSON.stringify(execution.receipt), /paragraph-[ab]/)
})

test('Stopping after a confirmed dispatch still allows a fresh manual undo in the original session only', async () => {
  const { execution, apply, writes, session } = await recoveryFixture()
  const completed = await apply('p', () => execution.cancel())
  assert.ok(execution.canRecover(completed.id))
  session.repository.mode = 'memory'
  await assert.rejects(execution.recover(completed), { code: 'permission_denied' })
  session.repository.mode = 'persistent'
  await execution.recover(completed)
  assert.deepEqual(writes, [
    ['p', 'apply'],
    ['p', 'inverse'],
  ])
  const revoked = await apply('p')
  execution.revoke()
  await assert.rejects(execution.recover(revoked), { code: 'recovery_unavailable' })
})

test('Inverse receipts cannot push live actions out of the visible history', async () => {
  const { execution, apply, history } = await recoveryFixture()
  const oldest = await apply('a')
  for (let i = 0; i < 18; i++) await execution.recover(await apply('b'))
  assert.ok(history().some(r => r.id === oldest.id))
  assert.equal(history().length, 33)
  await execution.recover(oldest)
  assert.equal(history().length, 32)
})

test('Many edits on a long paragraph retain reverse order and can be rechecked exactly', async () => {
  const text = 'x'.repeat(contextLimits.excerpt)
  const snapshot = await selection(text)
  const changes = Array.from({ length: 160 }, (_, start) => ({
    ...change,
    start,
    end: start + 1,
    original: 'x',
    text: 'y',
  }))
  assert.ok(proposalLimits.changes >= changes.length)
  const plan = await generate(snapshot, ...changes)
  assert.equal(plan.order[0], 'change_159')
  assert.equal(plan.order.at(-1), 'change_0')
  assert.ok(Buffer.byteLength(JSON.stringify(plan.proposal)) > limits.jsonBytes)
  assert.throws(() => measureJson(plan.proposal), { code: 'invalid_contract' })
  const review = new ProposalReview(plan)
  review.approve(approvalFor(plan))
  const rechecked = await planEditProposal(review.view.plan.proposal, snapshot, hash)
  assert.deepEqual(rechecked, plan)
  const approved = review.approvedWhile(rechecked)
  assert.ok(approved())
  let document = text
  let receiptNumber = 0
  const replace = inverse => async (change, guard, dispatch) => {
    const start = change.target.start
    const from = inverse ? change.replacement : change.original
    const to = inverse ? change.original : change.replacement
    guard()
    assert.equal(document.slice(start, start + from.length), from)
    await dispatch()
    document = document.slice(0, start) + to + document.slice(start + from.length)
    return {
      status: 'applied',
      code: 'ok',
      dispatched: true,
      syncFailed: false,
      before: await hash(from),
      after: await hash(to),
    }
  }
  const executor = new GuardedEditExecutor(
    {
      withExecution: (_plan, _snapshot, _guard, run) => run({ apply: replace(false), inverse: replace(true) }),
      withRecovery: (_session, _guard, run) => run(),
    },
    { hash, id: () => 'receipt_' + ++receiptNumber, clock: () => at, save: async () => {} },
  )
  const authority = { signal, current: () => true, permitted: () => true }
  const receipt = ExecutionReceiptSchema.parse(await executor.apply(review, snapshot, authority))
  assert.equal(receipt.outcome, 'completed')
  assert.equal(receipt.operations.length, changes.length)
  assert.equal(document, 'y'.repeat(changes.length) + text.slice(changes.length))
  assert.equal(approved(), false)
  const restored = ExecutionReceiptSchema.parse(await executor.inverse(receipt.id, authority))
  assert.equal(restored.outcome, 'completed')
  assert.equal(restored.parentReceiptId, receipt.id)
  assert.equal(document, text)
})

test('Organization and insertion tools use the same pre-write planner and leave rich edits for review', async () => {
  const snapshot = await selection()
  let preview
  const port = {
    plan: async () => snapshot,
    hash,
    identity: () => identity,
    preview: async plan => {
      preview = plan
      return { status: 'proposed' }
    },
  }
  for (const [name, args, operation] of [
    ['organize', { targetIds: ['target'], style: 'Heading4', leftIndent: 12 }, 'organize'],
    ['organize', { targetIds: ['target'], pageBreak: true }, 'organize'],
    ['organize', { targetIds: ['target'], style: 'Heading1', pageBreak: true }, 'organize'],
    ['organize', { targetIds: ['target'], firstLineIndent: -18 }, 'organize'],
    ['organize', { targetIds: ['target'], list: 'number', level: 1 }, 'organize'],
    ['insert_content', { format: 'markdown', text: '# Section\n\n**New** text', mode: 'new_line' }, 'insert_content'],
    ['insert_content', { format: 'markdown', text: '1. One\n2. Two', mode: 'new_line' }, 'insert_content'],
    ['insert_content', { format: 'plain', text: ' (revised)', mode: 'append' }, 'insert_text'],
  ]) {
    const tool = agentTools.get(name)
    const reply = await tool.execute(agentTools.parse(tool, JSON.stringify(args)), { port, signal })
    assert.equal(reply.result.status, 'proposed')
    assert.equal(preview.proposal.changes[0].suggestion.operation, operation)
    if (args.pageBreak) assert.equal(preview.proposal.changes[0].suggestion.format.pageBreak, true)
    if (args.firstLineIndent) assert.equal(preview.proposal.changes[0].suggestion.format.firstLineIndent, -18)
    if (args.text === '1. One\n2. Two') {
      const { blocks } = preview.proposal.changes[0].richContent
      assert.deepEqual(
        blocks.map(block => [block.list.id, block.list.ordered]),
        [
          [1, true],
          [1, true],
        ],
      )
    }
    assert.equal(safeForAutoApply(preview, snapshot), operation === 'insert_text')
    assert.deepEqual(EditPlanSchema.parse(preview), preview)
    assert.deepEqual(await planEditProposal(preview.proposal, snapshot, hash), preview)
  }
})

test('Long Unicode insertions split formatting runs without splitting a surrogate pair', async () => {
  const source = 'x'.repeat(8191) + '🌍' + 'y'.repeat(proposalLimits.text - 8193)
  for (const format of ['plain', 'markdown']) {
    const content = convertNewContent(source, format)
    assert.equal(newContentText(content), source)
    assert.ok(content.blocks[0].runs.every(run => run.text.isWellFormed()))
    assert.throws(() => convertNewContent(source + 'a', format), { limitation: 'content_limit' })
  }
  const snapshot = await selection('a'.repeat(contextLimits.excerpt))
  const plan = await generate(snapshot, {
    ...change,
    start: contextLimits.excerpt - 1,
    end: contextLimits.excerpt,
    original: 'a',
  })
  assert.deepEqual(await planEditProposal(plan.proposal, snapshot, hash), plan)
})

test('Read requests may narrow to a section but cannot read a different story or an unselected section', () => {
  const body = { ...defaultContextScope(), mode: 'document', window: 2 }
  assert.equal(requestedScope(body, { page: 5, headingLevel: 1 }).page, 5)
  assert.equal(requestedScope(body, { section: 2, page: 5 }).section, 1)
  assert.throws(() => requestedScope(defaultContextScope(), { page: 1 }), { code: 'proposal_unsupported' })
  assert.throws(() => requestedScope({ ...body, mode: 'header' }, { page: 1 }), { code: 'proposal_unsupported' })
  assert.equal(requestedScope(body, { section: 2 }).section, 1)
  assert.equal(requestedScope(body, { section: 2 }).window, 0)
  const narrowed = requestedScope(body, { scope: 'selection' })
  assert.equal(narrowed.mode, 'selection')
  assert.equal(narrowed.bodyOnly, true)
  assert.equal(requestedScope(defaultContextScope(), {}).bodyOnly, undefined)
  assert.throws(() => requestedScope(body, { scope: 'header' }), { code: 'permission_denied' })
  assert.throws(() => requestedScope({ ...body, mode: 'section' }, { section: 2 }), { code: 'permission_denied' })
  assert.throws(() => requestedScope(defaultContextScope(), { scope: 'document' }), { code: 'permission_denied' })
})
