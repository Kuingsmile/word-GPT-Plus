import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  agentCeilings,
  AgentFailure,
  AgentProposalRefSchema,
  agentTools,
  allowedAgentTools,
  BoundedAgent,
  ToolRegistry,
  toolResult,
} from '../packages/core/src/agent.ts'
import { AgentBudget } from '../packages/core/src/agent-budget.ts'
import { ToolDefinitionSchema } from '../packages/core/src/provider-io.ts'
import { answer, transport, workspace } from './fixtures.mjs'

const actions = ['read_document', 'navigate_source', 'propose_edits', 'execute_approved']
const reference = { proposalId: 'plan_1', version: 2, fingerprint: 'sha256:' + 'a'.repeat(64) }
const result = { evidence: 'Live document text', blocks: 3 }
const state = id => ({ type: 'provider_state', stateId: id })
const call = (name = 'read_document', args = {}, id = name) => ({
  type: 'tool_call_delta',
  callId: 'native_' + id,
  name,
  argumentsDelta: JSON.stringify(args),
})
const request = (...calls) => [
  ...calls,
  state('state_' + calls[0].callId),
  { type: 'completed', finishReason: 'tool_calls' },
]
const complete = (text, id) => [{ type: 'text_delta', text }, state(id), { type: 'completed', finishReason: 'stop' }]
const privateFields = /Live document text|outputJson|private suggestion|native_propose_edits/

async function session(t, streams, overrides = {}) {
  const { pane, repo } = await workspace(t)
  const model = transport(...streams)
  const released = []
  model.release = id => released.push(id)
  pane.setTransport(model)
  await repo.newChat()
  const runtime = pane.runtime
  const policy = {
    tools: actions,
    documentRead: true,
    writeProposal: true,
    reviewedExecution: true,
  }
  const calls = []
  let expire,
    cleared = 0
  const agent = new BoundedAgent(runtime, {
    ceiling: model.contextCeiling,
    maxSteps: 12,
    permissions: () => policy,
    current: () => true,
    cancellation: () => new AbortController(),
    deadline: (ms, fn) => {
      assert.equal(ms, agentCeilings.timeMs)
      expire = fn
      return () => {
        cleared++
      }
    },
    port: {
      async read(args, signal, budget) {
        assert.equal(signal.aborted, false)
        assert.ok(budget > 0 && budget <= agentCeilings.toolBytes)
        calls.push({ name: 'read_document', args })
        return result
      },
      async plan() {
        return {}
      },
      async fromModel(outputJson) {
        calls.push({ name: 'propose_edits', args: { outputJson } })
        return {}
      },
      async preview() {
        return result
      },
      async execute(args) {
        calls.push({ name: 'execute_approved', args })
        return { kind: 'review', reference }
      },
    },
    ...overrides,
  })
  t.after(() => agent.stop())
  return { agent, runtime, model, calls, released, policy, expire: () => expire(), cleared: () => cleared }
}

test('Agent permissions filter unsupported tools and gate document reads, proposals and reviewed execution separately', () => {
  const permissions = { documentRead: true, tools: [...actions, 'arbitrary', 'read_document'] }
  const allowed = p => allowedAgentTools({ ...permissions, ...p }).map(tool => tool.name)
  assert.deepEqual(allowed({}), actions.slice(0, 2))
  assert.deepEqual(allowed({ reviewedExecution: true }), actions.slice(0, 2))
  assert.deepEqual(allowed({ writeProposal: true }), actions.slice(0, 3))
  assert.deepEqual(allowed({ writeProposal: true, reviewedExecution: true }), actions)
  assert.deepEqual(allowed({ documentRead: false, tools: [...actions, 'calculate', 'get_datetime'] }), [
    'get_datetime',
    'calculate',
  ])
  assert.deepEqual(allowed({ documentRead: false }), [])
  assert.deepEqual(allowed({ tools: [null] }), [])
})

test('A tool cycle retains private arguments only until the final answer and later requests preserve the exact readable prefix', async t => {
  const { agent, runtime, model, calls, released, cleared } = await session(t, [
    request(call('propose_edits', { outputJson: 'private suggestion' })),
    answer('Prepared a preview.'),
    complete('Hello.', 'state_chat'),
    answer('Final answer.'),
  ])
  await agent.start('Prepare a preview.')
  assert.equal(agent.view.phase, 'completed')
  assert.equal(agent.view.steps, 3)
  assert.equal(cleared(), 1)
  assert.equal(calls.length, 1)
  assert.match(JSON.stringify(model.calls[1]), /private suggestion/)
  assert.match(JSON.stringify(model.calls[1]), /Live document text/)
  assert.doesNotMatch(JSON.stringify(runtime.archive()), /Live document text|private suggestion/)
  const stored = runtime.archive().conversation.turns
  assert.deepEqual(JSON.parse(stored[2].parts[0].resultJson), { evidenceCharacters: 18, blocks: 3 })
  assert.ok(JSON.parse(stored[1].parts[0].argumentsJson).outputJsonCharacters > 0)
  assert.deepEqual(released, ['state_native_propose_edits'])
  await runtime.send('One')
  await runtime.send('Two')
  assert.equal(model.calls[2].stateId, undefined)
  assert.equal(model.calls[3].stateId, 'state_chat')
  assert.doesNotMatch(JSON.stringify(model.calls.slice(2)), privateFields)
  const first = model.calls[2].conversation.turns
  assert.deepEqual(model.calls[3].conversation.turns.slice(0, first.length), first)
})

test('Review waits for an exact matching version and continues directly after rejection', async t => {
  const { agent, runtime, model, cleared } = await session(t, [
    request(call('execute_approved', reference)),
    answer('Understood.'),
  ])
  await agent.start('Review')
  assert.equal(agent.view.phase, 'waiting_review')
  assert.equal(runtime.view.phase, 'waiting_review')
  await assert.rejects(agent.resolveReview({ ...reference, version: 1 }, {}), { code: 'agent_stale' })
  const revised = { ...reference, version: reference.version + 1, fingerprint: 'sha256:' + 'f'.repeat(64) }
  assert.throws(() => agent.reviseReview(reference, { ...revised, proposalId: 'unrelated' }), { code: 'agent_stale' })
  assert.throws(() => agent.reviseReview(reference, { ...revised, version: revised.version + 1 }), {
    code: 'agent_stale',
  })
  agent.reviseReview(reference, revised)
  assert.deepEqual(agent.view.pending, revised)
  await assert.rejects(agent.resolveReview(reference, {}), { code: 'agent_stale' })
  assert.equal(model.calls.length, 1)
  assert.equal(cleared(), 0)
  await agent.resolveReview(revised, { status: 'rejected' }, 'denied')
  await assert.rejects(agent.resolveReview(revised, {}), { code: 'agent_stale' })
  assert.equal(model.calls.length, 2)
  assert.equal(agent.view.phase, 'completed')
  assert.equal(cleared(), 1)
  assert.match(JSON.stringify(runtime.archive()), /rejected/)
  assert.match(JSON.stringify(runtime.archive()), /plan_1/)
  assert.doesNotMatch(JSON.stringify(runtime.archive()), /sha256:/)
  assert.match(JSON.stringify(model.calls[1]), /rejected/)
  assert.deepEqual(
    model.calls[1].tools.map(tool => tool.name),
    actions.slice(0, 2),
  )
})

test('A waiting write loses permission immediately when its grant is revoked', async t => {
  const { agent, model, policy } = await session(t, [request(call('execute_approved', reference)), answer('Done.')])
  assert.equal(agent.writeAllowed, false)
  await agent.start('Wait for approval')
  assert.equal(agent.view.phase, 'waiting_review')
  assert.equal(agent.writeAllowed, true)
  policy.reviewedExecution = false
  assert.equal(agent.writeAllowed, false)
  await agent.resolveReview(reference, { status: 'rejected' }, 'denied')
  assert.equal(agent.view.code, 'permission_denied')
  assert.equal(model.calls.length, 1)
  assert.equal(agent.writeAllowed, false)
})

test('An execution request mixed with another call fails before either tool is invoked', async t => {
  const { agent, calls, released } = await session(t, [request(call(), call('execute_approved', reference))])
  await agent.start('Prepare')
  assert.equal(agent.view.code, 'agent_invalid_call')
  assert.equal(calls.length, 0)
  assert.deepEqual(released, ['state_native_read_document'])
})

test('Revocation during a tool, repeated failures, and step exhaustion stop the model loop', async t => {
  const waiting = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { agent, model, policy } = await session(t, [request(call()), answer('No')], {
    port: {
      read: async () => {
        waiting.resolve()
        await release.promise
        return result
      },
    },
  })
  const done = agent.start('Read')
  await waiting.promise
  policy.documentRead = false
  release.resolve()
  await done
  assert.equal(agent.view.code, 'permission_denied')
  assert.equal(model.calls.length, 1)
  const failure = await session(t, [request(call()), request(call('read_document', {}, '2')), answer('No')], {
    port: {
      read: async () => {
        throw new Error('Sensitive error')
      },
    },
  })
  await failure.agent.start('Read')
  assert.equal(failure.agent.view.code, 'agent_loop')
  assert.equal(failure.model.calls.length, 2)
  assert.equal(failure.runtime.archive().conversation.turns.at(-1).parts[0].outcome, 'failed')
  assert.doesNotMatch(JSON.stringify(failure.model.calls), /Sensitive error/)
  const bounded = await session(t, [request(call())], { maxSteps: 1 })
  await bounded.agent.start('Read')
  assert.equal(bounded.agent.view.code, 'agent_steps')
  assert.equal(bounded.calls.length, 0)
})

test('A deadline that expires during the initial host check cannot create a late user or assistant turn', async t => {
  const check = Promise.withResolvers()
  const { agent, model, runtime, expire } = await session(t, [answer()], { assertFresh: () => check.promise })
  const pending = agent.start('Read')
  expire()
  check.resolve()
  await pending
  assert.equal(agent.view.code, 'agent_timeout')
  assert.equal(model.calls.length, 0)
  assert.equal(runtime.view.conversation.turns.length, 0)
})

test('Revoking a read during a later tool in the batch keeps the earlier result off the wire', async t => {
  const waiting = Promise.withResolvers()
  const release = Promise.withResolvers()
  const permissions = { tools: ['read_document', 'read_comments'], documentRead: true, capabilities: ['comments'] }
  const { agent, model, released } = await session(t, [request(call(), call('read_comments')), answer('No')], {
    permissions: () => permissions,
    port: {
      async read() {
        return result
      },
      async comments() {
        waiting.resolve()
        await release.promise
        return { comments: [] }
      },
    },
  })
  const done = agent.start('Inspect both')
  await waiting.promise
  permissions.tools = ['read_comments']
  release.resolve()
  await done
  assert.equal(agent.view.code, 'permission_denied')
  assert.equal(model.calls.length, 1)
  assert.doesNotMatch(JSON.stringify(model.calls), /Live document text/)
  assert.equal(released.length, 1)
})

test('A utility-only run cannot acquire document or write tools from a later settings change', async t => {
  const permissions = { tools: ['calculate'], documentRead: false }
  const { agent, model } = await session(
    t,
    [
      async function* () {
        Object.assign(permissions, {
          tools: ['calculate', ...actions],
          documentRead: true,
          writeProposal: true,
          reviewedExecution: true,
        })
        yield* request(call('calculate', { expression: '1+1' }))
      },
      answer('Two'),
    ],
    { permissions: () => permissions },
  )
  await agent.start('Calculate')
  assert.equal(agent.view.phase, 'completed')
  assert.deepEqual(
    model.calls.map(input => input.tools.map(tool => tool.name)),
    [['calculate'], ['calculate']],
  )
})

test('A host change during the final model response prevents publication and reuse of stale evidence', async t => {
  let stale = false
  const { agent, runtime, model } = await session(
    t,
    [
      request(call()),
      async function* () {
        yield { type: 'text_delta', text: 'Stale answer' }
        stale = true
        yield { type: 'completed', finishReason: 'stop' }
      },
    ],
    {
      assertFresh: async () => {
        if (stale) throw new AgentFailure('agent_stale')
      },
    },
  )
  await agent.start('Read')
  assert.equal(model.calls.length, 2)
  assert.equal(agent.view.code, 'agent_stale')
  assert.equal(runtime.view.phase, 'failed')
  assert.doesNotMatch(JSON.stringify(runtime.archive()), /Stale answer|Live document text/)
  assert.equal(runtime.view.retryAvailable, false)
})

test('A small local model can use a short read with the remaining budget while an oversized result stays local', async t => {
  for (const overflow of [false, true]) {
    let budget = 0
    const { agent, model } = await session(t, [request(call()), answer('Done')], {
      ceiling: { contextTokens: 8192, outputTokens: 1024 },
      permissions: () => ({ tools: ['read_document'], documentRead: true }),
      port: {
        read: async (_args, _signal, remaining) => {
          budget = remaining
          return overflow ? { evidence: 'a'.repeat(budget + 1) } : result
        },
      },
    })
    await agent.start('Read one sentence')
    assert.ok(budget > 0 && budget < agentCeilings.toolBytes)
    assert.equal(agent.view.phase, overflow ? 'failed' : 'completed')
    assert.equal(agent.view.code, overflow ? 'agent_context' : '')
    assert.equal(model.calls.length, overflow ? 1 : 2)
  }
})
test('Agent actions with an ungranted prerequisite are never offered to the provider', async t => {
  const policy = { documentRead: true, writeProposal: true, reviewedExecution: true }
  assert.deepEqual(
    allowedAgentTools({ ...policy, tools: ['read_document', 'execute_approved'] }).map(t => t.name),
    ['read_document'],
  )
  const { agent, model } = await session(t, [answer()], {
    permissions: () => ({ ...policy, tools: ['navigate_source', 'propose_edits'] }),
  })
  await agent.start('Act')
  assert.equal(agent.view.code, 'permission_denied')
  assert.equal(model.calls.length, 0)
})

test('A registered extension drives model schemas, argument parsing, and dispatch without a switch', async t => {
  const registry = new ToolRegistry().register({
    name: 'counter',
    risk: 'utility',
    description: 'Read the version',
    inputSchema: AgentProposalRefSchema.pick({ version: true }),
    execute: ({ version }) => toolResult({ next: version + 1 }),
  })
  const permissions = () => ({ tools: ['counter'], documentRead: false })
  const { agent, model, runtime } = await session(t, [request(call('counter', { version: 7 })), answer('Eight')], {
    registry,
    permissions,
  })
  await agent.start('Count')
  assert.equal(agent.view.phase, 'completed')
  assert.deepEqual(model.calls[0].tools, registry.definitions(permissions()))
  assert.deepEqual(model.calls[0].tools[0].inputSchema.required, ['version'])
  assert.equal(model.calls[0].tools[0].inputSchema.properties.version.type, 'integer')
  assert.deepEqual(JSON.parse(model.calls[1].conversation.turns.at(-1).parts[0].resultJson), { next: 8 })
  assert.match(JSON.stringify(runtime.archive()), /version/)
  assert.throws(() => registry.register(registry.get('counter')), /invalid_tool_name/)
  const invalid = await session(t, [request(call('counter', { version: 0 }))], { registry, permissions })
  await invalid.agent.start('Invalid')
  assert.equal(invalid.agent.view.code, 'agent_invalid_call')
  assert.equal(invalid.model.calls.length, 1)
})
test('All built-ins have portable schemas and capability-aware prerequisites', () => {
  const permissions = {
    tools: agentTools.tools.map(t => t.name),
    documentRead: true,
    writeProposal: true,
    reviewedExecution: true,
    capabilities: ['comments', 'cell', 'properties', 'organization', 'insertion'],
  }
  const tools = allowedAgentTools(permissions)
  assert.equal(tools.length, agentTools.tools.length)
  for (const tool of tools) ToolDefinitionSchema.parse(tool)
  const restricted = allowedAgentTools({
    ...permissions,
    capabilities: [],
    tools: permissions.tools.filter(name => name !== 'read_document'),
  })
  assert.deepEqual(
    restricted.map(tool => tool.name),
    ['get_datetime', 'calculate'],
  )
  const byName = new Map(tools.map(t => [t.name, t.inputSchema]))
  assert.ok(byName.get('read_document').properties.scope.enum.includes('document'))
  assert.equal(byName.get('read_document').properties.page.type, 'integer')
  assert.deepEqual(byName.get('navigate_source').properties.position.enum, ['select', 'start', 'end'])
  assert.equal(byName.get('organize').properties.pageBreak.type, 'boolean')
  for (const args of [{ page: 0 }, { page: 1.5 }, { headingLevel: 10 }])
    assert.throws(() => agentTools.parse(agentTools.get('read_document'), JSON.stringify(args)), {
      code: 'agent_invalid_call',
    })
  assert.deepEqual(byName.get('insert_content').properties.format.enum, ['plain', 'markdown'])
  assert.deepEqual(byName.get('replace_cell').required, ['targetId', 'original', 'text'])
  assert.equal(byName.get('organize').properties.targetIds.items.type, 'string')
  assert.throws(() => agentTools.parse(agentTools.get('read_document'), '{"chunk":0}'), { code: 'agent_invalid_call' })
})
test('Utility-only Agent works without Word and saves readable arithmetic, time and result summaries', async t => {
  const { pane } = await workspace(t)
  const model = {
    ...transport(
      request(call('calculate', { expression: '2*(3+4) - .5' }), call('get_datetime', { timeZone: 'UTC' })),
      answer('Done'),
    ),
    toolsSupported: true,
  }
  pane.setTransport(model)
  await pane.send('Calculate and tell me the time', 'agent')
  assert.equal(pane.agent.view.phase, 'completed')
  assert.deepEqual(
    model.calls[0].tools.map(t => t.name),
    ['get_datetime', 'calculate'],
  )
  const archived = pane.runtime.archive().conversation.turns
  assert.equal(JSON.parse(archived[1].parts[0].argumentsJson).expression, '2*(3+4) - .5')
  assert.equal(JSON.parse(archived[2].parts[0].resultJson).value, 13.5)
  assert.equal(JSON.parse(archived[2].parts[1].resultJson).timeZone, 'UTC')
  assert.throws(() => agentTools.get('calculate').execute({ expression: '1/0' }), /invalid_expression/)
  assert.throws(() => agentTools.get('calculate').execute({ expression: 'fetch("url")' }), /invalid_expression/)
})
test('A direct write receipt continues the running agent and can be followed by a fresh read', async t => {
  const phases = []
  const receipt = { receiptId: 'receipt_1', outcome: 'applied', requiresFreshRead: true }
  const { agent, model, runtime } = await session(
    t,
    [
      request(call('execute_approved', reference)),
      request(call('read_document', { heading: 'Results', keyword: 'test', chunk: 2 })),
      answer('Complete'),
    ],
    {
      changed: () => phases.push(agent.view.phase),
      port: {
        async execute(ref) {
          assert.deepEqual(ref, reference)
          return toolResult(receipt)
        },
        async read(args) {
          assert.deepEqual(args, { heading: 'Results', keyword: 'test', chunk: 2 })
          return result
        },
      },
    },
  )
  await agent.start('Apply')
  assert.equal(agent.view.phase, 'completed')
  assert.ok(!phases.includes('waiting_review'))
  assert.equal(model.calls.length, 3)
  assert.deepEqual(JSON.parse(model.calls[1].conversation.turns.at(-1).parts[0].resultJson), receipt)
  assert.match(JSON.stringify(runtime.archive()), /receipt_1/)
})

test('An uncertain write leaves the receipt readable and removes write tools for the remainder of that run', async t => {
  const { agent, model, runtime } = await session(
    t,
    [request(call('execute_approved', reference)), answer('Check the receipt.')],
    {
      port: {
        async execute() {
          return toolResult({ outcome: 'unknown', receiptId: 'receipt_1', code: 'postcondition_failed' }, 'failed')
        },
      },
    },
  )
  await agent.start('Apply once')
  assert.equal(agent.view.phase, 'completed')
  assert.equal(agent.view.activity.at(-1).status, 'failed')
  assert.equal(runtime.archive().conversation.turns[2].parts[0].outcome, 'failed')
  assert.deepEqual(
    model.calls[1].tools.map(t => t.name),
    actions.slice(0, 2),
  )
  assert.match(JSON.stringify(model.calls[1]), /postcondition_failed/)
})
test('Repeated provider call IDs in separate Agent tasks never collide in the stored conversation', async t => {
  const { pane, repo } = await workspace(t)
  const repeated = request(call('calculate', { expression: '2+3' }, 'same'))
  const model = { ...transport(repeated, answer('First'), repeated, answer('Second')), toolsSupported: true }
  pane.setTransport(model)
  for (const prompt of ['One', 'Two']) await pane.send(prompt, 'agent')
  const saved = repo.data.conversations[0].conversation
  const parts = saved.turns.flatMap(turn => turn.parts)
  const ids = parts.filter(p => p.type === 'tool_call').map(c => c.callId)
  assert.equal(new Set(ids).size, 2)
  assert.deepEqual(
    parts.filter(p => p.type === 'tool_result').map(r => r.callId),
    ids,
  )
  assert.doesNotMatch(JSON.stringify(saved), /native_same/)
  assert.equal(model.calls[3].conversation.turns.at(-1).parts[0].callId, 'native_same')
  await pane.newChat()
  await pane.reopen(saved.id)
  assert.equal(pane.chatView.conversation.turns.length, 8)
})
test('A long task can continue through more than sixteen steps with a bounded step count', async t => {
  const reads = Array.from({ length: 10 }, (_, index) =>
    request(call('read_document', { chunkSize: 1, chunk: index + 1 }, 'read_' + index)),
  )
  const { agent, calls } = await session(t, [...reads, answer('Done')], { maxSteps: 100 })
  await agent.start('Review ten paragraphs')
  assert.equal(agent.view.phase, 'completed')
  assert.equal(agent.view.steps, 21)
  assert.equal(agent.view.maxSteps, agentCeilings.steps)
  assert.equal(calls.length, 10)
})

test('Context, aggregate traffic, output, and tool limits stay finite even on large models', () => {
  const make = () => new AgentBudget(agentCeilings.steps, { contextTokens: 2_000_000, outputTokens: 8192 })
  const admit = (budget, size) => budget.admit({ conversation: { text: 'x'.repeat(size) }, tools: [] })
  assert.throws(() => admit(make(), agentCeilings.contextBytes), { code: 'agent_context' })
  const total = make()
  const count = Math.ceil(agentCeilings.totalContextBytes / (agentCeilings.contextBytes - 64))
  for (let i = 1; i < count; i++) admit(total, agentCeilings.contextBytes - 64)
  assert.throws(() => admit(total, agentCeilings.contextBytes - 64), { code: 'agent_context' })
  const output = make()
  assert.throws(() => output.output({ type: 'text_delta', text: 'x'.repeat(agentCeilings.outputBytes + 1) }), {
    code: 'agent_output',
  })
  const toolBudget = make()
  admit(toolBudget, 100)
  assert.equal(toolBudget.tool().byteBudget, agentCeilings.toolBytes)
  assert.throws(() => toolBudget.result('x'.repeat(agentCeilings.toolBytes + 1)), { code: 'agent_context' })
})
