import { z } from 'zod'

import { boundedText, IdSchema, VersionSchema } from './validation.ts'

export const EndpointProfileSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('endpoint_profile'),
    id: IdSchema,
    label: boundedText(128),
    adapter: z.enum(['openai_responses', 'compatible_chat', 'anthropic', 'azure', 'gemini', 'groq', 'ollama']),
    protocol: z.enum([
      'responses',
      'chat_completions',
      'anthropic_messages',
      'azure_v1_responses',
      'azure_v1_chat',
      'azure_dated_chat',
      'gemini',
      'ollama',
    ]),
    baseUrl: boundedText(2048),
    model: boundedText(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/),
    azureDeployment: boundedText(128),
    azureApiVersion: boundedText(64),
    auth: z.enum(['bearer', 'api_key', 'none']),
  })
  .superRefine((value, ctx) => {
    const bad = () => ctx.addIssue({ code: 'custom', message: 'Invalid endpoint configuration.' })
    if (!z.url().safeParse(value.baseUrl).success || /[\s\\@?#%]/.test(value.baseUrl)) return bad()
    const match = /^(https?):\/\/(\[[a-f\d:]+\]|[a-z\d.-]+)(?::([1-9]\d{0,4}))?(\/[a-zA-Z\d._/-]*)?$/.exec(
      value.baseUrl,
    )
    if (!match || match[2]!.length > 253 || Number(match[3] ?? '443') > 65535) return bad()
    const path = (match[4] ?? '').replace(/\/$/, '')
    if (
      path.includes('//') ||
      path.split('/').some(p => p === '.' || p === '..') ||
      /\/(models|chat\/completions|responses|generate|tags)$/.test(path)
    )
      return bad()
    const custom = value.adapter === 'ollama' || value.adapter === 'compatible_chat'
    if (match[1] === 'http' && (!custom || !['localhost', '127.0.0.1', '[::1]'].includes(match[2]!))) return bad()
    if (custom && value.auth === 'api_key') return bad()
    if (value.adapter !== 'azure' && (value.azureDeployment || value.azureApiVersion)) return bad()
    if (
      value.adapter === 'openai_responses' &&
      (value.protocol !== 'responses' || value.baseUrl !== 'https://api.openai.com/v1' || value.auth !== 'bearer')
    )
      return bad()
    if (value.adapter === 'compatible_chat' && value.protocol !== 'chat_completions') return bad()
    if (
      value.adapter === 'anthropic' &&
      (value.protocol !== 'anthropic_messages' ||
        value.baseUrl !== 'https://api.anthropic.com' ||
        value.auth !== 'api_key')
    )
      return bad()
    if (
      value.adapter === 'groq' &&
      (value.protocol !== 'chat_completions' ||
        value.baseUrl !== 'https://api.groq.com/openai/v1' ||
        value.auth !== 'bearer')
    )
      return bad()
    if (
      value.adapter === 'gemini' &&
      (value.protocol !== 'gemini' ||
        value.baseUrl !== 'https://generativelanguage.googleapis.com/v1beta' ||
        value.auth !== 'api_key')
    )
      return bad()
    if (value.adapter === 'ollama' && (value.protocol !== 'ollama' || path !== '/api')) return bad()
    if (value.adapter === 'azure') {
      if (
        path !== '' ||
        !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(value.azureDeployment) ||
        !['azure_v1_responses', 'azure_v1_chat', 'azure_dated_chat'].includes(value.protocol) ||
        value.auth !== 'api_key'
      )
        return bad()
      if (
        value.protocol === 'azure_dated_chat'
          ? !/^\d{4}-\d{2}-\d{2}(?:-preview)?$/.test(value.azureApiVersion)
          : value.azureApiVersion !== ''
      )
        return bad()
    }
  })
export type EndpointProfile = z.infer<typeof EndpointProfileSchema>
