import { z } from 'zod'

import { DocumentBindingSchema } from './documents.ts'
import {
  boundedText,
  CountSchema,
  IdSchema,
  JsonObjectTextSchema,
  limits,
  parseContract,
  ProviderCallIdSchema,
  TimestampSchema,
  unique,
  VersionSchema,
} from './validation.ts'

const eventFields = {
  schemaVersion: VersionSchema,
  kind: z.literal('run_event'),
  id: IdSchema,
  runId: IdSchema,
  conversationId: IdSchema,
  sequence: CountSchema,
  at: TimestampSchema,
}
export const RunEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...eventFields, type: z.literal('started') }),
  z.strictObject({ ...eventFields, type: z.literal('text_delta'), text: boundedText(4096) }),
  z.strictObject({
    ...eventFields,
    type: z.literal('tool_call_delta'),
    callId: ProviderCallIdSchema,
    name: IdSchema.optional(),
    argumentsDelta: boundedText(4096),
  }),
  z.strictObject({ ...eventFields, type: z.literal('usage'), inputTokens: CountSchema, outputTokens: CountSchema }),
  z.strictObject({ ...eventFields, type: z.literal('provider_state'), stateId: IdSchema }),
  z.strictObject({ ...eventFields, type: z.literal('structured_output'), json: JsonObjectTextSchema }),
  z.strictObject({
    ...eventFields,
    type: z.literal('completed'),
    finishReason: z.enum(['stop', 'tool_calls', 'length']),
  }),
  z.strictObject({
    ...eventFields,
    type: z.literal('failed'),
    errorCode: z.enum([
      'auth',
      'quota',
      'rate_limited',
      'network',
      'network_unknown',
      'protocol',
      'unsupported',
      'timeout',
      'invalid_request',
      'forbidden',
      'unavailable_model',
      'context_limit',
      'test_failure',
    ]),
  }),
  z.strictObject({ ...eventFields, type: z.literal('cancelled') }),
  z.strictObject({ ...eventFields, type: z.literal('refused'), reason: z.enum(['safety', 'unsupported']) }),
])
export type RunEvent = z.infer<typeof RunEventSchema>
export const RunStatusSchema = z.enum(['idle', 'running', 'completed', 'failed', 'cancelled', 'refused'])
export const RunCursorSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('run_cursor'),
    runId: IdSchema,
    conversationId: IdSchema,
    status: RunStatusSchema,
    nextSequence: CountSchema.max(limits.events),
    lastAt: TimestampSchema.nullable(),
    seenEventIds: z.array(IdSchema).max(limits.events).refine(unique),
  })
  .refine(
    value =>
      value.nextSequence === value.seenEventIds.length &&
      (value.status === 'idle'
        ? value.nextSequence === 0 && value.lastAt === null
        : value.nextSequence > 0 && value.lastAt !== null),
  )
export type RunCursor = z.infer<typeof RunCursorSchema>
export function createRunCursor(runId: string, conversationId: string): RunCursor {
  return parseContract(RunCursorSchema, {
    schemaVersion: 1,
    kind: 'run_cursor',
    runId,
    conversationId,
    status: 'idle',
    nextSequence: 0,
    lastAt: null,
    seenEventIds: [],
  })
}
function nextRunStatus(
  cursor: Pick<RunCursor, 'runId' | 'conversationId' | 'nextSequence' | 'lastAt' | 'status'>,
  event: RunEvent,
  duplicate: boolean,
): RunCursor['status'] {
  if (
    event.runId !== cursor.runId ||
    event.conversationId !== cursor.conversationId ||
    event.sequence !== cursor.nextSequence ||
    cursor.nextSequence >= limits.events ||
    duplicate ||
    (cursor.lastAt !== null && event.at < cursor.lastAt)
  )
    throw new Error('Invalid run event order or identity.')
  if (
    (cursor.status === 'idle' && event.type !== 'started') ||
    (cursor.status !== 'idle' && cursor.status !== 'running') ||
    (cursor.status === 'running' && event.type === 'started')
  )
    throw new Error('Invalid run state transition.')
  switch (event.type) {
    case 'completed':
    case 'failed':
    case 'cancelled':
    case 'refused':
      return event.type
    default:
      return 'running'
  }
}

/** Contract transition validation for callers using serialized cursors. */
export function advanceRun(input: RunCursor, incoming: RunEvent): RunCursor {
  const cursor = parseContract(RunCursorSchema, input),
    event = parseContract(RunEventSchema, incoming)
  return parseContract(RunCursorSchema, {
    ...cursor,
    status: nextRunStatus(cursor, event, cursor.seenEventIds.includes(event.id)),
    nextSequence: cursor.nextSequence + 1,
    lastAt: event.at,
    seenEventIds: [...cursor.seenEventIds, event.id],
  })
}

/** Live validation keeps a bounded ID set without copying and revalidating prior events. */
export class RunSequence {
  #cursor
  #ids = new Set<string>()
  constructor(runId: string, conversationId: string) {
    this.#cursor = createRunCursor(runId, conversationId)
  }
  get terminal(): boolean {
    return this.#cursor.status !== 'idle' && this.#cursor.status !== 'running'
  }
  accept(input: unknown): RunEvent {
    const event = parseContract(RunEventSchema, input)
    this.#cursor.status = nextRunStatus(this.#cursor, event, this.#ids.has(event.id))
    this.#cursor.nextSequence++
    this.#cursor.lastAt = event.at
    this.#ids.add(event.id)
    return event
  }
}
export const SessionStateSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('session_state'),
    conversationId: IdSchema,
    documentBinding: DocumentBindingSchema.nullable(),
    activeRun: RunCursorSchema.nullable(),
    proposalIds: z.array(IdSchema).max(limits.commands).refine(unique),
    receiptIds: z.array(IdSchema).max(limits.events).refine(unique),
  })
  .refine(value => value.activeRun === null || value.activeRun.conversationId === value.conversationId)
export type SessionState = z.infer<typeof SessionStateSchema>
export function resetSession(input: SessionState, conversationId: string): SessionState {
  const previous = parseContract(SessionStateSchema, input)
  if (previous.conversationId === conversationId) throw new Error('A new chat requires a new conversation identity.')
  return parseContract(SessionStateSchema, {
    schemaVersion: 1,
    kind: 'session_state',
    conversationId,
    documentBinding: null,
    activeRun: null,
    proposalIds: [],
    receiptIds: [],
  })
}
