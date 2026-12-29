import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ProductionStructuralWordPort } from '../packages/office/src/document-context.ts'
import { readInlinePictures } from '../packages/office/src/document-images.ts'
import { applyEdit, editTargets } from '../packages/office/src/edit-execution.ts'
import { watchSelection } from '../packages/office/src/selection.ts'

test('Image batches read just the requested page, honor Word syncs and detect file signatures', async () => {
  const samples = ['iVBORw0KGgo=', 'data:image/jpg;base64,/9j/AA==', 'R0lGODlh', 'UklGRgAAAABXRUJQ', 'bad!', 'YWJj']
  let syncs = 0
  const loaded = []
  const pictures = samples.map((data, index) => ({
    width: index + 100,
    height: 20,
    altTextTitle: 'Title ' + index,
    altTextDescription: 'Description ' + index,
    getBase64ImageSrc() {
      assert.equal(syncs % 2, 1)
      loaded.push(index)
      return {
        get value() {
          assert.equal(syncs % 2, 0)
          return data
        },
      }
    },
  }))
  const range = {
    inlinePictures: {
      load(fields) {
        assert.match(fields, /width,height,altTextTitle,altTextDescription/)
      },
      items: pictures,
    },
  }
  const sync = async () => {
    syncs++
  }
  const first = await readInlinePictures(range, {}, sync)
  assert.equal(first.nextStart, 5)
  assert.equal(first.total, 6)
  assert.deepEqual(
    first.pictures.map(p => p.image.mediaType),
    ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  )
  assert.equal(first.pictures[1].image.data, '/9j/AA==')
  assert.equal(first.pictures[2].altTextTitle, 'Title 2')
  assert.equal(first.pictures[3].width, 103)
  assert.deepEqual(loaded, [0, 1, 2, 3])
  const last = await readInlinePictures(range, { start: first.nextStart }, sync)
  assert.equal(last.pictures[0].index, 5)
  assert.ok(last.pictures.every(p => p.image === undefined))
  assert.equal(last.nextStart, undefined)
  assert.equal(syncs, 4)
  assert.deepEqual(await readInlinePictures(range, { start: 7 }, sync), { total: 6, pictures: [] })
  assert.equal(syncs, 5)
})

test('Inline image queries distinguish selection, document, stale targets and aborted Word batches', async t => {
  const original = globalThis.Word
  t.after(() => {
    globalThis.Word = original
  })
  const loads = []
  const range = name => ({ inlinePictures: { items: [], load: () => loads.push(name) } })
  const document = { body: range('document'), getSelection: () => range('selection') }
  const port = new ProductionStructuralWordPort(work => Promise.resolve().then(work))
  const controller = new AbortController()
  const { signal } = controller
  globalThis.Word = {
    run: work =>
      work({
        document,
        sync: async () => {
          if (loads.length === 3) controller.abort()
        },
      }),
  }
  await port.readImages({ scope: 'selection' }, signal)
  await port.readImages({}, signal)
  await assert.rejects(port.readImages({ targetId: 'stale' }, signal), { code: 'stale_target' })
  await assert.rejects(port.readImages({}, signal), { code: 'cancelled' })
  await assert.rejects(port.readImages({ scope: 'selection' }, signal), { code: 'cancelled' })
  assert.deepEqual(loads, ['selection', 'document', 'document'])
  port.dispose()
})

function wordActions() {
  const writes = []
  const searches = []
  const contents = [
    ['a', 'b'],
    ['c', 'd'],
  ]
  function range(origin) {
    return {
      insertComment: text => writes.push({ origin, text }),
      insertTable: (...args) => writes.push({ origin, args }),
      search(needle, options) {
        searches.push({ origin, needle, options })
        return {
          load() {},
          items: ['A', 'a', 'A'].map((text, index) => ({
            text,
            insertText: value => writes.push({ index, value }),
            delete: () => writes.push({ index }),
          })),
        }
      },
    }
  }
  const table = {
    values: contents,
    load() {},
    getCell: (row, column) => ({
      body: { getRange: () => ({ insertText: text => writes.push({ row, column, text }) }) },
    }),
    addRows: (...args) => writes.push(['addRows', ...args]),
    addColumns: (...args) => writes.push(['addColumns', ...args]),
    deleteRows: (...args) => writes.push(['deleteRows', ...args]),
    deleteColumns: (...args) => writes.push(['deleteColumns', ...args]),
  }
  const host = {
    getSelection: () => range('selection'),
    body: { getRange: () => range('document'), tables: { load() {}, items: [table] } },
  }
  const targets = new Map([['p1', { type: 'paragraph', range: range('paragraph') }]])
  let dispatches = 0
  const run = edit =>
    applyEdit(
      host,
      edit,
      targets,
      undefined,
      async () => {},
      () => dispatches++,
    )
  return {
    run,
    writes,
    searches,
    get dispatches() {
      return dispatches
    },
  }
}

test('Comments and literal find/replace use the requested Word scope and one dispatch per operation', async () => {
  const fixture = wordActions()
  const { run, writes, searches } = fixture
  await run({ kind: 'add_comment', text: 'Check' })
  await run({ kind: 'add_comment', targetId: 'p1', text: 'Here' })
  const replace = { kind: 'find_replace', find: '^p', replace: 'a', matchCase: true, matchWholeWord: true }
  assert.equal(await run(replace), 2)
  assert.deepEqual(writes, [
    { origin: 'selection', text: 'Check' },
    { origin: 'paragraph', text: 'Here' },
    { index: 2, value: 'a' },
    { index: 0, value: 'a' },
  ])
  assert.equal(await run({ ...replace, scope: 'selection', replace: '' }), 3)
  await run({ ...replace, targetId: 'p1' })
  assert.deepEqual(
    searches.map(s => s.origin),
    ['document', 'selection', 'paragraph'],
  )
  assert.equal(searches[0].needle, '^^p')
  assert.equal(searches[0].options.matchWildcards, false)
  assert.equal(searches[0].options.matchWholeWord, true)
  assert.equal(searches[0].options.matchCase, true)
  assert.equal(fixture.dispatches, 5)
  assert.deepEqual(editTargets({ ...replace, targetId: 'p1' }), ['p1'])
  await assert.rejects(run({ ...replace, find: 'x'.repeat(256) }), { code: 'invalid_request' })
})

test('Native tables use one-based addressing and validate all cells before the first edit', async () => {
  const fixture = wordActions()
  const { run, writes } = fixture
  const rows = [
    ['Name', 'Time'],
    ['Demo', '12'],
  ]
  await run({ kind: 'create_table', rows })
  assert.deepEqual(writes, [{ origin: 'selection', args: [2, 2, 'After', rows] }])
  const change = (action, options) => run({ kind: 'edit_table', table: 1, action, ...options })
  await change('add_rows', { count: 2 })
  await change('add_columns', { position: 'start' })
  await change('remove_rows', { index: 2 })
  await change('remove_columns', { index: 1 })
  assert.deepEqual(writes.slice(1), [
    ['addRows', 'End', 2],
    ['addColumns', 'Start', 1],
    ['deleteRows', 1, 1],
    ['deleteColumns', 0, 1],
  ])
  await assert.rejects(change('remove_columns', { index: 1, count: 2 }), { code: 'invalid_request' })
  const cells = [
    { row: 1, column: 2, text: 'new' },
    { row: 2, column: 1, original: 'c', text: 'next' },
  ]
  await assert.rejects(
    change('update_cells', { cells: [...cells, { row: 2, column: 2, text: 'bad', original: 'wrong' }] }),
    { code: 'stale_target' },
  )
  await assert.rejects(change('update_cells', { cells: [...cells, { row: 4, column: 1, text: 'missing' }] }), {
    code: 'invalid_request',
  })
  assert.equal(fixture.dispatches, 5)
  assert.equal(await change('update_cells', { cells }), 2)
  assert.deepEqual(writes.slice(5), [
    { row: 0, column: 1, text: 'new' },
    { row: 1, column: 0, text: 'next' },
  ])
  assert.equal(fixture.dispatches, 6)
})

test('Word selection notifications coalesce, read only selected text and release the exact handler', async t => {
  let handler,
    reads = 0
  globalThis.Office = {
    EventType: { DocumentSelectionChanged: 'change' },
    AsyncResultStatus: { Succeeded: 'ok' },
    context: {
      document: {
        addHandlerAsync(event, listener, done) {
          assert.equal(event, 'change')
          handler = listener
          done({ status: 'ok' })
        },
        removeHandlerAsync(event, options) {
          assert.equal(event, 'change')
          assert.equal(options.handler, handler)
          handler = undefined
        },
      },
    },
  }
  globalThis.Word = {
    run: async fn =>
      fn({
        document: {
          getSelection: () => ({
            load: key => {
              assert.equal(key, 'text')
              reads++
            },
            text: 'A🙂 中文',
          }),
        },
        sync: async () => {},
      }),
  }
  t.after(() => {
    delete globalThis.Word
    delete globalThis.Office
  })
  const ready = Promise.withResolvers()
  const stop = watchSelection(fn => fn(), ready.resolve)
  for (let i = 0; i < 50; i++) handler()
  assert.deepEqual(await ready.promise, { characters: 5, snippet: 'A🙂 中文' })
  assert.equal(reads, 1)
  handler()
  stop()
  assert.equal(handler, undefined)
})
