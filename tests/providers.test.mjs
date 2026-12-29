import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { editModelProfile, modelEndpoint } from '../apps/taskpane/src/model-profile.ts'
import { generationPath } from '../packages/core/src/provider-io.ts'
import { DirectProvider } from '../packages/providers/src/browser/index.ts'
import { guardProviderResponse } from '../packages/providers/src/response-guard.ts'
import { at } from './fixtures.mjs'

const originalFetch = globalThis.fetch
before(() => {
  globalThis.fetch = async () => {
    throw new Error('External network access is not allowed in tests.')
  }
})
after(() => {
  globalThis.fetch = originalFetch
})
const token = 'inert-test-token'
const generation = {
  capabilities: {
    schemaVersion: 1,
    kind: 'provider_capabilities',
    text: true,
    tools: true,
    structuredOutput: false,
    vision: false,
    usage: true,
    directBrowser: true,
    contextTokens: 32768,
    outputTokens: 1024,
    parameters: ['max_output_tokens'],
  },
}
function turn(sequence, role, text) {
  return {
    schemaVersion: 1,
    kind: 'turn',
    id: 'turn_' + sequence,
    conversationId: 'chat_test',
    sequence,
    role,
    createdAt: at,
    parts: [{ type: 'text', text }],
  }
}
function invocation(turns = [turn(0, 'user', 'Hi')]) {
  return {
    schemaVersion: 1,
    kind: 'provider_invocation',
    endpointId: 'test',
    runId: 'run_test',
    conversation: {
      schemaVersion: 1,
      kind: 'conversation',
      id: 'chat_test',
      title: 'Test',
      createdAt: at,
      updatedAt: at,
      instructions: 'Answer briefly',
      archived: false,
      turns,
    },
    parameters: {},
    tools: [],
  }
}
function setup(t, kind, fetcher, options = {}) {
  const profile = editModelProfile(undefined, kind.startsWith('azure') ? 'azure' : kind)
  profile.id = 'test'
  profile.model = 'test-model'
  if (kind === 'compatible_chat') profile.endpoint = 'http://localhost:11434/v1'
  if (kind.startsWith('azure')) {
    profile.endpoint = 'https://example.openai.azure.com'
    profile.azureDeployment = 'test-deployment'
    profile.azureApiVersion = '2024-10-01'
    profile.connection.protocol = kind
  }
  const endpoint = modelEndpoint(profile)
  const requests = []
  const provider = new DirectProvider({
    profile: endpoint,
    generation,
    credential: endpoint.auth === 'none' ? '' : token,
    fetcher: async (url, init) => {
      requests.push({ url, init })
      return fetcher(url, init)
    },
    ...options,
  })
  t.after(() => provider.clear())
  return { provider, requests, endpoint }
}
const sse = (events, named = false) =>
  new Response(
    events
      .map(data => (named ? 'event: ' + data.type + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n')
      .join('') + (named ? '' : 'data: [DONE]\n\n'),
    { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
  )
const text = 'Hello 🌏'
function chatResponse() {
  return sse([
    { choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } },
  ])
}
function responsesResponse() {
  const item = {
    type: 'message',
    role: 'assistant',
    id: 'msg_1',
    content: [{ type: 'output_text', text, annotations: [] }],
    status: 'completed',
  }
  return sse(
    [
      { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [], status: 'in_progress' } },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text, item_id: 'msg_1' },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { output: [item], usage: { input_tokens: 5, output_tokens: 2 } } },
    ],
    true,
  )
}
function anthropicResponse() {
  return sse(
    [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          model: 'test-model',
          type: 'message',
          role: 'assistant',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 5, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: 'message_stop' },
    ],
    true,
  )
}
function geminiResponse() {
  return new Response(
    'data: ' +
      JSON.stringify({
        candidates: [{ index: 0, content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
      }) +
      '\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}
function ollamaResponse() {
  return new Response(
    JSON.stringify({
      model: 'test-model',
      message: { role: 'assistant', content: text },
      done: true,
      done_reason: 'stop',
      prompt_eval_count: 5,
      eval_count: 2,
    }) + '\n',
    { headers: { 'Content-Type': 'application/x-ndjson' } },
  )
}

for (const [kind, response] of Object.entries({
  compatible_chat: chatResponse,
  openai_responses: responsesResponse,
  anthropic: anthropicResponse,
  gemini: geminiResponse,
  groq: chatResponse,
  ollama: ollamaResponse,
  azure_v1_chat: chatResponse,
  azure_v1_responses: responsesResponse,
  azure_dated_chat: chatResponse,
  deepseek: chatResponse,
  openrouter: chatResponse,
})) {
  test('Direct SDK transport validates requests, text, usage and terminal events for ' + kind, async t => {
    const { provider, requests, endpoint } = setup(t, kind, response)
    const events = await Array.fromAsync(provider.stream(invocation(), undefined, 'none'))
    assert.equal(events.at(-1).type, 'completed', JSON.stringify(events))
    assert.equal(
      events
        .filter(e => e.type === 'text_delta')
        .map(e => e.text)
        .join(''),
      text,
    )
    assert.equal(events.find(e => e.type === 'usage').inputTokens, 5)
    assert.equal(events.find(e => e.type === 'usage').outputTokens, 2)
    assert.equal(
      events.some(e => e.type === 'provider_state'),
      false,
    )
    assert.equal(requests.length, 1)
    const { url, init } = requests[0]
    assert.equal(url, new URL(endpoint.baseUrl).origin + generationPath(endpoint))
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, 'POST')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.body.includes(token), false)
    assert.equal(JSON.stringify(events).includes(token), false)
    assert.match(init.body, /Hi/)
    if (kind.includes('responses')) assert.equal(JSON.parse(init.body).store, false)
    if (endpoint.auth === 'none') assert.equal(init.headers.has('Authorization'), false)
    else if (endpoint.auth === 'bearer') assert.equal(init.headers.get('Authorization'), 'Bearer ' + token)
    else
      assert.equal(
        init.headers.get(kind === 'anthropic' ? 'x-api-key' : kind === 'gemini' ? 'x-goog-api-key' : 'api-key'),
        token,
      )
  })
}
test('Upstream status and large JSON errors never include the response body or cause automatic retries', async t => {
  for (const [status, code, expected] of [
    [401, 'invalid_api_key', 'auth'],
    [403, 'permission_denied', 'forbidden'],
    [404, 'missing', 'unavailable_model'],
    [402, '', 'quota'],
    [429, 'rate_limit_exceeded', 'rate_limited'],
    [429, 'insufficient_quota', 'quota'],
    [422, 'context_length_exceeded', 'context_limit'],
    [400, 'unsupported_parameter', 'unsupported'],
    [503, 'unavailable', 'network'],
    [302, '', 'forbidden'],
  ]) {
    const { provider, requests } = setup(
      t,
      'compatible_chat',
      () =>
        new Response(JSON.stringify({ error: { message: 'upstream private text'.repeat(1000), code } }), { status }),
    )
    const events = await Array.fromAsync(provider.stream(invocation()))
    assert.equal(events.at(-1).errorCode, expected, String(status))
    assert.equal(events.length, 2)
    assert.equal(requests.length, 1)
    assert.doesNotMatch(JSON.stringify(events), /private text|inert-test-token/)
  }
})
test('Malformed and truncated streams cannot be mistaken for completed text', async t => {
  for (const response of [
    () => new Response('<html>Gateway error</html>', { headers: { 'Content-Type': 'text/html' } }),
    () => new Response(new Uint8Array([0xc3, 0x28]), { headers: { 'Content-Type': 'text/event-stream' } }),
    () => sse([{ choices: [{ index: 0, delta: { content: 'cut off' }, finish_reason: null }] }]),
  ]) {
    const { provider } = setup(t, 'compatible_chat', response)
    const result = await Array.fromAsync(provider.stream(invocation()))
    assert.equal(result.at(-1).type, 'failed')
    assert.equal(result.at(-1).errorCode, 'protocol')
    assert.ok(!result.some(e => e.type === 'provider_state'))
  }
  const { provider } = setup(
    t,
    'ollama',
    () =>
      new Response('{"done":true,"message":{"content":"partial"}}\ninvalid\n', {
        headers: { 'Content-Type': 'application/x-ndjson' },
      }),
  )
  const events = await Array.fromAsync(provider.stream(invocation()))
  assert.equal(events.at(-1).type, 'failed')
})
test('A valid response larger than one MiB streams to completion', async t => {
  const content = '汉字'.repeat(200000)
  const { provider } = setup(t, 'compatible_chat', () =>
    sse([
      { choices: [{ index: 0, delta: { content }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    ]),
  )
  const events = await Array.fromAsync(provider.stream(invocation()))
  assert.equal(events.at(-1).type, 'completed')
  assert.equal(
    events
      .filter(e => e.type === 'text_delta')
      .map(e => e.text)
      .join('').length,
    content.length,
  )
})
for (const kind of ['compatible_chat', 'openai_responses']) {
  test(kind + ' streams a batch of 75 tool calls and preserves opaque call IDs', async t => {
    const ids = Array.from({ length: 75 }, (_, index) => 'batch:' + index + '.' + 'x'.repeat(260))
    const name = 'read_document'
    const { provider } = setup(t, kind, () => {
      if (kind === 'compatible_chat') {
        const tool_calls = ids.map((id, index) => ({
          index,
          type: 'function',
          id,
          function: { name, arguments: '{}' },
        }))
        return sse([{ choices: [{ index: 0, delta: { tool_calls }, finish_reason: 'tool_calls' }] }])
      }
      const output = ids.map((call_id, i) => ({
        id: 'fc_' + i,
        type: 'function_call',
        call_id,
        name,
        arguments: '{}',
        status: 'completed',
      }))
      return sse(
        [
          ...output.flatMap((item, output_index) => [
            {
              type: 'response.output_item.added',
              output_index,
              item: { ...item, arguments: '', status: 'in_progress' },
            },
            { type: 'response.function_call_arguments.delta', output_index, delta: '{}' },
            { type: 'response.output_item.done', output_index, item },
          ]),
          { type: 'response.completed', response: { output } },
        ],
        true,
      )
    })
    const request = invocation()
    request.tools = [
      { name, description: 'Read Word', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    ]
    const events = await Array.fromAsync(provider.stream(request, undefined, 'tools'))
    assert.equal(events.at(-1).finishReason, 'tool_calls')
    assert.deepEqual(
      events.filter(e => e.type === 'tool_call_delta' && e.name === name).map(e => e.callId),
      ids,
    )
  })
}

test('Response validation preserves multi-byte Unicode split between network packets', async () => {
  const bytes = new TextEncoder().encode('A𠮷你🙂B')
  let cursor = 0
  const result = await guardProviderResponse(
    new Response(
      new ReadableStream({
        pull(controller) {
          if (cursor < bytes.length) controller.enqueue(bytes.slice(cursor, ++cursor))
          else controller.close()
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    ),
    false,
  )
  assert.equal(await result.text(), 'A𠮷你🙂B')
})
test(
  'Idle transport deadline does not cut off a long healthy stream or hang on a nonresponsive SDK',
  { timeout: 5000 },
  async t => {
    const stalled = setup(t, 'compatible_chat', () => new Promise(() => {}), { timeoutMs: 150 })
    const failed = await Array.fromAsync(stalled.provider.stream(invocation()))
    assert.equal(failed.at(-1).errorCode, 'timeout')
    assert.equal(stalled.requests[0].init.signal.aborted, true)
    const { provider } = setup(
      t,
      'compatible_chat',
      async () => {
        const bytes = new Uint8Array(await chatResponse().arrayBuffer())
        let index = 0
        return new Response(
          new ReadableStream({
            async pull(controller) {
              if (index >= bytes.length) return controller.close()
              await new Promise(resolve => setTimeout(resolve, 60))
              controller.enqueue(bytes.slice(index, index + 48))
              index += 48
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      },
      { timeoutMs: 240 },
    )
    const events = await Array.fromAsync(provider.stream(invocation()))
    assert.equal(events.at(-1).type, 'completed')
  },
)
test('An aborted request settles once, releases transport state, and never retries', { timeout: 3000 }, async t => {
  const ready = Promise.withResolvers(),
    aborted = new AbortController()
  const { provider, requests } = setup(t, 'compatible_chat', async () => {
    ready.resolve()
    return new Promise(() => {})
  })
  const pending = Array.fromAsync(provider.stream(invocation(), aborted.signal))
  await ready.promise
  aborted.abort()
  const events = await pending
  assert.deepEqual(
    events.map(e => e.type),
    ['started', 'cancelled'],
  )
  assert.equal(requests.length, 1)
  assert.equal(requests[0].init.signal.aborted, true)
  assert.deepEqual(
    (await Array.fromAsync(provider.stream(invocation(), aborted.signal))).map(e => e.type),
    ['started', 'cancelled'],
  )
  assert.equal(requests.length, 1)
})
test('Native continuation reuses an exact transcript prefix until released or replaced', async t => {
  let clock = Date.parse(at)
  const { provider, requests } = setup(t, 'compatible_chat', chatResponse, { clock: () => clock })
  const state = events => events.find(e => e.type === 'provider_state')?.stateId
  const first = state(await Array.fromAsync(provider.stream(invocation())))
  assert.equal(provider.canContinue(first), true)
  const next = {
    ...invocation([turn(0, 'user', 'Hi'), turn(1, 'assistant', text), turn(2, 'user', 'More')]),
    stateId: first,
  }
  const changed = structuredClone(next)
  changed.conversation.turns[0].parts[0].text = 'different'
  assert.equal((await Array.fromAsync(provider.stream(changed))).at(-1).errorCode, 'invalid_request')
  assert.equal(requests.length, 1)
  const second = state(await Array.fromAsync(provider.stream(next)))
  assert.ok(second)
  assert.equal(provider.canContinue(first), false)
  assert.equal(provider.canContinue(second), true)
  clock += 900001
  assert.equal(provider.canContinue(second), true)
  const third = state(await Array.fromAsync(provider.stream(invocation())))
  provider.release(third)
  assert.equal(provider.canContinue(third), false)
  assert.equal(state(await Array.fromAsync(provider.stream(invocation(), undefined, 'tools'))), undefined)
  provider.clear()
  const cleared = await Array.fromAsync(provider.stream(invocation()))
  assert.equal(cleared.at(-1).errorCode, 'forbidden')
})
test('Large ASCII and multibyte prompts are sent without estimated context cutoffs', async t => {
  const { provider, requests } = setup(t, 'compatible_chat', chatResponse, {
    generation: { capabilities: { ...generation.capabilities, contextTokens: 8192 } },
  })
  const run = text => Array.fromAsync(provider.stream(invocation([turn(0, 'user', text)])))
  assert.equal((await run('x'.repeat(12_000))).at(-1).type, 'completed')
  assert.equal((await run('字'.repeat(800000))).at(-1).type, 'completed')
  assert.equal(requests.length, 2)
})

test('Unknown destinations and unavailable parameters fail before dispatch', async t => {
  const { provider, requests } = setup(t, 'compatible_chat', chatResponse)
  const calls = [
    { ...invocation(), endpointId: 'other' },
    { ...invocation(), parameters: { temperature: 1 } },
  ]
  for (const request of calls) assert.equal((await Array.fromAsync(provider.stream(request))).at(-1).type, 'failed')
  assert.equal(requests.length, 0)
})
test('Ollama discovery accepts explicit loopback origins and drops malformed model names', async () => {
  const { listOllamaModels } = await import('../packages/providers/src/browser/ollama-models.ts')
  let calls = 0
  const get = async (url, init) => {
    calls++
    assert.equal(url, 'http://[::1]:11434/api/tags')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, 'GET')
    assert.deepEqual(init.headers, { Accept: 'application/json' })
    return Response.json({
      models: [
        { name: 'local:8b' },
        { name: 'A' },
        { model: 'local:8b' },
        { name: '<tag>' },
        { name: 'x'.repeat(150) },
      ],
    })
  }
  const { signal } = new AbortController()
  for (const origin of [
    'http://localhost.invalid',
    'https://example.com',
    'http://localhost@elsewhere',
    'http://localhost:65536',
    'http://localhost/api/../x',
    'http://127.0.0.1?url=any',
  ]) {
    await assert.rejects(listOllamaModels(origin, signal, get), /forbidden/)
  }
  assert.equal(calls, 0)
  assert.deepEqual(await listOllamaModels('http://[::1]:11434/api/', signal, get), ['A', 'local:8b'])
  assert.equal(calls, 1)
  assert.deepEqual(
    await listOllamaModels('http://localhost:11434', signal, async () =>
      Response.json({ models: [{ name: 'large' }], extra: 'a'.repeat(530000) }),
    ),
    ['large'],
  )
  await assert.rejects(
    listOllamaModels('http://localhost:11434', signal, async () => Response.json({ models: 'bad' })),
    /protocol/,
  )
})
