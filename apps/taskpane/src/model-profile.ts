import {
  type ConversationTransport,
  type EndpointProfile,
  EndpointProfileSchema,
  GenerationConfigSchema,
  parseContract,
  type StoredProvider,
} from '@word-gpt-plus/core'
import { DirectProvider } from '@word-gpt-plus/providers/browser'

type Adapter = EndpointProfile['adapter']
export type ProviderPreset = Adapter | 'openrouter' | 'deepseek'

const compatibleChat = { adapter: 'compatible_chat', protocol: 'chat_completions', auth: 'bearer' } as const
type PresetDefaults = Pick<EndpointProfile, 'adapter' | 'label' | 'protocol' | 'auth'> & {
  endpoint: string
  model?: string
}
export const providerDefaults: Record<ProviderPreset, PresetDefaults> = {
  openai_responses: {
    adapter: 'openai_responses',
    label: 'OpenAI Responses',
    model: 'gpt-5-mini',
    endpoint: 'https://api.openai.com/v1',
    protocol: 'responses',
    auth: 'bearer',
  },
  compatible_chat: { ...compatibleChat, label: 'OpenAI-compatible', endpoint: '' },
  openrouter: {
    ...compatibleChat,
    label: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/v1',
    model: 'openrouter/auto',
  },
  deepseek: { ...compatibleChat, label: 'DeepSeek', endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' },
  anthropic: {
    adapter: 'anthropic',
    label: 'Anthropic Claude',
    endpoint: 'https://api.anthropic.com',
    protocol: 'anthropic_messages',
    auth: 'api_key',
    model: 'claude-sonnet-4-6',
  },
  azure: { adapter: 'azure', label: 'Azure OpenAI', endpoint: '', protocol: 'azure_v1_responses', auth: 'api_key' },
  gemini: {
    adapter: 'gemini',
    label: 'Gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'gemini',
    auth: 'api_key',
    model: 'gemini-3.5-flash-lite',
  },
  groq: {
    adapter: 'groq',
    label: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-20b',
    protocol: 'chat_completions',
    auth: 'bearer',
  },
  ollama: { adapter: 'ollama', label: 'Ollama', endpoint: 'http://localhost:11434', protocol: 'ollama', auth: 'none' },
}

export function modelPreset(profile: StoredProvider): ProviderPreset {
  if (profile.adapter === 'compatible_chat' && profile.connection.auth === 'bearer') {
    const endpoint = profile.endpoint.replace(/\/$/, '')
    for (const id of ['openrouter', 'deepseek'] as const) if (endpoint === providerDefaults[id].endpoint) return id
  }
  return profile.adapter
}

export function editModelProfile(saved?: StoredProvider, choice: ProviderPreset = 'openai_responses'): StoredProvider {
  if (saved) return { ...saved, rememberKey: saved.rememberKey ?? true, connection: { ...saved.connection } }
  const preset = providerDefaults[choice]
  const { adapter } = preset
  return {
    schemaVersion: 1,
    kind: 'stored_provider',
    rememberKey: true,
    id: `profile_${crypto.randomUUID().replaceAll('-', '')}`,
    adapter,
    label: preset.label,
    model: preset.model ?? '',
    endpoint: preset.endpoint,
    temperature: null,
    maxTokens: 8192,
    azureDeployment: '',
    azureApiVersion: '',
    connection: {
      protocol: preset.protocol,
      auth: preset.auth,
      contextTokens: 32768,
      tools: true,
      vision: ['openai_responses', 'anthropic', 'gemini', 'openrouter'].includes(choice),
    },
  }
}

export function modelEndpoint(profile: StoredProvider): EndpointProfile {
  let baseUrl = profile.endpoint.trim().replace(/\/$/, '')
  if (profile.adapter === 'ollama' && /^https?:\/\/[^/]+$/.test(baseUrl)) baseUrl += '/api'
  const azure = profile.adapter === 'azure'
  const deployment = profile.azureDeployment.trim()
  return parseContract(EndpointProfileSchema, {
    schemaVersion: 1,
    kind: 'endpoint_profile',
    id: profile.id,
    label: profile.label.trim() || providerDefaults[modelPreset(profile)].label,
    adapter: profile.adapter,
    protocol: profile.connection.protocol,
    auth: profile.connection.auth,
    baseUrl,
    model: azure ? deployment : profile.model.trim(),
    azureDeployment: azure ? deployment : '',
    azureApiVersion: azure && profile.connection.protocol === 'azure_dated_chat' ? profile.azureApiVersion.trim() : '',
  })
}

export function credentialScope(endpoint: EndpointProfile): string {
  return JSON.stringify([endpoint.adapter, endpoint.baseUrl, endpoint.auth])
}

export function createModelConnection(profile: StoredProvider, endpoint: EndpointProfile, key: string) {
  const { contextTokens, tools } = profile.connection
  const outputTokens = profile.maxTokens
  if (!outputTokens || outputTokens > contextTokens) throw new Error('model_token_limits')
  const generation = parseContract(GenerationConfigSchema, {
    capabilities: {
      schemaVersion: 1,
      kind: 'provider_capabilities',
      text: true,
      tools,
      structuredOutput: false,
      vision: profile.connection.vision ?? false,
      usage: true,
      directBrowser: true,
      contextTokens,
      outputTokens,
      parameters: profile.temperature === null ? ['max_output_tokens'] : ['max_output_tokens', 'temperature'],
    },
    chatMaxTokens: endpoint.protocol === 'azure_v1_chat' ? 'max_completion_tokens' : 'max_tokens',
    chatStorage: endpoint.protocol === 'azure_v1_chat' ? 'store_false' : 'unsupported',
  })
  const provider = new DirectProvider({ profile: endpoint, generation, credential: key })
  const temperature = profile.temperature
  const transport: ConversationTransport = {
    endpointId: endpoint.id,
    label: `${endpoint.label} · ${endpoint.model} · ${new URL(endpoint.baseUrl).host}`,
    providerOrigin: new URL(endpoint.baseUrl).origin,
    toolsSupported: tools,
    visionSupported: generation.capabilities.vision,
    canContinue: id => provider.canContinue(id),
    release: id => provider.release(id),
    stream: (input, signal, continuity) =>
      provider.stream(
        {
          ...input,
          parameters: temperature === null ? input.parameters : { temperature, ...input.parameters },
        },
        signal as AbortSignal,
        continuity,
      ),
  }
  return { transport, close: () => provider.clear() }
}
