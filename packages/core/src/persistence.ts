import { z } from 'zod'

import { StoredConversationV2Schema } from './conversation-history.ts'
import { ExecutionReceiptSchema } from './edit-execution.ts'
import { EndpointProfileSchema } from './endpoints.ts'
import { InsertionModeSchema } from './planning-contracts.ts'
import { InstalledRecipePackSchema, recipeLibrary, StoredRecipeSchema } from './recipes.ts'
import { boundedText, IdSchema, parseContract, TimestampSchema, unique, VersionSchema } from './validation.ts'

export const InsertionPreferenceSchema = InsertionModeSchema.or(z.literal('none'))
const optionalId = IdSchema.nullable()
export const SettingsSchema = z.strictObject({
  schemaVersion: VersionSchema,
  kind: z.literal('settings'),
  id: z.literal('settings'),
  language: z.enum(['en', 'zh-cn']),
  theme: z.enum(['system', 'light', 'dark', 'contrast']).default('system'),
  replyLanguage: boundedText(128),
  insertionMode: InsertionPreferenceSchema,
  workflow: z.enum(['ask', 'agent']).default('ask'),
  selectedProfileId: optionalId,
  selectedRecipeId: z.preprocess(id => (id === 'builtin_draft' ? 'builtin_notes' : id), optionalId),
  defaultRecipeId: z.preprocess(id => (id === 'builtin_draft' ? 'builtin_notes' : id), optionalId),
  defaultSystemPrompt: z.string(),
  defaultUserPrompt: z.string(),
  // Accepted for older workspaces. Agent runs no longer use a step setting.
  maxIterations: z.number().int().nonnegative().optional(),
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
  maxTokens: z.number().int().min(1),
  azureDeployment: EndpointProfileSchema.shape.azureDeployment,
  azureApiVersion: EndpointProfileSchema.shape.azureApiVersion,
  connection: z.strictObject({
    protocol: EndpointProfileSchema.shape.protocol,
    auth: EndpointProfileSchema.shape.auth,
    contextTokens: z.number().int().positive(),
    tools: z.boolean(),
    vision: z.boolean().optional(),
  }),
})
export type StoredProvider = z.infer<typeof StoredProviderSchema>

export function validSettingsReferences(settings: Settings, profiles: StoredProvider[], library: { id: string }[]) {
  return (
    (settings.selectedProfileId === null || profiles.some(p => p.id === settings.selectedProfileId)) &&
    [settings.selectedRecipeId, settings.defaultRecipeId].every(id => id === null || library.some(p => p.id === id))
  )
}

export const WorkspaceDataSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('workspace_data'),
    revision: z.number().int().min(0),
    settings: SettingsSchema,
    profiles: z.array(StoredProviderSchema),
    recipes: z.array(StoredRecipeSchema),
    recipePacks: z.array(InstalledRecipePackSchema),
    conversations: z.array(StoredConversationV2Schema),
    operations: z.array(ExecutionReceiptSchema),
  })
  .refine(value => {
    for (const items of [value.profiles, value.recipes, value.recipePacks, value.conversations, value.operations])
      if (!unique(items.map(item => item.id))) return false
    const library = recipeLibrary(value)
    if (!unique(library.map(r => r.id))) return false
    if (!unique(value.recipePacks.map(p => p.pack.id))) return false
    const ids = new Set(value.conversations.map(c => c.id))
    return (
      validSettingsReferences(value.settings, value.profiles, library) &&
      value.operations.every(op => ids.has(op.conversationId))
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
    },
    profiles: [],
    recipes: [],
    recipePacks: [],
    conversations: [],
    operations: [],
  })
}
