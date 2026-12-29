import type { ContentPart } from './conversations.ts'

type Call = Extract<ContentPart, { type: 'tool_call' }>
type Result = Extract<ContentPart, { type: 'tool_result' }>
const privateKey = /fingerprint|token|credential|secret|authorization|password|api.?key/i
const contentKeys = new Set(['text', 'original', 'content', 'find', 'replace'])

/** Keep short parameters, counts and receipts locally. Only the live continuation sees full evidence. */
function summary(json: string) {
  const data = JSON.parse(json) as Record<string, unknown>
  const kept: Record<string, unknown> = Object.create(null)
  for (const [key, value] of Object.entries(data)) {
    if (privateKey.test(key) || ['prototype', '__proto__', 'constructor', 'retryFrom'].includes(key)) continue
    if (typeof value === 'string') {
      if (!value) continue
      if (contentKeys.has(key)) kept[key + 'Characters'] = value.length
      else kept[key] = value
    } else if (Array.isArray(value)) {
      kept[key] = value.length
    } else if (value === null || typeof value === 'number' || typeof value === 'boolean') kept[key] = value
    else if (value && typeof value === 'object')
      kept[key + 'Fields'] = Object.keys(value).filter(k => !privateKey.test(k))
  }
  return JSON.stringify(kept)
}

export function historyCall(part: Call, turnId: string, index: number): Call {
  return { ...part, callId: turnId + '_' + index, argumentsJson: summary(part.argumentsJson) }
}
export function historyResult(part: Result, turnId: string, index: number): Result {
  return {
    type: 'tool_result',
    callId: turnId + '_' + index,
    outcome: part.outcome,
    resultJson: summary(part.resultJson),
  }
}
