import { z } from 'zod'

import { agentCeilings } from './agent-contracts.ts'
import { StoredConversationV2Schema } from './conversation-history.ts'
import { ExecutionReceiptSchema } from './edit-execution.ts'
import { EndpointProfileSchema } from './endpoints.ts'
import { InstalledRecipePackSchema, recipeLibrary, StoredRecipeSchema } from './recipes.ts'
import { type SessionState, SessionStateSchema } from './runs.ts'
import { boundedText, IdSchema, parseContract, TimestampSchema, unique, VersionSchema } from './validation.ts'

export const InsertionPreferenceSchema = z.enum(['replace', 'append', 'new_line', 'none'])
const optionalId = IdSchema.nullable()
export const SettingsSchema = z.strictObject({
  schemaVersion: VersionSchema,
  kind: z.literal('settings'),
  id: z.literal('settings'),
  language: z.enum(['en', 'zh-cn']),
  theme: z.enum(['system', 'light', 'dark', 'contrast']).default('system'),
  replyLanguage: boundedText(128),
  insertionMode: InsertionPreferenceSchema,
  selectedProfileId: optionalId,
  selectedRecipeId: optionalId,
  defaultRecipeId: optionalId,
  defaultSystemPrompt: boundedText(16384),
  defaultUserPrompt: boundedText(16384),
  maxIterations: z.number().int().min(1).max(100),
})
export type Settings = z.infer<typeof SettingsSchema>

function safeConfigurationUrl(value: string): boolean {
  try {
    if (!z.url().safeParse(value).success || /[\s\\@?#%]/.test(value)) return false
    const match = /^(https?):\/\/(\[[a-f\d:]+\]|[a-z\d.-]+)(?::(\d{1,5}))?(?:\/[^?#]*)?$/i.exec(value)
    if (!match || match[2]!.length > 253 || Number(match[3] ?? '443') < 1 || Number(match[3] ?? '443') > 65535)
      return false
    const host = match[2]?.toLowerCase() ?? ''
    if (host.startsWith('169.254.') || ['metadata.google.internal', '0.0.0.0', '[::]'].includes(host)) return false
    return match[1]?.toLowerCase() === 'https' || ['localhost', '127.0.0.1', '[::1]'].includes(host)
  } catch {
    return false
  }
}
// Configuration is deliberately separate from ProviderProfile's measured runtime capabilities.
export const StoredProviderSchema = z.strictObject({
  schemaVersion: VersionSchema,
  kind: z.literal('stored_provider'),
  id: IdSchema,
  label: boundedText(128),
  adapter: EndpointProfileSchema.shape.adapter,
  model: EndpointProfileSchema.shape.model,
  endpoint: boundedText(2048).refine(safeConfigurationUrl),
  rememberKey: z.boolean().optional(),
  temperature: z.number().min(0).max(2).nullable(),
  maxTokens: z.number().int().min(1).max(262144),
  azureDeployment: EndpointProfileSchema.shape.azureDeployment,
  azureApiVersion: EndpointProfileSchema.shape.azureApiVersion,
  connection: z.strictObject({
    protocol: EndpointProfileSchema.shape.protocol,
    auth: EndpointProfileSchema.shape.auth,
    contextTokens: z.number().int().min(4096).max(2097152),
    tools: z.boolean(),
  }),
})
export type StoredProvider = z.infer<typeof StoredProviderSchema>

export const maxStoredConversations = 100
export const WorkspaceDataSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('workspace_data'),
    revision: z.number().int().min(0),
    settings: SettingsSchema,
    profiles: z.array(StoredProviderSchema).max(32),
    recipes: z.array(StoredRecipeSchema).max(200),
    recipePacks: z.array(InstalledRecipePackSchema).max(16),
    conversations: z.array(StoredConversationV2Schema).max(maxStoredConversations),
    operations: z.array(ExecutionReceiptSchema).max(1000),
  })
  .refine(value => {
    for (const items of [value.profiles, value.recipes, value.recipePacks, value.conversations, value.operations])
      if (!unique(items.map(item => item.id))) return false
    const library = recipeLibrary(value)
    if (!unique(library.map(r => r.id))) return false
    if (!unique(value.recipePacks.map(p => p.pack.id))) return false
    return (
      (value.settings.selectedProfileId === null ||
        value.profiles.some(p => p.id === value.settings.selectedProfileId)) &&
      [value.settings.selectedRecipeId, value.settings.defaultRecipeId].every(
        id => id === null || library.some(p => p.id === id),
      ) &&
      value.operations.every(op => value.conversations.some(c => c.id === op.conversationId))
    )
  })
export type WorkspaceData = z.infer<typeof WorkspaceDataSchema>
export const WorkspaceExportSchema = z.strictObject({
  schemaVersion: z.literal(2),
  kind: z.literal('workspace_export'),
  exportedAt: TimestampSchema,
  data: WorkspaceDataSchema,
})
export function workspaceExport(data: WorkspaceData, exportedAt: string) {
  return {
    schemaVersion: WorkspaceExportSchema.shape.schemaVersion.value,
    kind: 'workspace_export' as const,
    exportedAt,
    data,
  }
}
export function emptyWorkspace(): WorkspaceData {
  return parseContract(WorkspaceDataSchema, {
    schemaVersion: 1,
    kind: 'workspace_data',
    revision: 0,
    settings: {
      schemaVersion: 1,
      kind: 'settings',
      id: 'settings',
      language: 'en',
      theme: 'system',
      replyLanguage: 'English',
      insertionMode: 'replace',
      selectedProfileId: null,
      selectedRecipeId: null,
      defaultRecipeId: null,
      defaultSystemPrompt: '',
      defaultUserPrompt: '',
      maxIterations: agentCeilings.steps,
    },
    profiles: [],
    recipes: [],
    recipePacks: [],
    conversations: [],
    operations: [],
  })
}
export function historySession(conversationId: string): SessionState {
  // No document binding, checkpoint, active run or accepted proposal is restored from disk.
  return parseContract(SessionStateSchema, {
    schemaVersion: 1,
    kind: 'session_state',
    conversationId,
    documentBinding: null,
    activeRun: null,
    proposalIds: [],
    receiptIds: [],
  })
}
