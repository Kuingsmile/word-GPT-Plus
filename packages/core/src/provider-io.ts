import { z } from 'zod'

import { CapabilitySetSchema, ConversationSchema } from './conversations.ts'
import type { EndpointProfile } from './endpoints.ts'
import { IdSchema, VersionSchema } from './validation.ts'

/** Portable JSON Schema subset shared by the model adapters. */
export interface ModelJsonSchema {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'
  description?: string
  properties?: Record<string, ModelJsonSchema>
  required?: string[]
  additionalProperties?: false
  items?: ModelJsonSchema
  enum?: (string | number | boolean | null)[]
}
export const ModelJsonSchemaSchema: z.ZodType<ModelJsonSchema> = z.lazy(() =>
  z
    .strictObject({
      type: z.enum(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']),
      description: z.string().optional(),
      properties: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), ModelJsonSchemaSchema).optional(),
      required: z.array(z.string()).optional(),
      additionalProperties: z.literal(false).optional(),
      items: ModelJsonSchemaSchema.optional(),
      enum: z
        .array(z.union([z.string(), z.number().finite(), z.boolean(), z.null()]))
        .min(1)
        .optional(),
    })
    .refine(s => {
      if (s.type === 'object')
        return (
          s.additionalProperties === false &&
          s.properties !== undefined &&
          (s.required ?? []).every(k => Object.hasOwn(s.properties!, k)) &&
          !s.items
        )
      return (
        !s.properties &&
        !s.required &&
        s.additionalProperties === undefined &&
        (s.type === 'array' ? s.items !== undefined : !s.items)
      )
    }),
)
export const ToolDefinitionSchema = z.strictObject({
  name: IdSchema,
  description: z.string(),
  inputSchema: ModelJsonSchemaSchema.refine(s => s.type === 'object'),
})
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>
/** Shared portable value validation, used both by adapters and the application event consumer. */
export function matchesModelSchema(value: unknown, schema: ModelJsonSchema): boolean {
  if (schema.enum && !schema.enum.some(v => v === value)) return false
  if (schema.type === 'null') return value === null
  if (schema.type === 'array') return Array.isArray(value) && value.every(v => matchesModelSchema(v, schema.items!))
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const obj = value as Record<string, unknown>
    return (
      (schema.required ?? []).every(k => Object.hasOwn(obj, k)) &&
      Object.keys(obj).every(
        k => Object.hasOwn(schema.properties!, k) && matchesModelSchema(obj[k], schema.properties![k]!),
      )
    )
  }
  if (schema.type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value)
  return typeof value === schema.type && (typeof value !== 'number' || Number.isFinite(value))
}
/** Decode model JSON and check the tool or response schema. */
export function matchesModelJson(text: string, schema: ModelJsonSchema): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return matchesModelSchema(value, schema)
  } catch {
    return false
  }
}

/** Generation settings for a model profile. */
export const GenerationConfigSchema = z.strictObject({
  capabilities: CapabilitySetSchema.refine(c => c.text),
  chatMaxTokens: z.enum(['max_tokens', 'max_completion_tokens']).default('max_tokens'),
  chatInstructionRole: z.enum(['system', 'developer']).default('system'),
  chatUsage: z.boolean().default(false),
  chatStorage: z.enum(['store_false', 'unsupported']).default('unsupported'),
})
export type GenerationConfig = z.infer<typeof GenerationConfigSchema>
export const ProviderInvocationSchema = z.strictObject({
  schemaVersion: VersionSchema,
  kind: z.literal('provider_invocation'),
  endpointId: IdSchema,
  runId: IdSchema,
  conversation: ConversationSchema,
  tools: z.array(ToolDefinitionSchema).refine(tools => new Set(tools.map(t => t.name)).size === tools.length),
  parameters: z.strictObject({
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    max_output_tokens: z.number().int().positive().optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  }),
  responseSchema: ModelJsonSchemaSchema.refine(s => s.type === 'object').optional(),
  stateId: IdSchema.optional(),
})
export type ProviderInvocation = z.infer<typeof ProviderInvocationSchema>

/** Path shared by discovery and inference, including any gateway prefix and API version. */
export function providerBasePath(p: EndpointProfile): string {
  const path = p.baseUrl.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '')
  return p.adapter === 'anthropic' && !path.endsWith('/v1') ? `${path}/v1` : path
}

/** The only inference paths; no client-supplied route, method, headers, deployment or model. */
export function generationPath(p: EndpointProfile): string {
  const base = providerBasePath(p)
  if (p.adapter === 'anthropic') return `${base}/messages`
  if (p.adapter === 'azure')
    return p.protocol === 'azure_dated_chat'
      ? `/openai/deployments/${encodeURIComponent(p.azureDeployment)}/chat/completions?api-version=${encodeURIComponent(p.azureApiVersion)}`
      : `/openai/v1/${p.protocol === 'azure_v1_responses' ? 'responses' : 'chat/completions'}`
  if (p.adapter === 'gemini')
    return `${base}/models/${encodeURIComponent(p.model.replace(/^models\//, ''))}:streamGenerateContent?alt=sse`
  return `${base}/${p.adapter === 'ollama' ? 'chat' : p.protocol === 'responses' ? 'responses' : 'chat/completions'}`
}
