import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { editModelProfile, modelEndpoint } from '../apps/taskpane/src/model-profile.ts'
import { EndpointProfileSchema } from '../packages/core/src/endpoints.ts'
import { generationPath } from '../packages/core/src/provider-io.ts'
import { DirectProvider, listModels } from '../packages/providers/src/browser/index.ts'
import { guardProviderResponse } from '../packages/providers/src/response-guard.ts'
import { at, word, workspace } from './fixtures.mjs'
import {
  anthropicResponse,
  chatResponse,
  claudeStream,
  geminiResponse,
  geminiStream,
  ollamaResponse,
  ollamaStream,
  responsesResponse,
  sdkReplies,
  sse,
  text,
} from './provider-streams.mjs'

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
function setup(t, kind, fetcher, { model = 'test-model', baseUrl, ...options } = {}) {
  const profile = editModelProfile(undefined, kind.startsWith('azure') ? 'azure' : kind)
  profile.id = 'test'
  profile.model = model
  if (kind === 'compatible_chat') profile.endpoint = 'http://localhost:11434/v1'
  if (kind.startsWith('azure')) {
    profile.endpoint = 'https://example.openai.azure.com'
    profile.azureDeployment = 'test-deployment'
    profile.azureApiVersion = '2024-10-01'
    profile.connection.protocol = kind
  }
  const endpoint = modelEndpoint(profile)
  if (baseUrl) endpoint.baseUrl = baseUrl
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

for (const [kind, response] of Object.entries(sdkReplies)) {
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
test('Official adapters accept HTTPS and loopback gateways without relaxing protocol or credential checks', () => {
  for (const kind of ['openai_responses', 'anthropic', 'gemini', 'groq']) {
    const endpoint = modelEndpoint(editModelProfile(undefined, kind))
    const valid = changes => EndpointProfileSchema.safeParse({ ...endpoint, ...changes }).success
    for (const baseUrl of [
      'https://proxy.example.com:8443/Team-A/provider/v1/',
      'http://localhost:9000/proxy',
      'http://127.0.0.1/v1',
      'http://[::1]:8080/team',
    ]) {
      assert.ok(valid({ baseUrl }), kind + ' ' + baseUrl)
      assert.ok(!valid({ baseUrl, auth: 'none' }))
      assert.ok(!valid({ baseUrl, auth: endpoint.auth === 'bearer' ? 'api_key' : 'bearer' }))
      assert.ok(!valid({ baseUrl, protocol: 'ollama' }))
    }
    for (const baseUrl of [
      'http://proxy.example.com',
      'http://localhost.example.com',
      'http://127.1',
      'https://user@proxy.example.com',
      'https://proxy.example.com/a/../b',
      'https://proxy.example.com//other.test',
      'https://proxy.example.com/a%2fb',
      'https://proxy.example.com/v1?token=secret',
      'https://proxy.example.com/v1#fragment',
      'https://proxy.example.com/v1/models',
    ])
      assert.ok(!valid({ baseUrl }), kind + ' ' + baseUrl)
  }
  const azure = editModelProfile(undefined, 'azure')
  assert.throws(() => modelEndpoint({ ...azure, endpoint: 'http://localhost', azureDeployment: 'demo' }), {
    code: 'invalid_contract',
  })
})

test('Gateway discovery and SDK inference retain the full path prefix and exactly one configured version', async t => {
  for (const [kind, baseUrl, apiPath, operation] of [
    ['openai_responses', 'https://proxy.example.com/openai/v1/', '/openai/v1', '/responses'],
    ['anthropic', 'https://proxy.example.com/anthropic', '/anthropic/v1', '/messages'],
    ['anthropic', 'http://[::1]:8000/tenant/anthropic/v1/', '/tenant/anthropic/v1', '/messages'],
    ['anthropic', 'https://proxy.example.com/v1', '/v1', '/messages'],
    [
      'gemini',
      'https://proxy.example.com/gemini/v1beta/',
      '/gemini/v1beta',
      '/models/test-model:streamGenerateContent?alt=sse',
    ],
    ['gemini', 'http://localhost:8888/google', '/google', '/models/test-model:streamGenerateContent?alt=sse'],
    ['groq', 'https://proxy.example.com/team/groq/openai/v1/', '/team/groq/openai/v1', '/chat/completions'],
    ['groq', 'http://127.0.0.1:8080/groq', '/groq', '/chat/completions'],
  ]) {
    const { provider, requests, endpoint } = setup(t, kind, sdkReplies[kind], { baseUrl })
    const origin = new URL(baseUrl).origin
    assert.equal(generationPath(endpoint), apiPath + operation)
    const events = await Array.fromAsync(provider.stream(invocation(), undefined, 'none'))
    assert.equal(events.at(-1).type, 'completed', baseUrl + ' ' + JSON.stringify(events))
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, origin + apiPath + operation)
    assert.equal(requests[0].init.method, 'POST')
    const discovery = await listModels(endpoint, token, new AbortController().signal, async (url, init) => {
      assert.equal(url, origin + apiPath + '/models')
      assert.equal(init.method, 'GET')
      for (const key of ['authorization', 'x-api-key', 'x-goog-api-key'])
        assert.equal(init.headers.get(key), requests[0].init.headers.get(key))
      return Response.json({ data: [{ id: 'test-model' }] })
    })
    assert.deepEqual(discovery, ['test-model'])
  }
})

test('HTTP errors retain status, bound and redact the message, and only retry temporary failures', async t => {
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
        new Response(
          JSON.stringify({ error: { message: token + ' upstream detail'.repeat(1000), code, debug: 'private text' } }),
          { status },
        ),
    )
    const events = await Array.fromAsync(provider.stream(invocation()))
    assert.equal(events.at(-1).errorCode, expected, String(status))
    assert.equal(events.length, 2)
    assert.equal(requests.length, [429, 503].includes(status) && expected !== 'quota' ? 3 : 1)
    assert.equal(events.at(-1).status, status)
    if (status !== 302) {
      assert.match(events.at(-1).message, /upstream detail/)
      assert.equal(events.at(-1).message.length, 1024)
    }
    assert.doesNotMatch(JSON.stringify(events), /private text|inert-test-token/)
  }
})
test('HTTP 200 stream errors retain the upstream message without exposing credentials or retrying', async t => {
  for (const [kind, response] of [
    ['ollama', () => Response.json({ error: 'Model does not support images' })],
    ['compatible_chat', () => sse([{ error: { code: 'context_length_exceeded', message: 'Context limit ' + token } }])],
    ['compatible_chat', () => Response.json({ error: { message: 'Context limit ' + token } })],
  ]) {
    const { provider, requests } = setup(t, kind, response)
    const events = await Array.fromAsync(provider.stream(invocation()))
    assert.equal(events.at(-1).type, 'failed')
    assert.equal(requests.length, 1)
    assert.equal(
      events.at(-1).message,
      kind === 'ollama' ? 'Model does not support images' : 'Context limit [redacted]',
      kind,
    )
    assert.doesNotMatch(JSON.stringify(events), /inert-test-token/)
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
function toolStream(kind, name, ids = ['call_' + name]) {
  const id = ids[0]
  if (kind === 'anthropic')
    return claudeStream(
      { type: 'tool_use', id, name, input: {} },
      { type: 'input_json_delta', partial_json: '{}' },
      'tool_use',
    )
  if (kind === 'gemini')
    return geminiStream([{ functionCall: { id, name, args: {} }, thoughtSignature: 'opaque-signature' }])
  if (kind === 'ollama')
    return ollamaStream({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: {} } }] })
  if (!kind.includes('responses')) {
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
}
for (const kind of ['compatible_chat', 'openai_responses']) {
  test(kind + ' streams a batch of 75 tool calls and preserves opaque call IDs', async t => {
    const ids = Array.from({ length: 75 }, (_, index) => 'batch:' + index + '.' + 'x'.repeat(260))
    const name = 'read_document'
    const { provider } = setup(t, kind, () => toolStream(kind, name, ids))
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

test('Gateway keepalives, variant MIME, sparse usage, unknown stop markers and split thinking tags', async t => {
  const { provider } = setup(t, 'compatible_chat', () => {
    const stream = sse([
      {},
      { choices: [] },
      { usage: {} },
      { choices: [{ delta: { reasoning_content: 'Analysis ' } }] },
      ...['<th', 'ink>first', ' step</thi', 'nk>Visible', ' <', ' 2'].map(content => ({
        choices: [{ delta: { content } }],
      })),
      { choices: [{ finish_reason: 'eos_token' }] },
      { choices: [{ delta: null }] },
    ])
    return new Response(stream.body, { headers: { 'Content-Type': 'application/json' } })
  })
  const result = await Array.fromAsync(provider.stream(invocation()))
  assert.equal(result.at(-1).finishReason, 'stop')
  assert.equal(
    result
      .filter(e => e.type === 'text_delta')
      .map(e => e.text)
      .join(''),
    'Visible < 2',
  )
  assert.equal(
    result
      .filter(e => e.type === 'reasoning_delta')
      .map(e => e.text)
      .join(''),
    'Analysis first step',
  )
})

test(
  'Compatible gateways may send blank SSE heartbeats or a single complete Chat response',
  { timeout: 3000 },
  async t => {
    const content = 'A 🌏 reply'
    const message = { role: 'assistant', content, reasoning_content: 'Private' }
    const completion = { choices: [{ message, finish_reason: 'stop' }] }
    const streamed = { choices: [{ delta: message, finish_reason: 'stop' }] }
    for (const body of [
      'data: \r\n\r\ndata: null\n\ndata:\n\ndata: ' + JSON.stringify(streamed) + '\r\n\r\ndata: [DONE]\n\n',
      JSON.stringify(completion, null, 2),
      'data: ' + JSON.stringify(completion) + '\n\ndata: [DONE]\n\n',
    ]) {
      const bytes = new TextEncoder().encode(body)
      const { provider, requests } = setup(
        t,
        'compatible_chat',
        () =>
          new Response(
            new ReadableStream({
              start(controller) {
                for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3))
                controller.close()
              },
            }),
          ),
      )
      const events = await Array.fromAsync(provider.stream(invocation()))
      assert.equal(events.at(-1).type, 'completed')
      assert.equal(events.find(e => e.type === 'reasoning_delta').text, 'Private')
      assert.equal(events.find(e => e.type === 'text_delta').text, content)
      assert.equal(requests.length, 1)
    }
  },
)

test('Only provider-supplied thinking is surfaced, with signatures and hidden blocks kept out of events', async t => {
  const streams = {
    anthropic: () =>
      sse(
        [
          {
            type: 'message_start',
            message: {
              id: 'a',
              type: 'message',
              model: 'm',
              role: 'assistant',
              content: [],
              usage: { input_tokens: 1, output_tokens: 0 },
            },
          },
          { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Steps' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'hidden' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } },
          { type: 'content_block_stop', index: 1 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
          { type: 'message_stop' },
        ],
        true,
      ),
    gemini: () =>
      new Response(
        'data: ' +
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ thought: true, text: 'Steps', thoughtSignature: 'hidden' }, { text }],
                },
                finishReason: 'STOP',
              },
            ],
          }) +
          '\n\n',
      ),
    ollama: () => Response.json({ message: { thinking: 'Steps', content: text }, done: true }),
  }
  for (const [kind, stream] of Object.entries(streams)) {
    const { provider } = setup(t, kind, stream)
    const result = await Array.fromAsync(provider.stream(invocation()))
    assert.equal(result.at(-1).finishReason, 'stop', kind + JSON.stringify(result))
    assert.equal(result.find(e => e.type === 'reasoning_delta').text, 'Steps')
    assert.equal(result.find(e => e.type === 'text_delta').text, text)
    assert.doesNotMatch(JSON.stringify(result), /hidden/)
  }
})

test('Vision is opt-in and encodes native inline image parts for every provider family', async t => {
  const input = invocation()
  input.conversation.turns[0].parts.push({ type: 'image', mediaType: 'image/png', data: 'YWJj' })
  const off = setup(t, 'compatible_chat', chatResponse)
  assert.equal((await Array.fromAsync(off.provider.stream(input))).at(-1).errorCode, 'unsupported')
  assert.equal(off.requests.length, 0)
  for (const [kind, stream] of Object.entries({
    compatible_chat: chatResponse,
    openai_responses: responsesResponse,
    ollama: ollamaResponse,
    anthropic: anthropicResponse,
    gemini: geminiResponse,
  })) {
    const { provider, requests } = setup(t, kind, stream, {
      generation: { capabilities: { ...generation.capabilities, vision: true } },
    })
    const events = await Array.fromAsync(provider.stream(input, undefined, 'none'))
    assert.equal(events.at(-1).type, 'completed', kind)
    const body = JSON.parse(requests[0].init.body)
    if (kind === 'compatible_chat')
      assert.equal(body.messages.at(-1).content[1].image_url.url, 'data:image/png;base64,YWJj')
    if (kind === 'openai_responses') assert.equal(body.input[0].content[1].image_url, 'data:image/png;base64,YWJj')
    if (kind === 'anthropic')
      assert.deepEqual(body.messages[0].content[1].source, { type: 'base64', media_type: 'image/png', data: 'YWJj' })
    if (kind === 'gemini')
      assert.deepEqual(body.contents[0].parts[1].inlineData, { mimeType: 'image/png', data: 'YWJj' })
    if (kind === 'ollama') assert.deepEqual(body.messages.at(-1).images, ['YWJj'])
  }
})

const picture = { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }
const pngUrl = 'data:image/png;base64,' + picture.data
test('A text-only connection rejects nested image results before dispatch', async t => {
  const { provider, requests } = setup(t, 'compatible_chat', chatResponse)
  const input = invocation([
    turn(0, 'user', 'Look'),
    {
      ...turn(1, 'assistant', ''),
      parts: [{ type: 'tool_call', callId: 'native', name: 'read_images', argumentsJson: '{}' }],
    },
    {
      ...turn(2, 'tool', ''),
      parts: [{ type: 'tool_result', callId: 'native', outcome: 'ok', resultJson: '{}', images: [picture] }],
    },
  ])
  assert.equal((await Array.fromAsync(provider.stream(input))).at(-1).errorCode, 'unsupported')
  assert.equal(requests.length, 0)
})

for (const [variant, reply] of Object.entries({ ...sdkReplies, geminiLegacy: geminiResponse })) {
  test(variant + ' keeps Word image results in the active tool exchange only', async t => {
    const kind = variant === 'geminiLegacy' ? 'gemini' : variant
    const tools = ['read_images', 'read_properties']
    const { provider, requests } = setup(t, kind, () => (tools.length ? toolStream(kind, tools.shift()) : reply()), {
      model: variant === 'geminiLegacy' ? 'gemini-2.5-flash' : undefined,
      generation: { capabilities: { ...generation.capabilities, vision: true } },
    })
    const { pane, repo } = await workspace(t)
    pane.context.includeDocument = false
    pane.setDocumentPort(
      word({
        async readImages() {
          return {
            total: 1,
            pictures: [
              {
                index: 1,
                width: 80,
                height: 60,
                altTextTitle: 'Confidential diagram',
                altTextDescription: '',
                image: picture,
              },
            ],
          }
        },
      }),
    )
    pane.setTransport({
      endpointId: 'test',
      label: variant,
      toolsSupported: true,
      visionSupported: true,
      stream: provider.stream.bind(provider),
      canContinue: provider.canContinue.bind(provider),
      release: provider.release.bind(provider),
    })
    await pane.send('Inspect diagram', 'agent')
    assert.equal(pane.chatView.phase, 'completed', JSON.stringify(pane.chatView.outcomes))
    assert.equal(requests.length, 3)
    for (const { init } of requests.slice(1)) {
      assert.equal(init.body.split(picture.data).length, 2)
      assert.match(init.body, /Confidential diagram/)
    }
    const body = JSON.parse(requests[1].init.body)
    let metadata
    if (kind.includes('responses')) {
      const result = body.input.at(-1)
      assert.equal(result.type, 'function_call_output')
      assert.equal(result.call_id, 'call_read_images')
      assert.deepEqual(result.output[1], { type: 'input_image', image_url: pngUrl, detail: 'auto' })
      metadata = JSON.parse(result.output[0].text)
    } else if (kind === 'anthropic') {
      const result = body.messages.at(-1).content[0]
      assert.equal(result.type, 'tool_result')
      assert.equal(result.tool_use_id, 'call_read_images')
      assert.deepEqual(result.content[1], {
        type: 'image',
        source: { type: 'base64', media_type: picture.mediaType, data: picture.data },
      })
      metadata = JSON.parse(result.content[0].text)
    } else if (kind === 'gemini') {
      const parts = body.contents.at(-1).parts
      const result = parts[0].functionResponse
      assert.equal(result.name, 'read_images')
      assert.equal(result.id, 'call_read_images')
      assert.equal(body.contents.at(-2).parts[0].thoughtSignature, 'opaque-signature')
      const image = variant === 'geminiLegacy' ? parts[1] : result.parts[0]
      assert.deepEqual(image.inlineData, { mimeType: picture.mediaType, data: picture.data })
      metadata = result.response
    } else {
      const [result, user] = body.messages.slice(-2)
      assert.equal(result.role, 'tool')
      assert.equal(typeof result.content, 'string')
      assert.equal(user.role, 'user')
      if (kind === 'ollama') assert.deepEqual(user.images, [picture.data])
      else {
        assert.equal(result.tool_call_id, 'call_read_images')
        assert.deepEqual(user.content[1], { type: 'image_url', image_url: { url: pngUrl } })
      }
      metadata = JSON.parse(result.content)
    }
    assert.equal(metadata.result.images[0].imageIndex, 1)
    assert.doesNotMatch(JSON.stringify(metadata), /iVBOR/)
    await pane.send('Next question', 'ask')
    assert.equal(requests.length, 4)
    for (const value of [repo.exportData(), requests[3].init.body])
      assert.doesNotMatch(value, /iVBOR|Confidential diagram/)
  })
}

test('Anthropic marks the exact stable system prefix for caching and omits empty instructions', async t => {
  const { provider, requests } = setup(t, 'anthropic', anthropicResponse)
  const input = invocation()
  const prefix = 'Answer briefly\n\n<document>\nThe "quote"\nNext line\n</document>'
  for (const instructions of [prefix, '']) {
    input.conversation.instructions = instructions
    const events = await Array.fromAsync(provider.stream(input, undefined, 'none'))
    assert.equal(events.at(-1).type, 'completed')
  }
  assert.deepEqual(JSON.parse(requests[0].init.body).system, [
    { type: 'text', text: prefix, cache_control: { type: 'ephemeral' } },
  ])
  assert.ok(!('system' in JSON.parse(requests[1].init.body)))
})

test('New DeepSeek profiles use Flash with vision off and preserve saved model choices', () => {
  const profile = editModelProfile(undefined, 'deepseek')
  const endpoint = modelEndpoint(profile)
  assert.equal(endpoint.model, 'deepseek-flash')
  assert.equal(endpoint.baseUrl + generationPath(endpoint), 'https://api.deepseek.com/chat/completions')
  assert.equal(profile.connection.vision, false)

  const saved = editModelProfile({ ...profile, model: 'deepseek-v4-pro' })
  assert.equal(modelEndpoint(saved).model, 'deepseek-v4-pro')
})

test('Model discovery scopes authentication and GET to each validated base URL', async t => {
  const signal = new AbortController().signal
  for (const kind of ['compatible_chat', 'deepseek', 'openrouter', 'openai_responses', 'groq']) {
    const { endpoint } = setup(t, kind, chatResponse)
    const ids = await listModels(endpoint, token, signal, async (url, init) => {
      assert.equal(url, endpoint.baseUrl + '/models')
      assert.equal(init.method, 'GET')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.redirect, 'error')
      assert.equal(init.headers.get('authorization'), 'Bearer ' + token)
      assert.equal(init.body, undefined)
      return Response.json({ data: [{ id: 'z' }, { id: 'org/model:free' }, { id: 'z' }, { id: '<html>' }, null] })
    })
    assert.deepEqual(ids, ['org/model:free', 'z'])
    await assert.rejects(listModels({ ...endpoint, baseUrl: 'http://insecure.test' }, token, signal), {
      code: 'invalid_contract',
    })
    await assert.rejects(listModels(endpoint, '', signal), { code: 'auth' })
  }
  const { endpoint } = setup(t, 'compatible_chat', chatResponse)
  await listModels({ ...endpoint, auth: 'none' }, token, signal, async (_url, init) => {
    assert.equal(init.headers.has('authorization'), false)
    return Response.json({ data: [] })
  })
  await assert.rejects(
    listModels(endpoint, token, signal, async () =>
      Response.json({ error: { message: 'Key ' + token + ' expired' } }, { status: 401 }),
    ),
    { code: 'auth', status: 401, detail: 'Key [redacted] expired' },
  )
})

test('Anthropic and Gemini discovery keep credentials in headers, normalize IDs and paginate on the same URL', async t => {
  for (const kind of ['anthropic', 'gemini']) {
    const { endpoint } = setup(t, kind, chatResponse)
    const signal = new AbortController().signal
    const gemini = kind === 'gemini'
    const path = endpoint.baseUrl + (gemini ? '/models' : '/v1/models')
    const urls = []
    const ids = await listModels(endpoint, token, signal, async (url, init) => {
      urls.push(url)
      assert.equal(init.method, 'GET')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.redirect, 'error')
      assert.equal(init.referrerPolicy, 'no-referrer')
      assert.equal(init.headers.get('authorization'), null)
      assert.equal(init.headers.get('x-goog-api-key'), gemini ? token : null)
      assert.equal(init.headers.get('x-api-key'), gemini ? null : token)
      if (!gemini) {
        assert.ok(init.headers.get('anthropic-version'))
        assert.equal(init.headers.get('anthropic-dangerous-direct-browser-access'), 'true')
      }
      if (urls.length === 2) return Response.json(gemini ? { models: [{ name: 'models/a' }] } : { data: [{ id: 'a' }] })
      return Response.json(
        gemini
          ? {
              models: [
                { name: 'models/b', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/embed', supportedGenerationMethods: ['embedContent'] },
                { name: 'models/<bad>' },
                null,
              ],
              nextPageToken: 'opaque&x=1',
            }
          : { data: [{ id: 'b' }, { id: 'b' }, { id: ' ' }], has_more: true, last_id: 'opaque&x=1' },
      )
    })
    assert.deepEqual(ids, ['a', 'b'])
    assert.deepEqual(urls, [path, path + (gemini ? '?pageToken=' : '?after_id=') + 'opaque%26x%3D1'])
    await assert.rejects(listModels(endpoint, '', signal), { code: 'auth' })
    await assert.rejects(
      listModels(endpoint, token, signal, async () =>
        Response.json({ data: [], nextPageToken: 'same', last_id: 'same', has_more: true }),
      ),
      { code: 'protocol' },
    )
  }
})

test('Retry opening a transient connection, stop during backoff, and never retry a broken stream', async t => {
  let count = 0
  const { provider, requests } = setup(t, 'compatible_chat', () => {
    if (++count === 1) throw new TypeError('network unavailable')
    if (count === 2) return new Response('', { status: 502 })
    return chatResponse()
  })
  const events = await Array.fromAsync(provider.stream(invocation()))
  assert.equal(events.at(-1).type, 'completed')
  assert.equal(requests.length, 3)
  assert.equal(new Set(requests.map(r => r.init.body)).size, 1)
  const controller = new AbortController()
  const stopped = setup(t, 'compatible_chat', () => {
    setTimeout(() => controller.abort(), 25)
    return new Response('', { status: 504 })
  })
  assert.equal(
    (await Array.fromAsync(stopped.provider.stream(invocation(), controller.signal))).at(-1).type,
    'cancelled',
  )
  assert.equal(stopped.requests.length, 1)
  const broken = setup(t, 'compatible_chat', () => sse([{ choices: [{ delta: { content: 'partial' } }] }]))
  assert.equal((await Array.fromAsync(broken.provider.stream(invocation()))).at(-1).type, 'failed')
  assert.equal(broken.requests.length, 1)
})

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
    'responses',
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
