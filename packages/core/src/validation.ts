import { z } from 'zod'

export const limits = {
  jsonBytes: 2_097_152,
  depth: 24,
  nodes: 100_000,
  text: 32_768,
  excerpt: 8192,
  documentExcerpt: 16_384,
  insertionBlocks: 256,
  toolPayload: 131_072,
  instructions: 16_384,
  turns: 200,
  parts: 64,
  blocks: 2048,
  commands: 100,
  events: 32_768,
} as const

export const IdSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
// Provider call IDs are opaque, case-sensitive protocol values, not application identifiers.
export const ProviderCallIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/)
export const VersionSchema = z.literal(1)
export const CountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const FingerprintSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/)
// All text bounds and range offsets use UTF-16 code units, without normalization.
export const boundedText = (maximum: number) => z.string().refine(value => value.length <= maximum)
export const TextSchema = boundedText(limits.text)
export const TimestampSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => {
    const time = new Date(value)
    return Number.isFinite(time.getTime()) && time.toISOString() === value
  })
export const HttpsReferenceSchema = z.url().refine(value => /^https:\/\/[^/?#@]+(?:\/[^?#]*)?$/.test(value))
export const unique = (values: readonly unknown[]) => new Set(values).size === values.length
export const utf8Bytes = (value: string) => {
  let count = 0
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index)
    const next = unit >= 0xd800 && unit <= 0xdbff ? value.charCodeAt(index + 1) : 0
    if (next >= 0xdc00 && next <= 0xdfff) {
      count += 4
      index++
    } else count += unit <= 0x7f ? 1 : unit <= 0x7ff ? 2 : 3
  }
  return count
}

export class ContractValidationError extends Error {
  readonly code = 'invalid_contract'
  readonly issues: readonly { path: (string | number)[]; code: string }[]
  constructor(issues: readonly { path: (string | number)[]; code: string }[] = []) {
    super('Invalid or unsupported application contract.')
    this.issues = issues
    this.name = 'ContractValidationError'
  }
}

/** Reject executable/prototype/host objects before schemas or JSON.stringify touch them. */
export function measureJson(input: unknown, rootDepth = 0): { bytes: number; nodes: number } {
  const ancestors = new Set<object>()
  let nodes = 0
  let textBytes = 0
  const invalid = () => {
    throw new ContractValidationError()
  }
  function visit(value: unknown, depth: number): void {
    if (++nodes > limits.nodes || depth > limits.depth) invalid()
    if (typeof value === 'string') {
      textBytes += utf8Bytes(value)
      if (textBytes > limits.jsonBytes) invalid()
      return
    }
    if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return
    if (typeof value !== 'object' || value === null) return invalid()
    const array = Array.isArray(value)
    if (
      (array
        ? Object.getPrototypeOf(value) !== Array.prototype
        : Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      ancestors.has(value)
    )
      invalid()
    ancestors.add(value)
    const keys = Reflect.ownKeys(value)
    if (keys.length > limits.nodes) invalid()
    if (array && (value.length > limits.nodes || Object.keys(value).length !== value.length)) invalid()
    for (const key of keys) {
      if (array && key === 'length') continue
      if (typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key)) return invalid()
      if (array && !/^(0|[1-9]\d*)$/.test(key)) invalid()
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return invalid()
      textBytes += utf8Bytes(key)
      visit(descriptor.value, depth + 1)
    }
    ancestors.delete(value)
  }
  visit(input, rootDepth)
  const bytes = utf8Bytes(JSON.stringify(input))
  if (bytes > limits.jsonBytes) invalid()
  return { bytes, nodes }
}

export function parseContract<T>(schema: z.ZodType<T>, input: unknown): T {
  measureJson(input)
  const result = schema.safeParse(input)
  if (!result.success)
    throw new ContractValidationError(
      result.error.issues.slice(0, 32).map(issue => ({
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
  if (utf8Bytes(json) > limits.jsonBytes) throw new ContractValidationError()
  let input: unknown
  try {
    input = JSON.parse(json)
  } catch {
    throw new ContractValidationError()
  }
  return parseContract(schema, input)
}

/** Copy validated data without serializing every repeated excerpt in a live plan. */
export function cloneJson<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(cloneJson) as T
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneJson(item)])) as T
}

export const JsonObjectTextSchema = boundedText(limits.toolPayload).refine(value => {
  try {
    const parsed: unknown = JSON.parse(value)
    measureJson(parsed)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  } catch {
    return false
  }
})
