import { z } from 'zod'

import { EndpointProfileSchema } from './endpoints.ts'
import {
  boundedText,
  CountSchema,
  IdSchema,
  JsonObjectTextSchema,
  limits,
  ProviderCallIdSchema,
  TextSchema,
  TimestampSchema,
  unique,
  VersionSchema,
} from './validation.ts'

export const CapabilitySetSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('provider_capabilities'),
    text: z.boolean(),
    tools: z.boolean(),
    structuredOutput: z.boolean(),
    vision: z.boolean(),
    usage: z.boolean(),
    directBrowser: z.boolean(),
    contextTokens: z.number().int().min(1).max(2_097_152),
    outputTokens: z.number().int().min(1).max(262_144),
    parameters: z
      .array(z.enum(['temperature', 'top_p', 'max_output_tokens', 'seed']))
      .max(4)
      .refine(unique),
  })
  .refine(value => value.outputTokens <= value.contextTokens)
export type CapabilitySet = z.infer<typeof CapabilitySetSchema>
export const ProviderProfileSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('provider_profile'),
    id: IdSchema,
    label: boundedText(128),
    adapter: z.enum([...EndpointProfileSchema.shape.adapter.options, 'test']),
    model: boundedText(128).refine(value => value.trim().length > 0),
    transport: z.literal('direct'),
    endpointProfileId: IdSchema,
    capabilities: CapabilitySetSchema,
  })
  .refine(value => value.capabilities.directBrowser)
export type ProviderProfile = z.infer<typeof ProviderProfileSchema>
export const ContentPartSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: TextSchema }),
  z.strictObject({ type: z.literal('source_ref'), sourceId: IdSchema }),
  z.strictObject({ type: z.literal('image_ref'), assetId: IdSchema, alt: boundedText(1024) }),
  z.strictObject({
    type: z.literal('tool_call'),
    callId: ProviderCallIdSchema,
    name: IdSchema,
    argumentsJson: JsonObjectTextSchema,
  }),
  z.strictObject({
    type: z.literal('tool_result'),
    callId: ProviderCallIdSchema,
    outcome: z.enum(['ok', 'denied', 'failed']),
    resultJson: JsonObjectTextSchema,
  }),
])
export type ContentPart = z.infer<typeof ContentPartSchema>
export const TurnSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('turn'),
    id: IdSchema,
    conversationId: IdSchema,
    sequence: CountSchema,
    createdAt: TimestampSchema,
    role: z.enum(['user', 'assistant', 'tool']),
    parts: z.array(ContentPartSchema).min(1).max(limits.parts),
  })
  .refine(value =>
    value.parts.every(part =>
      value.role === 'tool'
        ? part.type === 'tool_result'
        : value.role === 'user'
          ? !['tool_call', 'tool_result'].includes(part.type)
          : part.type !== 'tool_result',
    ),
  )
export type Turn = z.infer<typeof TurnSchema>
export const ConversationSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('conversation'),
    id: IdSchema,
    title: boundedText(256),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
    instructions: boundedText(limits.instructions),
    turns: z.array(TurnSchema).max(limits.turns),
    archived: z.boolean(),
  })
  .refine(value => {
    if (value.createdAt > value.updatedAt || !unique(value.turns.map(turn => turn.id))) return false
    const calls = new Set<string>()
    const results = new Set<string>()
    let previousTime = value.createdAt
    for (const [index, turn] of value.turns.entries()) {
      if (
        turn.sequence !== index ||
        turn.conversationId !== value.id ||
        turn.createdAt < previousTime ||
        turn.createdAt > value.updatedAt
      )
        return false
      previousTime = turn.createdAt
      for (const part of turn.parts) {
        if (part.type === 'tool_call') {
          if (calls.has(part.callId)) return false
          calls.add(part.callId)
        }
        if (part.type === 'tool_result') {
          if (!calls.has(part.callId) || results.has(part.callId)) return false
          results.add(part.callId)
        }
      }
    }
    return true
  })
export type Conversation = z.infer<typeof ConversationSchema>
