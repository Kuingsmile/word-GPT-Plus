import { z } from 'zod'

export const IdSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
// Keep the provider's opaque, case-sensitive identifier for the matching tool result.
export const ProviderCallIdSchema = z.string().regex(/^\S+$/)
export const VersionSchema = z.literal(1)
export const CountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const FingerprintSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const boundedText = (maximum: number) => z.string().max(maximum)
export const TextSchema = z.string()
export const TimestampSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => {
    const time = new Date(value)
    return Number.isFinite(time.getTime()) && time.toISOString() === value
  })
export const unique = (values: readonly unknown[]) => new Set(values).size === values.length
export class ContractValidationError extends Error {
  readonly code = 'invalid_contract'
  readonly issues: readonly { path: (string | number)[]; code: string }[]
  constructor(issues: readonly { path: (string | number)[]; code: string }[] = []) {
    super('Invalid or unsupported application contract.')
    this.issues = issues
    this.name = 'ContractValidationError'
  }
}

export function parseContract<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success)
    throw new ContractValidationError(
      result.error.issues.map(issue => ({
        path: issue.path.filter(
          (part): part is string | number => typeof part === 'string' || typeof part === 'number',
        ),
        code: issue.code,
      })),
    )
  return result.data
}

export function encodeContract<T>(schema: z.ZodType<T>, input: unknown): string {
  return JSON.stringify(parseContract(schema, input))
}

export function decodeContract<T>(schema: z.ZodType<T>, json: string): T {
  let input: unknown
  try {
    input = JSON.parse(json)
  } catch {
    throw new ContractValidationError()
  }
  return parseContract(schema, input)
}

/** Copy plain data without a JSON serialization round trip. */
export function cloneJson<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(cloneJson) as T
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneJson(item)])) as T
}

export const JsonObjectTextSchema = z.string().refine(value => {
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  } catch {
    return false
  }
})
