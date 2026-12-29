import { z } from 'zod'

import { type Conversation, ConversationSchema } from './conversations.ts'
import { boundedText, CountSchema, IdSchema, parseContract, unique } from './validation.ts'

export const ConversationDiagnosticCodeSchema = z.enum([
  '',
  'authentication',
  'auth',
  'forbidden',
  'origin_denied',
  'configuration',
  'validation',
  'rate_limited',
  'quota',
  'context_limit',
  'full_text_limit',
  'invalid_request',
  'unsupported',
  'timeout',
  'cancelled',
  'network',
  'network_unknown',
  'unavailable_model',
  'unavailable_endpoint',
  'blocked_destination',
  'blocked_redirect',
  'tls',
  'dns',
  'mixed_content',
  'reachability',
  'body_too_large',
  'protocol',
  'upstream',
  'length',
  'refused',
  'test_failure',
  'host_error',
  'busy',
  'stale_target',
  'pages_unavailable',
  'sync_failed',
  'context_unavailable',
  'context_stale',
  'context_empty',
  'grounding_failed',
  'ambiguous_source',
  'proposal_invalid',
  'proposal_stale',
  'proposal_conflict',
  'proposal_ambiguous',
  'proposal_protected',
  'proposal_unsupported',
  'permission_denied',
  'agent_steps',
  'agent_timeout',
  'agent_context',
  'agent_output',
  'agent_loop',
  'agent_invalid_call',
  'agent_stale',
])
export const ConversationOutcomeSchema = z.strictObject({
  assistantTurnId: IdSchema,
  requestTurnId: IdSchema,
  correlationId: IdSchema,
  outcome: z.enum(['completed', 'tool_requests', 'cancelled', 'failed', 'refused', 'length', 'interrupted']),
  code: ConversationDiagnosticCodeSchema,
  profileId: IdSchema.optional(),
  providerOrigin: boundedText(320)
    .regex(/^https?:\/\/(?:\[[a-f\d:]+\]|[a-z\d.-]+)(?::\d+)?$/)
    .optional(),
  // Older archives can contain a summary of a proposal.
  proposal: z.literal(true).optional(),
  usage: z.strictObject({ inputTokens: CountSchema, outputTokens: CountSchema }).optional(),
})
export type ConversationOutcome = z.infer<typeof ConversationOutcomeSchema>
export const StoredConversationV2Schema = z
  .strictObject({
    schemaVersion: z.literal(2),
    kind: z.literal('stored_conversation'),
    id: IdSchema,
    origin: z.enum(['local', 'import', 'branch']),
    conversation: ConversationSchema,
    historyPolicy: z.literal('inert'),
    outcomes: z.array(ConversationOutcomeSchema),
  })
  .refine(value => {
    if (
      value.id !== value.conversation.id ||
      !unique(value.outcomes.map(o => o.assistantTurnId)) ||
      !unique(value.outcomes.map(o => o.correlationId))
    )
      return false
    if (
      value.conversation.turns.some(t =>
        t.parts.some(
          p =>
            p.type === 'image_ref' ||
            p.type === 'source_ref' ||
            p.type === 'image' ||
            (p.type === 'tool_result' && p.images !== undefined),
        ),
      )
    )
      return false
    const byId = new Map(value.conversation.turns.map(turn => [turn.id, turn]))
    const toolTurns = new Set(value.outcomes.filter(o => o.outcome === 'tool_requests').map(o => o.assistantTurnId))
    if (value.conversation.turns.some(t => t.parts.some(p => p.type === 'tool_call') && !toolTurns.has(t.id)))
      return false
    return value.outcomes.every(o => {
      const assistant = byId.get(o.assistantTurnId)
      const request = byId.get(o.requestTurnId)
      return (
        assistant?.role === 'assistant' &&
        request?.role === 'user' &&
        request.sequence < assistant.sequence &&
        (!assistant.parts.some(p => p.type === 'tool_call') || o.outcome === 'tool_requests')
      )
    })
  })
export type StoredConversation = z.infer<typeof StoredConversationV2Schema>

/** Failed or cancelled prompts are local history. Only an explicit retry can resubmit one. */
export function readableConversation(
  conversation: Conversation,
  outcomes: ConversationOutcome[],
  currentRequestId?: string,
): Conversation {
  const byAssistant = new Map(outcomes.map(outcome => [outcome.assistantTurnId, outcome]))
  const attempted = new Set(outcomes.map(outcome => outcome.requestTurnId))
  const completed = new Set(outcomes.filter(o => o.outcome === 'completed').map(o => o.requestTurnId))
  const turns = conversation.turns
    .flatMap(t => {
      if (t.role === 'user' && t.id !== currentRequestId && attempted.has(t.id) && !completed.has(t.id)) return []
      const outcome = byAssistant.get(t.id)
      if (t.role === 'tool' || (outcome && outcome.outcome !== 'completed')) return []
      if (outcome && !completed.has(outcome.requestTurnId)) return []
      const parts = t.parts.filter(p => p.type === 'text')
      return parts.length ? [{ ...t, parts }] : []
    })
    .map((t, sequence) => ({ ...t, sequence }))
  return { ...conversation, turns, archived: false }
}

export function conversationTitle(text: string, limit = 80): string {
  return text
    .trim()
    .replace(/\s+/gu, ' ')
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/, '')
}

/** Remap only the requested prefix. A branch never carries live tools, bindings, receipts or approvals. */
export function branchConversation(
  original: StoredConversation,
  id: string,
  at: string,
  suffix: string,
  throughTurnId?: string,
): StoredConversation {
  const { conversation } = original
  const end =
    throughTurnId === undefined
      ? conversation.turns.length - 1
      : conversation.turns.findIndex(t => t.id === throughTurnId)
  if (throughTurnId !== undefined && (end < 0 || conversation.turns[end]?.role !== 'assistant'))
    throw new Error('history_not_found')
  const turns = conversation.turns.slice(0, end + 1)
  const ids = new Map(turns.map((turn, index) => [turn.id, `${id}_t_${index}`]))
  return parseContract(StoredConversationV2Schema, {
    ...original,
    id,
    origin: 'branch',
    outcomes: original.outcomes
      .filter(o => ids.has(o.assistantTurnId))
      .map(o => ({
        ...o,
        assistantTurnId: ids.get(o.assistantTurnId),
        requestTurnId: ids.get(o.requestTurnId),
      })),
    conversation: {
      ...conversation,
      id,
      archived: true,
      title: conversationTitle(conversation.title, 255 - suffix.length) + ' ' + suffix,
      updatedAt: at < conversation.updatedAt ? conversation.updatedAt : at,
      turns: turns.map(turn => ({ ...turn, id: ids.get(turn.id), conversationId: id })),
    },
  })
}
