// Protocol fixtures shared by the SDK tests and the production browser suite.
export const sse = (events, named = false) =>
  new Response(
    events
      .map(data => (named ? 'event: ' + data.type + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n')
      .join('') + (named ? '' : 'data: [DONE]\n\n'),
    { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
  )
export const text = 'Hello 🌏'
export function chatResponse() {
  return sse([
    { choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } },
  ])
}
export function responsesResponse() {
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
export function anthropicResponse() {
  return claudeStream({ type: 'text', text: '' }, { type: 'text_delta', text }, 'end_turn')
}
export function claudeStream(block, delta, stop) {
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
      { type: 'content_block_start', index: 0, content_block: block },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: 'message_stop' },
    ],
    true,
  )
}
export function geminiResponse() {
  return geminiStream([{ text }])
}
export function geminiStream(parts) {
  return new Response(
    'data: ' +
      JSON.stringify({
        candidates: [{ index: 0, content: { role: 'model', parts }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
      }) +
      '\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}
export function ollamaResponse() {
  return ollamaStream({ role: 'assistant', content: text })
}
export function ollamaStream(message) {
  return new Response(
    JSON.stringify({
      model: 'test-model',
      message,
      done: true,
      done_reason: 'stop',
      prompt_eval_count: 5,
      eval_count: 2,
    }) + '\n',
    { headers: { 'Content-Type': 'application/x-ndjson' } },
  )
}

export const sdkReplies = {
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
}
