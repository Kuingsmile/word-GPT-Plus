import { z } from 'zod'

import { EndpointProfileSchema } from './endpoints.ts'
import {
  boundedText,
  CountSchema,
  IdSchema,
  JsonObjectTextSchema,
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
    contextTokens: z.number().int().min(1),
    outputTokens: z.number().int().min(1),
    parameters: z.array(z.enum(['temperature', 'top_p', 'max_output_tokens', 'seed'])).refine(unique),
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
// Inline image bytes exist only on the live invocation, never in a saved transcript.
export const ImagePartSchema = z.strictObject({
  type: z.literal('image'),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  data: z
    .string()
    .min(4)
    .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
    .refine(data => data.length % 4 === 0),
})
export type ImagePart = z.infer<typeof ImagePartSchema>

/** Detect the image from its first 12 bytes, independent of file names and host-specific format labels. */
export function imageMediaType(header: string): ImagePart['mediaType'] | undefined {
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) return 'image/gif'
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

export const ContentPartSchema = z.discriminatedUnion('type', [
  ImagePartSchema,
  z.strictObject({ type: z.literal('text'), text: TextSchema }),
  z.strictObject({ type: z.literal('source_ref'), sourceId: IdSchema }),
  z.strictObject({ type: z.literal('image_ref'), assetId: IdSchema, alt: z.string() }),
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
    // Live tool evidence is separate from the model-readable metadata and saved summary.
    images: z.array(ImagePartSchema).min(1).optional(),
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
    parts: z.array(ContentPartSchema).min(1),
  })
  .refine(value =>
    value.parts.every(part =>
      value.role === 'tool'
        ? part.type === 'tool_result'
        : value.role === 'user'
          ? !['tool_call', 'tool_result'].includes(part.type)
          : part.type !== 'tool_result' && part.type !== 'image',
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
    instructions: TextSchema,
    turns: z.array(TurnSchema),
    archived: z.boolean(),
  })
  .refine(value => {
    if (value.createdAt > value.updatedAt || !unique(value.turns.map(turn => turn.id))) return false
    // Tool call IDs are only unique while their results are pending. Some models reuse them on the next turn.
    const pending = new Set<string>()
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
          if (pending.has(part.callId)) return false
          pending.add(part.callId)
        }
        if (part.type === 'tool_result' && !pending.delete(part.callId)) return false
      }
    }
    return true
  })
export type Conversation = z.infer<typeof ConversationSchema>
