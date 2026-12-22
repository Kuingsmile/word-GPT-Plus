import type { ContentPart } from './conversations.ts'

type Call = Extract<ContentPart, { type: 'tool_call' }>
type Result = Extract<ContentPart, { type: 'tool_result' }>
const privateKey = /fingerprint|token|credential|secret|authorization|password|api.?key/i
const contentKeys = new Set(['evidence', 'planning', 'text', 'original', 'outputJson', 'content'])

// Keep the kinds of proposed changes, never the replacement text or quoted Word content.
function editCounts(json: string) {
  try {
    const output = JSON.parse(json) as { changes?: { operation?: string }[] }
    if (!Array.isArray(output?.changes)) return
    const counts = new Map<string, number>()
    for (const change of output.changes) {
      const operation = change?.operation
      if (operation && ['insert_text', 'replace_text', 'delete_text', 'set_style'].includes(operation)) {
        counts.set(operation, (counts.get(operation) ?? 0) + 1)
      }
    }
    if (counts.size) return Object.fromEntries(counts)
  } catch {
    // A malformed model argument can still be described by its size.
  }
  return undefined
}

/** Keep short parameters, counts and receipts locally. Only the live continuation sees full evidence. */
function summary(json: string) {
  const data = JSON.parse(json) as Record<string, unknown>
  const kept: Record<string, unknown> = Object.create(null)
  for (const [key, value] of Object.entries(data).slice(0, 24)) {
    if (privateKey.test(key) || ['prototype', '__proto__', 'constructor', 'retryFrom'].includes(key) || key.length > 64)
      continue
    if (typeof value === 'string') {
      if (!value || (key === 'evidence' && typeof data.characters === 'number')) continue
      if (contentKeys.has(key)) {
        if (key === 'outputJson') kept.edits = editCounts(value)
        if (key !== 'outputJson' || !kept.edits) kept[key + 'Characters'] = value.length
      } else kept[key] = value.length > 160 ? value.slice(0, 159) + '…' : value
    } else if (Array.isArray(value)) {
      kept[key] = value.length <= 8 && value.every(x => typeof x === 'string' && x.length <= 64) ? value : value.length
    } else if (value === null || typeof value === 'number' || typeof value === 'boolean') kept[key] = value
    else if (value && typeof value === 'object')
      kept[key + 'Fields'] = Object.keys(value)
        .filter(k => !privateKey.test(k))
        .slice(0, 8)
  }
  return JSON.stringify(kept)
}

export function historyCall(part: Call, turnId: string, index: number): Call {
  return { ...part, callId: turnId + '_' + index, argumentsJson: summary(part.argumentsJson) }
}
export function historyResult(part: Result, turnId: string, index: number): Result {
  return { ...part, callId: turnId + '_' + index, resultJson: summary(part.resultJson) }
}
