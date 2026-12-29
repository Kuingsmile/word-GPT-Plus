import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ProductionOfficeAdapter } from '../packages/office/src/adapter.ts'
import { OfficeBootstrap, selectBootstrapMode } from '../packages/office/src/bootstrap.ts'
import { createOfficeReport, primitiveRegistry, supportsPageNumbers } from '../packages/office/src/capabilities.ts'
import { readBlocks } from '../packages/office/src/context-reader.ts'
import { lazyDocument } from '../packages/office/src/lazy-document.ts'
import { readPageIndices } from '../packages/office/src/range-metadata.ts'
import { readStoryBody } from '../packages/office/src/story.ts'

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
  assert.equal(createOfficeReport('windows', () => true, members, 'read_write', 'NoProtection').coreReady, true)
  members['Body.getRange()'] = false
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
test('Reading section 300 and the last note uses one metadata batch each and rejects missing items', async () => {
  const metadata = []
  const make = () => ({
    items: Array.from({ length: 300 }, (_, ordinal) => ({
      body: { ordinal },
      getHeader: variant => ({ variant, ordinal }),
      getFooter: variant => ({ variant, ordinal }),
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
  for (const mode of ['section', 'header', 'footer', 'footnote', 'endnote']) {
    const result = await readStoryBody(host, { scope: mode, section: 300, note: 300, variant: 'even' }, sync)
    assert.equal(result.ordinal, 299)
    if (mode === 'header' || mode === 'footer') assert.equal(result.variant, 'EvenPages')
  }
  assert.equal(syncs, 5)
  assert.deepEqual(metadata, [
    { body: { type: true }, $top: 300 },
    { body: { type: true }, $top: 300 },
    { body: { type: true }, $top: 300 },
    { type: true, $top: 300 },
    { type: true, $top: 300 },
  ])
  host.sections.items = []
  await assert.rejects(readStoryBody(host, { scope: 'section', section: 5 }, sync), { code: 'context_empty' })
  await assert.rejects(readStoryBody(host, { scope: 'footnote', note: 301 }, sync), { code: 'context_empty' })
})

test('Physical pagination is optional and requires both the desktop set and the live page members', async () => {
  const members = Object.fromEntries(primitiveRegistry.flatMap(group => group.members.map(name => [name, true])))
  const access = supports =>
    supportsPageNumbers(createOfficeReport('windows', supports, members, 'read_only', 'NoProtection'))
  assert.equal(
    access(() => true),
    true,
  )
  const legacy = access((set, version) => set === 'WordApi' && Number(version) <= 1.3)
  assert.equal(legacy, false)
  members['Range.pages'] = false
  assert.equal(
    access(() => true),
    false,
  )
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

test('Whole-story reads return every block in a few batches, with optional page, path and keyword filters', async () => {
  let syncs = 0,
    id = 0
  const items = Array.from({ length: 1500 }, (_, i) => {
    const isHeading = i % 300 === 0
    const text = isHeading ? 'Heading ' + i : i % 2 === 0 ? 'Value ' + i : 'Other'
    const nil = { load: () => ({ isNullObject: true }) }
    const paragraph = {
      tableNestingLevel: 0,
      load() {},
      outlineLevel: isHeading ? 1 : 10,
      styleBuiltIn: isHeading ? 'Heading1' : 'Normal',
      listItemOrNullObject: nil,
      listOrNullObject: nil,
      leftIndent: 0,
      firstLineIndent: 0,
      getRange: () => ({
        text,
        load() {},
        inlinePictures: { load: () => ({ items: [] }) },
        paragraphs: { getFirstOrNullObject: () => paragraph },
        pages: { load: () => ({ items: [{ index: Math.floor(i / 100) + 1 }] }) },
      }),
    }
    return paragraph
  })
  const host = { body: { paragraphs: { items, load() {} } } }
  const read = (request, pages = true) =>
    readBlocks(
      host,
      request,
      async () => {
        syncs++
      },
      pages,
      () => 'target_' + ++id,
    )
  const full = await read({})
  assert.equal(full.snapshot.blocks.length, 1500)
  assert.equal(full.targets.size, 1500)
  assert.deepEqual(full.snapshot.blocks[1498].path, ['Heading 1200'])
  assert.equal(syncs, 3)
  const filtered = await read({ page: 15, keyword: 'value', heading: '1200' })
  assert.equal(filtered.targets.size, 50)
  assert.equal(filtered.snapshot.blocks[0].ordinal, 1400)
  assert.equal((await read({ headingLevel: 1 })).targets.size, 5)
  await assert.rejects(read({ page: 1 }, false), { code: 'pages_unavailable' })
})

function delayedDocument() {
  const pending = Promise.withResolvers(),
    calls = []
  const port = lazyDocument(() => {
    calls.push('load')
    return pending.promise
  })
  const finish = () =>
    pending.resolve({
      async read() {
        calls.push('read')
      },
      async apply(edit) {
        calls.push(edit.kind)
        return 1
      },
      dispose() {
        calls.push('dispose')
      },
    })
  return { port, calls, finish }
}

test('An insert can load the Word adapter directly and a concurrent cancelled read does not cancel it', async () => {
  const { port, calls, finish } = delayedDocument()
  await assert.rejects(port.read({}, { aborted: true }), { code: 'cancelled' })
  assert.deepEqual(calls, [])
  const first = new AbortController()
  const insert = port.apply({ kind: 'insert_content', mode: 'replace', text: 'First' }, { aborted: false })
  const read = port.read({}, first.signal)
  first.abort()
  finish()
  await assert.rejects(read, { code: 'cancelled' })
  assert.equal(await insert, 1)
  await port.read({}, { aborted: false })
  port.dispose()
  assert.deepEqual(calls, ['load', 'insert_content', 'read', 'dispose'])
})
test('A late module load cannot act after closing the pane', async () => {
  const { port, calls, finish } = delayedDocument()
  const read = port.read({}, { aborted: false })
  port.dispose()
  finish()
  await assert.rejects(read, { code: 'cancelled' })
  assert.deepEqual(calls, ['load', 'dispose'])
})
