import assert from 'node:assert/strict'
import { test } from 'node:test'

import { contextLimits } from '../packages/core/src/document-context.ts'
import { ProductionOfficeAdapter } from '../packages/office/src/adapter.ts'
import { OfficeBootstrap, selectBootstrapMode } from '../packages/office/src/bootstrap.ts'
import { createOfficeReport, documentAccess, primitiveRegistry } from '../packages/office/src/capabilities.ts'
import { afterInsertion } from '../packages/office/src/inserted-text.ts'
import { lazyDocument } from '../packages/office/src/lazy-document.ts'
import { captureRangeGuards, matchNativeParagraphs } from '../packages/office/src/native-targets.ts'
import {
  readParagraphWindow,
  selectParagraphs,
  verifyParagraphPositions,
} from '../packages/office/src/paragraph-window.ts'
import { readPageIndices } from '../packages/office/src/range-metadata.ts'
import { matchingParagraphs } from '../packages/office/src/read-window.ts'
import { readStoryBody } from '../packages/office/src/story.ts'
import { minimizeTrackedText } from '../packages/office/src/tracked-text.ts'

test('Minimized tracked edits retain common text without splitting a surrogate pair', () => {
  assert.deepEqual(minimizeTrackedText('Monday', 'Tuesday', 8), { start: 8, removed: 'Mon', added: 'Tues' })
  assert.deepEqual(minimizeTrackedText('A🌙🌍B', 'A🌙🌎B', 4), { start: 7, removed: '🌍', added: '🌎' })
})

test('Session insertion positions follow replacements and inverses without claiming original characters', () => {
  let spans
  const marked = Array(16).fill(false)
  const changes = [
    [8, 3, '🌙'],
    [1, 0, '天气'],
    [8, 1, 'x'],
    [10, 0, 'y'],
    [12, 0, 'z'],
    [1, 2, ''],
    [4, 1, '🌙'],
    [2, 9, ''],
    [0, 3, 'x'],
    [0, 1, ''],
  ]
  for (const [start, length, value] of changes) {
    spans = afterInsertion(spans, start, 'x'.repeat(length), value)
    marked.splice(start, length, ...Array(value.length).fill(true))
    const proof = marked.map((_, i) => spans.some(span => span.start <= i && span.end > i))
    assert.deepEqual(proof, marked)
    assert.ok(
      spans.every(({ start, end }, i) => start < end && end <= marked.length && (!i || start > spans[i - 1].end)),
    )
  }
})

function paragraphs(count, headings = {}, outside = -1) {
  const loaded = [],
    textReads = []
  let syncs = 0
  const all = Array.from({ length: count }, (_, ordinal) => {
    const range = {
      ordinal,
      compareLocationWith: other => ({
        value: other.root ? (outside === ordinal ? 'After' : 'Inside') : other.ordinal === ordinal ? 'Equal' : 'Before',
      }),
    }
    return {
      outlineLevel: headings[ordinal]?.[0] ?? 10,
      getRange: () => range,
      load: field => {
        assert.equal(field, 'text')
        textReads.push(ordinal)
      },
      get text() {
        assert.ok(textReads.includes(ordinal))
        return headings[ordinal][1]
      },
    }
  })
  const collection = {
    load(options) {
      loaded.push(options)
      this.items = all.slice(options.$skip ?? 0, (options.$skip ?? 0) + options.$top)
    },
  }
  return {
    collection,
    root: { root: true },
    sync: async () => {
      syncs++
    },
    get syncs() {
      return syncs
    },
    textReads,
    loaded,
  }
}

test('Scanning the outline uses a bounded number of batches, regardless of paragraph count', async () => {
  const { scan, blocks } = contextLimits
  const page = paragraphs(3000, {
    0: [1, 'First'],
    44: [1, 'Part two'],
    50: [2, 'Section'],
    [scan + 4]: [3, 'Method'],
    [scan + 74]: [2, 'Results'],
  })
  const result = await readParagraphWindow(page.collection, page.root, 1, page.sync)
  assert.equal(result.hasMore, true)
  assert.equal(result.paragraphs.length, scan)
  assert.deepEqual(result.paragraphs[0].path, ['Part two', 'Section'])
  assert.deepEqual(result.paragraphs[4].path, ['Part two', 'Section', 'Method'])
  assert.deepEqual(result.paragraphs.at(-1).path, ['Part two', 'Results'])
  assert.equal(page.syncs, 3)
  assert.deepEqual(page.loaded, [{ outlineLevel: true, $top: 2 * scan + 1 }])
  assert.deepEqual(page.textReads, [44, 50, scan + 4, scan + 74])
  assert.deepEqual(
    result.outline.map(item => item.ordinal),
    [scan + 4, scan + 74],
  )
  assert.equal(selectParagraphs(result.paragraphs, 'results?', 0)[0], 74)
  assert.deepEqual(
    selectParagraphs(result.paragraphs, '', scan / blocks - 1),
    Array.from({ length: blocks }, (_, i) => scan - blocks + i),
  )
})

test('No heading text is read if its range leaves the requested Word story', async () => {
  const page = paragraphs(6, { 1: [1, 'Outside'] }, 1)
  await assert.rejects(readParagraphWindow(page.collection, page.root, 0, page.sync), { code: 'context_stale' })
  assert.deepEqual(page.textReads, [])
  await assert.rejects(readParagraphWindow(page.collection, page.root, 1, page.sync), { code: 'context_empty' })
})
test('Live proposal position checks compare all tracked witnesses in two batches', async () => {
  const page = paragraphs(3000)
  const targets = [2632, 2640].map(ordinal => ({ ordinal, range: { ordinal } }))
  await verifyParagraphPositions(page.collection, targets, page.sync)
  assert.equal(page.syncs, 2)
  assert.deepEqual(page.loaded, [{ outlineLevel: true, $skip: 2632, $top: 9 }])
  targets[1].range.ordinal++
  await assert.rejects(verifyParagraphPositions(page.collection, targets, page.sync), { code: 'context_stale' })
})

test('Production never falls back to a simulated host, and web never claims desktop protection checks', async () => {
  assert.equal(selectBootstrapMode(false, 'browser'), 'invalid')
  assert.equal(selectBootstrapMode(true, 'browser'), 'development')
  const members = Object.fromEntries(primitiveRegistry.flatMap(group => group.members.map(name => [name, true])))
  const report = createOfficeReport('web', () => true, members, 'read_write', 'NoProtection')
  assert.equal(report.coreReady, true)
  assert.equal(report.nativeCapabilities.protectionInspection, false)
  assert.equal(report.protection, 'not_checked')
  const desktop = createOfficeReport('windows', () => true, members, 'read_write', 'AllowOnlyComments')
  assert.equal(desktop.access, 'protected')
  members['Range.getOoxml()'] = false
  assert.equal(createOfficeReport('windows', () => true, members, 'read_write', 'NoProtection').coreReady, false)
  const env = {
    loadScript: async () => {},
    onReady: async () => ({ host: 'Excel', platform: 'PC' }),
    createAdapter() {
      assert.fail('Must not create a Word adapter here')
    },
    dispose() {},
  }
  const host = new OfficeBootstrap(env)
  await host.start()
  assert.equal(host.getSnapshot().status, 'unsupported_host')
  assert.equal(host.getDocumentContext(), null)
  host.dispose()
})

test('A stale Office bootstrap cannot replace a newer host after retry', async () => {
  const slow = Promise.withResolvers()
  let calls = 0
  const host = new OfficeBootstrap({
    loadScript: async () => {},
    onReady: () => (++calls === 1 ? slow.promise : Promise.resolve({ host: null })),
    createAdapter() {
      assert.fail('unexpected adapter')
    },
    dispose() {},
  })
  const first = host.start()
  await new Promise(resolve => setImmediate(resolve))
  await host.start()
  slow.resolve({ host: 'Word', platform: 'PC' })
  await first
  assert.equal(host.getSnapshot().status, 'unsupported_host')
  host.dispose()
})

test('Aborting a queued Office operation does not release a running Word batch early', async () => {
  const adapter = new ProductionOfficeAdapter({}, 'windows')
  const signal = new AbortController()
  const ready = Promise.withResolvers(),
    finish = Promise.withResolvers()
  const events = []
  const running = adapter.execute(async () => {
    events.push(1)
    ready.resolve()
    await finish.promise
    events.push(2)
  }, signal.signal)
  await ready.promise
  signal.abort()
  const next = adapter.execute(async () => events.push(3))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [1])
  finish.resolve()
  await assert.rejects(running, { code: 'cancelled' })
  await next
  assert.deepEqual(events, [1, 2, 3])
  adapter.dispose()
})
test('Reading section 128 and the last note uses one metadata batch each and rejects missing items', async () => {
  const metadata = []
  const make = () => ({
    items: Array.from({ length: 128 }, (_, ordinal) => ({
      body: { ordinal },
      getHeader: variant => ({ variant, ordinal }),
    })),
    load(query) {
      metadata.push(query)
    },
  })
  const host = { sections: make(), body: { footnotes: make(), endnotes: make() } }
  let syncs = 0
  const sync = async () => {
    syncs++
  }
  for (const mode of ['section', 'header', 'footnote', 'endnote']) {
    const result = await readStoryBody(host, { mode, section: 127, note: 127, variant: 'even' }, sync)
    assert.equal(result.ordinal, 127)
    if (mode === 'header') assert.equal(result.variant, 'EvenPages')
  }
  assert.equal(syncs, 4)
  assert.deepEqual(metadata, [
    { body: { type: true }, $top: 128 },
    { body: { type: true }, $top: 128 },
    { type: true, $top: 128 },
    { type: true, $top: 128 },
  ])
  host.sections.items = []
  await assert.rejects(readStoryBody(host, { mode: 'section', section: 5 }, sync), { code: 'context_empty' })
  await assert.rejects(readStoryBody(host, { mode: 'footnote', note: 1 }, sync), { code: 'context_limit' })
})

test('The overview samples the whole current window and sequential reads cover it without skipping text', () => {
  for (let size = 1; size <= contextLimits.scan; size++) {
    const rows = Array.from({ length: size }, (_, i) => ({ path: [i < 48 ? '事業计划' : '风险与机制'] }))
    const overview = selectParagraphs(rows, '', 0, 'overview')
    assert.equal(overview[0], 0)
    assert.equal(overview.at(-1), size - 1)
    assert.equal(new Set(overview).size, Math.min(contextLimits.blocks, size))
    const sequential = Array.from({ length: contextLimits.scan / contextLimits.blocks }, (_, i) =>
      selectParagraphs(rows, '风险', i, 'sequential'),
    ).flat()
    assert.deepEqual(
      sequential,
      rows.map((_, i) => i),
    )
  }
  const rows = Array.from({ length: 96 }, (_, i) => ({ path: [i < 48 ? '项目时间表' : '风险与机制'] }))
  assert.equal(selectParagraphs(rows, '有哪些值得关注的风险？', 0)[0], 48)
  assert.equal(selectParagraphs(rows, '风险', 0)[0], 48)
})

test('Heading paths narrow keyword reads, and one-based tool chunks page across matches', async () => {
  const loaded = []
  const rows = Array.from({ length: 100 }, (_, i) => ({
    path: i < 20 ? ['Appendix'] : ['Introduction', 'Findings'],
    paragraph: {
      load(key) {
        assert.equal(key, 'text')
        loaded.push(i)
      },
      text: i % 2 === 0 ? 'Summary of RISKS' : 'Other',
    },
  }))
  const scope = { chunk: 0, heading: 'find' }
  const sync = async () => {}
  const first = await matchingParagraphs(rows, scope, '', sync)
  assert.equal(first.selected[0], 20)
  assert.equal(first.selected.length, contextLimits.blocks)
  assert.equal(first.hasMoreChunks, true)
  assert.deepEqual(loaded, [])
  const later = await matchingParagraphs(rows, { ...scope, keyword: 'risk', chunk: 1 }, '', sync)
  assert.deepEqual(
    later.selected,
    Array.from({ length: 40 - contextLimits.blocks }, (_, i) => 20 + 2 * (contextLimits.blocks + i)),
  )
  assert.equal(loaded[0], 20)
  assert.equal(loaded.length, 80)
  assert.equal(later.hasMoreChunks, false)
  assert.deepEqual(await matchingParagraphs(rows, { ...scope, heading: 'missing' }, '', sync), {
    selected: [],
    hasMoreChunks: false,
  })
  const exact = { ...scope, keyword: 'risks', chunkSize: 16 }
  assert.equal((await matchingParagraphs(rows, exact, '', sync)).hasMoreChunks, true)
  assert.equal((await matchingParagraphs(rows.slice(0, 52), exact, '', sync)).hasMoreChunks, false)
  assert.equal(
    (await matchingParagraphs(rows, { ...scope, heading: undefined, strategy: 'sequential' }, '', sync)).hasMoreChunks,
    true,
  )
})

test('Physical pagination is optional and requires both the desktop set and the live page members', async () => {
  const members = Object.fromEntries(primitiveRegistry.flatMap(group => group.members.map(name => [name, true])))
  const access = supports =>
    documentAccess(createOfficeReport('windows', supports, members, 'read_only', 'NoProtection'))
  assert.equal(access(() => true).features.includes('pages'), true)
  const legacy = access((set, version) => set === 'WordApi' && Number(version) <= 1.3)
  assert.equal(legacy.features.includes('pages'), false)
  assert.ok(legacy.supportedScopes.includes('document'))
  members['Range.pages'] = false
  assert.equal(access(() => true).features.includes('pages'), false)
  const badPage = { pages: { load: () => ({ items: [{ index: 0 }] }) } }
  const sync = async () => {}
  assert.deepEqual(await readPageIndices([badPage], sync, false), [undefined])
  await assert.rejects(readPageIndices([badPage], sync, true), { code: 'pages_unavailable' })
  await assert.rejects(
    readPageIndices(
      [badPage],
      async () => {
        throw new Error('View cannot paginate')
      },
      true,
    ),
    { code: 'pages_unavailable' },
  )
})

test('A physical page narrows keyword reads before chunking without changing paragraph positions', async () => {
  const loaded = []
  const rows = [[1], [1, 2], [2], [2, 3], [3]].map((pages, ordinal) => ({
    paragraph: {
      getRange: () => ({
        pages: {
          load: options => {
            assert.deepEqual(options, { index: true, $top: contextLimits.pagesPerBlock + 1 })
            return { items: pages.map(index => ({ index })) }
          },
        },
      }),
      load: () => loaded.push(ordinal),
      text: 'Match',
    },
  }))
  const scope = { chunk: 1, chunkSize: 1, page: 2, keyword: 'Match' }
  const result = await matchingParagraphs(rows, scope, '', async () => {})
  assert.deepEqual(loaded, [1, 2, 3])
  assert.deepEqual(result, { selected: [2], hasMoreChunks: true })
})

function nativeTargets() {
  let syncs = 0
  const nodes = Array.from({ length: 14 }, (_, index) => ({
    uniqueLocalId: 'p' + index,
    load() {},
    getNextOrNullObject: () => nodes[index + 1],
    getPreviousOrNullObject: () => nodes[index - 1],
    getRange: () => ({
      compareLocationWith: range => ({
        get value() {
          assert.ok(syncs > 0, 'host values need a sync first')
          return range.index === index ? 'Equal' : 'After'
        },
      }),
    }),
  }))
  const context = {
    document: { getParagraphByUniqueLocalId: id => nodes.find(n => n.uniqueLocalId === id) },
    sync: async () => {
      syncs++
    },
  }
  const targets = nodes
    .slice(1, -1)
    .map((paragraph, i) => ({ paragraph, range: { index: i + 1 }, isTable: false, preserveAdjacent: true }))
  return {
    context,
    targets,
    get syncs() {
      return syncs
    },
  }
}
test('Twelve Word paragraphs are reacquired in one batch and preserve only neighbors outside the reviewed set', async () => {
  const graph = nativeTargets()
  let checks = 0
  const neighbors = await matchNativeParagraphs(graph.context, graph.targets, () => checks++)
  assert.equal(graph.syncs, 1)
  assert.equal(checks, 1)
  assert.deepEqual(
    neighbors.map(n => [n.anchorId, n.adjacent.uniqueLocalId, n.side]),
    [
      ['p1', 'p0', 'Before'],
      ['p12', 'p13', 'After'],
    ],
  )
})
test('A mismatched or duplicate paragraph identity or invalidation during the batch fails before tracking', async () => {
  const { context, targets } = nativeTargets()
  await assert.rejects(
    matchNativeParagraphs(context, [targets[0], targets[0]], () => {}),
    { code: 'stale_target' },
  )
  const stale = targets.map(t => ({ ...t }))
  stale[7].range = { index: -1 }
  await assert.rejects(
    matchNativeParagraphs(context, stale, () => {}),
    { code: 'stale_target' },
  )
  await assert.rejects(
    matchNativeParagraphs(context, targets, () => {
      throw new Error('invalidated')
    }),
    /invalidated/,
  )
  const first = targets[0].paragraph
  context.document.getParagraphByUniqueLocalId = () => first
  await assert.rejects(
    matchNativeParagraphs(context, targets, () => {}),
    { code: 'stale_target' },
  )
})
test('Captured ranges are checked eight at a time including text that overlaps the requested targets', async () => {
  const batches = []
  let queued = 0
  const context = {
    async sync() {
      batches.push(queued)
      queued = 0
    },
  }
  const guards = Array.from({ length: 19 }, (_, i) => ({
    range: {
      text: 'paragraph ' + i,
      load() {
        queued++
      },
      getOoxml: () => ({ value: '' }),
      compareLocationWith: () => ({ value: 'Equal' }),
    },
    expectedText: 'paragraph ' + i,
  }))
  const check = () => {}
  const capture = () => captureRangeGuards(context, { guards }, { story: 'body' }, [{}], [], check)
  assert.deepEqual(await capture(), [])
  assert.deepEqual(batches, [8, 8, 3])
  guards[10].range.text = 'changed'
  await assert.rejects(capture(), { code: 'stale_target' })
  assert.deepEqual(batches, [8, 8, 3, 8, 8])
})
function delayedDocument() {
  const members = Object.fromEntries(primitiveRegistry.flatMap(group => group.members.map(name => [name, true])))
  const report = createOfficeReport('windows', () => true, members, 'read_write', 'NoProtection')
  const pending = Promise.withResolvers()
  const calls = []
  const port = lazyDocument(report, () => {
    calls.push('load')
    return pending.promise
  })
  let signal
  const instance = {
    read: async () => calls.push('read'),
    readForProposal: async (...args) => calls.push(args[3]),
    subscribeInvalidation(handler) {
      signal = handler
    },
    invalidate() {
      signal()
    },
    dispose() {
      calls.push('dispose')
      signal?.()
    },
  }
  return { port, calls, finish: () => pending.resolve(instance) }
}

test('Only a fresh read loads Word operations, with a shared loader and independent cancellation', async () => {
  const { port, calls, finish } = delayedDocument()
  assert.ok(port.supportedScopes.includes('selection') && port.planningAvailable)
  await assert.rejects(port.navigate({}, {}), { code: 'context_stale' })
  await assert.rejects(port.assertFresh({}, {}), { code: 'context_stale' })
  await assert.rejects(port.withExecution(), { code: 'stale_target' })
  await assert.rejects(port.withRecovery(), { code: 'recovery_unavailable' })
  await assert.rejects(port.read({}, '', { aborted: true }), { code: 'cancelled' })
  assert.deepEqual(calls, [])
  const first = new AbortController()
  const read = port.read({}, '', first.signal)
  const planning = port.readForProposal({}, '', { aborted: false }, 'draft')
  first.abort()
  finish()
  await assert.rejects(read, { code: 'cancelled' })
  await planning
  assert.deepEqual(calls, ['load', 'draft'])
  const events = []
  const stop = port.subscribeInvalidation(() => events.push('changed'))
  port.invalidate()
  stop()
  await port.read({}, '', { aborted: false })
  port.dispose()
  assert.deepEqual(calls, ['load', 'draft', 'read', 'dispose'])
  assert.deepEqual(events, ['changed'])
})

test('A late module load cannot read after the scope changes or the pane closes', async () => {
  for (const mode of ['invalidate', 'dispose']) {
    const { port, calls, finish } = delayedDocument()
    const read = port.read({}, '', { aborted: false })
    port[mode]()
    finish()
    await assert.rejects(read, { code: 'context_stale' })
    port.dispose()
    assert.deepEqual(calls, ['load', 'dispose'])
    await assert.rejects(port.read({}, '', { aborted: false }), { code: 'context_unavailable' })
  }
})
