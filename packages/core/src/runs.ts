import { z } from 'zod'

import {
  CountSchema,
  IdSchema,
  JsonObjectTextSchema,
  parseContract,
  ProviderCallIdSchema,
  TimestampSchema,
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
  z.strictObject({ ...eventFields, type: z.literal('text_delta'), text: z.string() }),
  z.strictObject({ ...eventFields, type: z.literal('reasoning_delta'), text: z.string() }),
  z.strictObject({
    ...eventFields,
    type: z.literal('tool_call_delta'),
    callId: ProviderCallIdSchema,
    name: IdSchema.optional(),
    argumentsDelta: z.string(),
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
    status: z.number().int().min(100).max(599).optional(),
    message: z.string().max(1024).optional(),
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
/** Stream events must belong to this request and arrive in sequence, with one start and one terminal event. */
export class RunSequence {
  private readonly runId: string
  private readonly conversationId: string
  private next = 0
  private finished = false
  constructor(runId: string, conversationId: string) {
    this.runId = runId
    this.conversationId = conversationId
  }
  accept(input: unknown): RunEvent {
    const event = parseContract(RunEventSchema, input)
    if (
      this.finished ||
      event.runId !== this.runId ||
      event.conversationId !== this.conversationId ||
      event.sequence !== this.next ||
      (this.next === 0) !== (event.type === 'started')
    )
      throw new Error('Invalid run event sequence.')
    this.next++
    this.finished = ['completed', 'failed', 'cancelled', 'refused'].includes(event.type)
    return event
  }
}
