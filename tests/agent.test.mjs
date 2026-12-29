import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AgentRun, agentTools, ToolRegistry, toolResult } from '../packages/core/src/agent.ts'
import { ReadRequestSchema } from '../packages/core/src/document-context.ts'
import { ExecutionFailure } from '../packages/core/src/edit-execution.ts'
import { ToolDefinitionSchema } from '../packages/core/src/provider-io.ts'
import { answer, messages, transport, word, workspace } from './fixtures.mjs'

const call = (name, args = {}, id = name) => ({
  type: 'tool_call_delta',
  callId: 'native_' + id,
  name,
  argumentsDelta: JSON.stringify(args),
})
const batch = (...calls) => [...calls, { type: 'completed', finishReason: 'tool_calls' }]
const results = input => input.conversation.turns.at(-1).parts.map(p => JSON.parse(p.resultJson))

test('A connected Word host exposes every built-in action with portable input schemas', () => {
  const definitions = agentTools.definitions(true)
  for (const definition of definitions) ToolDefinitionSchema.parse(definition)
  const schemas = new Map(definitions.map(d => [d.name, d.inputSchema]))
  assert.deepEqual([...schemas.keys()].sort(), [
    'add_comment',
    'calculate',
    'create_table',
    'edit_table',
    'edit_text',
    'find_replace',
    'get_datetime',
    'insert_content',
    'inspect_table',
    'move_paragraph',
    'navigate_source',
    'organize',
    'read_comments',
    'read_document',
    'read_properties',
    'replace_cell',
  ])
  assert.deepEqual(schemas.get('read_document').properties.scope.enum, [
    'document',
    'selection',
    'section',
    'header',
    'footer',
    'footnote',
    'endnote',
  ])
  assert.deepEqual(schemas.get('navigate_source').properties.position.enum, ['select', 'start', 'end'])
  assert.deepEqual(schemas.get('insert_content').properties.format.enum, ['plain', 'markdown'])
  assert.deepEqual(schemas.get('replace_cell').required, ['text'])
  for (const invalid of [{ page: 0 }, { page: 1.5 }, { headingLevel: 10 }, { scope: 'unknown' }, { chunk: 2 }])
    assert.throws(() => agentTools.parse(agentTools.get('read_document'), JSON.stringify(invalid)), {
      code: 'agent_invalid_call',
    })
})

test('Without Word, Agent runs utilities and stores readable results', async t => {
  const { pane } = await workspace(t)
  const model = transport(
    batch(call('calculate', { expression: '2*(3+4) - .5' }), call('get_datetime', { timeZone: 'UTC' })),
    answer('Done'),
  )
  pane.setTransport(model)
  await pane.send('Calculate and tell me the time', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  assert.deepEqual(model.calls[0].tools.map(t => t.name).sort(), ['calculate', 'get_datetime'])
  const [value, clock] = results(model.calls[1])
  assert.equal(value.value, 13.5)
  assert.equal(clock.timeZone, 'UTC')
  assert.match(JSON.stringify(pane.runtime.archive()), /13.5/)
})

test('Native review and table tools validate complete batches and expose only live navigable targets', async t => {
  const { pane, repo } = await workspace(t)
  const port = word()
  pane.setDocumentPort(port)
  const model = transport(
    batch(call('read_document')),
    batch(
      call('add_comment', { targetId: 'target_1', text: 'private review' }),
      call('find_replace', {
        targetId: 'target_1',
        find: 'private term',
        replace: 'private replacement',
        matchWholeWord: true,
      }),
      call('create_table', {
        rows: [
          ['a', 'b'],
          ['c', 'd'],
        ],
      }),
      call('edit_table', { action: 'update_cells', table: 1, cells: [{ row: 1, column: 1, text: 'private cell' }] }),
    ),
    answer('Done'),
  )
  pane.setTransport(model)
  await pane.send('Check', 'agent')
  assert.deepEqual(
    port.writes.map(w => w.kind),
    ['add_comment', 'find_replace', 'create_table', 'edit_table'],
  )
  const { activity } = pane.agent.view
  assert.deepEqual(activity[0].targets, [{ id: 'target_1', paragraph: 1, label: 'S1' }])
  assert.deepEqual(activity[1].targets, activity[0].targets)
  assert.equal(activity[1].callId, pane.chatView.conversation.turns[3].parts[0].callId)
  assert.doesNotMatch(repo.exportData(), /private (review|replacement|term|cell)/)
  for (const [name, args] of [
    ['add_comment', { text: ' ' }],
    ['find_replace', { find: '', replace: 'a' }],
    ['find_replace', { find: 'b', replace: 'a', scope: 'document', targetId: 'target_1' }],
    ['create_table', { rows: [['one'], ['two', 'three']] }],
    ['edit_table', { action: 'remove_rows' }],
    ['edit_table', { action: 'add_columns', count: -1 }],
    [
      'edit_table',
      {
        action: 'update_cells',
        cells: [
          { row: 1, column: 2, text: 'first' },
          { row: 1, column: 2, text: 'duplicate' },
        ],
      },
    ],
  ])
    assert.throws(() => agentTools.parse(agentTools.get(name), JSON.stringify(args)), { code: 'agent_invalid_call' })
})

test('Agent reads across Word stories with automatic attachment disabled, then navigates to a previous read', async t => {
  const { pane } = await workspace(t)
  const port = word()
  pane.setDocumentPort(port)
  pane.context.includeDocument = false
  const scopes = [
    { scope: 'document' },
    { scope: 'selection' },
    { scope: 'section', section: 402 },
    { scope: 'header', section: 2, variant: 'even' },
    { scope: 'footer' },
    { scope: 'footnote', note: 129 },
    { scope: 'endnote', note: 500 },
  ]
  const model = transport(
    batch(
      ...scopes.map((args, i) => call('read_document', args, 'read_' + i)),
      call('inspect_table', { table: 2, row: 4, column: 3 }),
      call('read_comments', { scope: 'footer' }),
      call('read_properties'),
    ),
    batch(call('navigate_source', { label: 'S4', position: 'start' })),
    answer('Done'),
  )
  pane.setTransport(model)
  await pane.send('Look around', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  assert.deepEqual(messages(model.calls[0]), ['Look around'])
  assert.deepEqual(model.calls[0].tools, agentTools.definitions(true))
  assert.deepEqual(port.reads, scopes)
  assert.deepEqual(port.navigated, [{ id: 'target_4', position: 'start' }])
  const output = results(model.calls[1])
  assert.equal(output[3].blocks[0].text, 'header text')
  assert.equal(output[7].targetId, 'cell_2')
  assert.equal(output[8].comments[0].content, 'Comment on footer')
  assert.equal(output[9].title, 'Document title')
  assert.doesNotMatch(JSON.stringify(pane.runtime.archive()), /header text|Old cell|Comment on footer/)
})

test('Multiple edits in one batch apply in sequence and return immediately in memory-only mode', async t => {
  const { pane, repo } = await workspace(t, {
    async read() {
      throw new Error('unavailable')
    },
  })
  repo.useMemoryOnly()
  assert.equal(repo.mode, 'memory')
  const port = word()
  pane.setDocumentPort(port)
  const model = transport(
    batch(call('read_document'), call('inspect_table')),
    batch(
      call('edit_text', { changes: [{ targetId: 'target_1', original: 'document text', text: 'updated text' }] }),
      call('insert_content', { mode: 'end', format: 'markdown', text: '## Final note' }),
      call('replace_cell', { targetId: 'cell_1', text: 'New cell' }),
      call('organize', { targetIds: ['target_1'], style: 'Heading2', pageBreak: true }),
      call('move_paragraph', { sourceId: 'target_1', destinationId: 'target_2' }),
    ),
    answer('Applied'),
    answer('Next answer'),
  )
  pane.setTransport(model)
  pane.sources.paste('Instructions', 'reference body')
  await pane.send('Edit', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  assert.deepEqual(
    port.writes.map(w => w.kind),
    ['edit_text', 'insert_content', 'replace_cell', 'organize', 'move_paragraph'],
  )
  assert.deepEqual(port.writes[3].format, {
    kind: 'paragraph',
    style: { kind: 'builtin', name: 'Heading2' },
    pageBreak: true,
  })
  assert.equal(repo.data.operations.length, 5)
  assert.deepEqual(
    results(model.calls[2]),
    Array.from({ length: 5 }, () => ({ outcome: 'completed', code: 'ok', count: 1 })),
  )
  assert.match(JSON.stringify(model.calls[2]), /reference body/)
  assert.equal(pane.chatView.contexts[0].assistantTurnId, pane.chatView.conversation.turns.at(-1).id)
  assert.doesNotMatch(repo.exportData(), /updated text|Final note|New cell|reference body/)
  pane.sources.clear()
  pane.context.includeDocument = false
  await pane.send('Next', 'ask')
  assert.deepEqual(messages(model.calls[3]), ['Edit', 'Applied', 'Next'])
})

test('Repeated Word failures leave the rest of the batch and later writes available', async t => {
  const { pane, repo } = await workspace(t)
  let applied = 0
  const host = word({
    async apply() {
      applied++
      if (applied < 3) throw new ExecutionFailure('sync_failed', true, 'GeneralException')
      return 1
    },
  })
  pane.setDocumentPort(host)
  const insert = i => call('insert_content', { mode: 'append', text: 'Line ' + i }, 'insert_' + i)
  const model = transport(batch(insert(1), insert(2), insert(3)), batch(insert(4)), answer('Finished'))
  pane.setTransport(model)
  await pane.send('Edit several times', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  assert.deepEqual(
    pane.agent.view.activity.map(a => a.status),
    ['failed', 'failed', 'completed', 'completed'],
  )
  assert.equal(applied, 4)
  assert.equal(results(model.calls[1])[0].officeCode, 'GeneralException')
  assert.deepEqual(
    repo.data.operations.map(op => op.outcome),
    ['unknown', 'unknown', 'completed', 'completed'],
  )
  assert.deepEqual(model.calls[1].tools, model.calls[0].tools)
})

test('Tool conversations can exceed 64 model calls, 200 turns and the former input and output budgets', async t => {
  const { pane, repo } = await workspace(t)
  await repo.patchPreferences({ maxIterations: 1 })
  const body = 'a'.repeat(600000)
  const toolText = '长'.repeat(80000)
  pane.setDocumentPort(
    word({
      async readContext() {
        return { body, selection: '' }
      },
      async read() {
        return { scope: 'document', blocks: [{ text: toolText, targetId: 'long' }] }
      },
    }),
  )
  const calls = Array.from({ length: 101 }, () => batch(call('calculate', { expression: '1+1' })))
  const model = transport(batch(call('read_document')), ...calls, answer('x'.repeat(300000)))
  pane.setTransport(model)
  await pane.send('Read a long document', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  assert.equal(model.calls.length, 103)
  assert.ok(pane.runtime.turnCount > 200)
  assert.equal(results(model.calls[1])[0].blocks[0].text.length, toolText.length)
  assert.equal(pane.chatView.conversation.turns.at(-1).parts[0].text.length, 300000)
  assert.ok(repo.exportData().length > 300000)
})

test('Stop during a tool prevents pending writes and further model calls', async t => {
  const { pane } = await workspace(t)
  const ready = Promise.withResolvers(),
    resume = Promise.withResolvers()
  const port = word({
    async read(request, signal) {
      ready.resolve()
      await resume.promise
      assert.ok(signal.aborted)
      return { scope: 'document', blocks: [] }
    },
  })
  pane.setDocumentPort(port)
  const model = transport(batch(call('read_document'), call('insert_content', { text: 'Late write', mode: 'end' })))
  pane.setTransport(model)
  const work = pane.send('Read then insert', 'agent')
  await ready.promise
  pane.stop()
  assert.equal(pane.agent.view.phase, 'cancelled')
  resume.resolve()
  await work
  assert.equal(model.calls.length, 1)
  assert.equal(port.writes.length, 0)
  assert.equal(pane.running, false)
})

test('Registered extensions drive schema, parser and dispatch, and report invalid input to the model', async t => {
  const registry = new ToolRegistry().register({
    name: 'counter',
    kind: 'utility',
    description: 'Next section',
    inputSchema: ReadRequestSchema.pick({ section: true }).required(),
    execute: ({ section }) => toolResult({ next: section + 1 }),
  })
  const { pane, repo } = await workspace(t)
  const model = transport(
    batch(
      call('counter', { section: 0 }, 'invalid'),
      call('counter', { section: 'oops' }, 'wrong_type'),
      call('counter', { section: 7 }, 'valid'),
    ),
    answer('Eight'),
  )
  pane.setTransport(model)
  await repo.newChat()
  const agent = new AgentRun(pane.runtime, {
    connected: false,
    port: {},
    registry,
    cancellation: () => new AbortController(),
  })
  await agent.start('Count')
  assert.equal(agent.view.phase, 'completed')
  assert.deepEqual(model.calls[0].tools, registry.definitions(false))
  assert.deepEqual(model.calls[0].tools[0].inputSchema.required, ['section'])
  assert.deepEqual(results(model.calls[1]), [
    { code: 'agent_invalid_call' },
    { code: 'agent_invalid_call' },
    { next: 8 },
  ])
  assert.throws(() => registry.register(registry.get('counter')), /invalid_tool_name/)
})

test('Repeated provider call IDs in separate tasks are remapped in the stored conversation', async t => {
  const { pane } = await workspace(t)
  const task = batch(call('calculate', { expression: '1+1' }))
  const model = transport(task, answer('Two'), task, answer('Two again'))
  pane.setTransport(model)
  await pane.send('Count', 'agent')
  await pane.send('Count again', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  const parts = pane.runtime.archive().conversation.turns.flatMap(t => t.parts)
  const ids = parts.filter(p => p.type === 'tool_call').map(p => p.callId)
  assert.equal(new Set(ids).size, 2)
  assert.deepEqual(
    ids,
    parts.filter(p => p.type === 'tool_result').map(p => p.callId),
  )
})
