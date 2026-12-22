import { utf8Bytes } from './validation.ts'

export interface ModelCeiling {
  contextTokens: number
  outputTokens: number
}

/**
 * Shared admission estimate, not a tokenizer. JSON keys and ASCII prose are
 * substantially cheaper than one token per byte. Charge multi-byte data at
 * its full UTF-8 size and reserve space for the provider's wire envelope.
 * Independent byte caps apply even for models advertising huge windows.
 */
export function inputCost(json: string) {
  const bytes = utf8Bytes(json)
  let ascii = 0
  for (let i = 0; i < json.length; i++) if (json.charCodeAt(i) < 128) ascii++
  const estimatedTokens = Math.ceil(ascii / 3) + bytes - ascii
  return { bytes, estimatedTokens }
}

export function inputUsage(json: string, { contextTokens, outputTokens }: ModelCeiling) {
  const { bytes, estimatedTokens } = inputCost(json)
  const reserve = Math.min(2048, Math.ceil(contextTokens / 8))
  const remainingTokens =
    Number.isSafeInteger(contextTokens) && Number.isSafeInteger(outputTokens)
      ? contextTokens - outputTokens - reserve - estimatedTokens
      : -1
  return { bytes, remainingTokens }
}
