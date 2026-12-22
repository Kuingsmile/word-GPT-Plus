import type OpenAI from 'openai'

import { type ProtocolRequest, sdkKey } from './shared.ts'

export async function openAIClient(r: ProtocolRequest): Promise<OpenAI> {
  const { default: OpenAI, AzureOpenAI } = await import('openai')
  const options = {
    apiKey: sdkKey,
    fetch: r.fetcher,
    maxRetries: 0,
    timeout: 300_000,
    dangerouslyAllowBrowser: true,
    logLevel: 'off' as const,
  }
  if (r.profile.protocol === 'azure_dated_chat')
    return new AzureOpenAI({
      ...options,
      endpoint: r.profile.baseUrl,
      deployment: r.profile.azureDeployment,
      apiVersion: r.profile.azureApiVersion,
    })
  return new OpenAI({
    ...options,
    baseURL: r.profile.adapter === 'azure' ? `${r.profile.baseUrl.replace(/\/$/, '')}/openai/v1` : r.profile.baseUrl,
  })
}
export function model(r: ProtocolRequest): string {
  return r.profile.adapter === 'azure' ? r.profile.azureDeployment : r.profile.model
}
