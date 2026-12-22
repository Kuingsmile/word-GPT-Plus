import {
  branchConversation,
  ContractValidationError,
  conversationTitle,
  decodeContract,
  emptyWorkspace,
  encodeContract,
  type ExecutionReceipt,
  ExecutionReceiptSchema,
  historySession,
  type InstalledRecipePack,
  type LibraryRecipe,
  limits,
  maxStoredConversations,
  measureJson,
  parseContract,
  recipeLibrary,
  RecipePackSchema,
  resetSession,
  type SessionState,
  type Settings,
  SettingsSchema,
  type StoredConversation,
  StoredConversationV2Schema,
  type StoredProvider,
  StoredProviderSchema,
  StoredRecipeSchema,
  type WorkspaceData,
  workspaceExport,
  WorkspaceExportSchema,
} from '@word-gpt-plus/core'

import { uiText } from '../locales/ui.ts'
import {
  type CredentialChange,
  type PersistenceFailure,
  type ProfileCredential,
  storageFailure,
  type WorkspaceBackend,
} from './backend.ts'

export type StorageMode = 'opening' | 'persistent' | 'blocked' | 'memory'
type WorkspaceChange =
  | { update: (data: WorkspaceData) => WorkspaceData; credentialChange?: CredentialChange }
  | { conversation: StoredConversation; create: boolean }

export class WorkspaceRepository {
  data: WorkspaceData = emptyWorkspace()
  mode: StorageMode = 'opening'
  failure: PersistenceFailure['code'] | null = null
  session: SessionState | null = null
  private pending: WorkspaceData | null = null
  // Published workspace snapshots and their records are replaced on write.
  private readonly sizes = new WeakMap<object, ReturnType<typeof measureJson>>()
  private sizeOfBackup(data: WorkspaceData) {
    let size = this.sizes.get(data)
    if (!size) {
      size = measureJson(workspaceExport(data, this.clock()))
      this.sizes.set(data, size)
    }
    return size
  }
  get capacity() {
    const rows = this.data.conversations.length
    try {
      const { bytes, nodes } = this.sizeOfBackup(this.data)
      const fraction = Math.max(bytes / limits.jsonBytes, nodes / limits.nodes, rows / maxStoredConversations)
      return { rows, maxRows: maxStoredConversations, percent: Math.ceil(fraction * 100) }
    } catch {
      return { rows, maxRows: maxStoredConversations, percent: 100 }
    }
  }
  private memoryCredentials = new Map<string, ProfileCredential>()
  private busy = false
  private backupRevision: number | null = null
  private listeners = new Set<(reason: 'data' | 'session') => void>()
  private writes: Promise<void> = Promise.resolve()
  private disposed = false
  subscribe(listener: (reason: 'data' | 'session') => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private publish(reason: 'data' | 'session' = 'data'): void {
    for (const listener of this.listeners) listener(reason)
  }
  constructor(
    private readonly backend: WorkspaceBackend,
    private readonly clock: () => string,
    private readonly newId: () => string,
  ) {}
  async open(): Promise<void> {
    try {
      const data = await this.backend.read()
      if (this.disposed) return this.backend.close()
      this.data = data
      this.mode = 'persistent'
      this.failure = null
    } catch (error) {
      this.failure = storageFailure(error).code
      this.mode = 'blocked'
    }
    this.publish()
  }
  useMemoryOnly(): void {
    if (this.busy || this.mode !== 'blocked') return
    this.backend.close()
    this.data = this.pending ?? this.data
    this.pending = null
    this.mode = 'memory'
    this.failure = null
    this.backupRevision = null
    this.publish()
  }
  private change(update: (value: WorkspaceData) => WorkspaceData, credentialChange?: CredentialChange): Promise<void> {
    return this.enqueue({ update, credentialChange })
  }
  private async enqueue(change: WorkspaceChange): Promise<void> {
    const operation = this.writes.then(() => this.commitChange(change))
    this.writes = operation.catch(() => undefined)
    await operation
  }
  private async commitChange(change: WorkspaceChange): Promise<void> {
    if (this.disposed || this.busy || !['persistent', 'memory'].includes(this.mode))
      throw new Error('storage_not_ready')
    this.busy = true
    try {
      const revision = this.data.revision + 1
      const credentialChange = 'update' in change ? change.credentialChange : undefined
      const next =
        'conversation' in change
          ? this.withConversation(change.conversation, change.create, revision)
          : parseContract(
              WorkspaceExportSchema,
              workspaceExport({ ...change.update(this.data), revision }, this.clock()),
            ).data
      if (this.mode === 'persistent') {
        try {
          if ('conversation' in change) {
            await this.backend.saveConversation(
              change.conversation,
              this.data.revision,
              this.data.revision === 0 ? this.data.settings : undefined,
            )
          } else await this.backend.commit(next, this.data, credentialChange)
        } catch (error) {
          this.failure = storageFailure(error).code
          this.pending = credentialChange ? null : next
          this.mode = 'blocked'
          throw new Error('storage_commit_failed', { cause: error })
        }
      } else if (credentialChange) {
        const { profileId, credential } = credentialChange
        if (credential) this.memoryCredentials.set(profileId, credential)
        else this.memoryCredentials.delete(profileId)
      }
      this.data = next
      this.backupRevision = null
    } finally {
      this.busy = false
      this.publish()
    }
  }
  private withConversation(conversation: StoredConversation, create: boolean, revision: number): WorkspaceData {
    const current = this.data
    const previous = current.conversations.find(item => item.id === conversation.id)
    if (create && (previous || current.conversations.length >= maxStoredConversations)) throw new Error('history_limit')
    if (!create && !previous) throw new Error('history_not_found')
    const next = {
      ...current,
      revision,
      conversations: create
        ? [...current.conversations, conversation]
        : current.conversations.map(item => (item === previous ? conversation : item)),
    }

    // Retain the workspace limits used on reopen. Only the row, the revision digits,
    // and (for an append) one array separator can change the serialized size.
    // Measure the complete export envelope so a successful save always fits a backup.
    const base = this.sizeOfBackup(current)
    const added = measureJson(conversation, 3)
    const removed = previous ? (this.sizes.get(previous) ?? measureJson(previous, 3)) : { bytes: 0, nodes: 0 }
    const separator = create && current.conversations.length > 0 ? 1 : 0
    const bytes =
      base.bytes + added.bytes - removed.bytes + separator + String(revision).length - String(current.revision).length
    const nodes = base.nodes + added.nodes - removed.nodes
    if (!Number.isSafeInteger(revision) || bytes > limits.jsonBytes || nodes > limits.nodes)
      throw new ContractValidationError()
    this.sizes.set(conversation, added)
    this.sizes.set(next, { bytes, nodes })
    return next
  }
  async savePreferences(settings: unknown): Promise<void> {
    const parsed = parseContract(SettingsSchema, settings)
    await this.change(data => ({ ...data, settings: parsed }))
  }
  async patchPreferences(changes: Partial<Settings>): Promise<void> {
    const patch = structuredClone(changes)
    await this.change(data => ({ ...data, settings: parseContract(SettingsSchema, { ...data.settings, ...patch }) }))
  }
  async readCredential(profileId: string): Promise<ProfileCredential | undefined> {
    if (this.disposed || !this.profiles.some(profile => profile.id === profileId)) return undefined
    const session = this.memoryCredentials.get(profileId)
    if (session) return { ...session }
    if (this.mode === 'persistent') return this.backend.readCredential(profileId)
    return undefined
  }
  async saveProfile(profile: StoredProvider, credential: ProfileCredential | null, remember = true): Promise<void> {
    const parsed = parseContract(StoredProviderSchema, profile)
    await this.change(
      data => ({
        ...data,
        profiles: data.profiles.some(p => p.id === parsed.id)
          ? data.profiles.map(p => (p.id === parsed.id ? parsed : p))
          : [...data.profiles, parsed],
        settings: { ...data.settings, selectedProfileId: parsed.id },
      }),
      { profileId: parsed.id, credential: remember ? credential : null },
    )
    if (credential && (!remember || this.mode === 'memory')) this.memoryCredentials.set(parsed.id, { ...credential })
    else this.memoryCredentials.delete(parsed.id)
  }
  async removeProfile(profileId: string): Promise<void> {
    await this.change(
      data => ({
        ...data,
        profiles: data.profiles.filter(p => p.id !== profileId),
        settings: {
          ...data.settings,
          selectedProfileId: data.settings.selectedProfileId === profileId ? null : data.settings.selectedProfileId,
        },
      }),
      { profileId, credential: null },
    )
    this.memoryCredentials.delete(profileId)
  }
  get settings(): Settings {
    return this.data.settings
  }
  get profiles(): StoredProvider[] {
    return this.data.profiles
  }
  get recipes(): LibraryRecipe[] {
    return recipeLibrary(this.data)
  }
  get selectedRecipe(): LibraryRecipe | null {
    return this.recipes.find(r => r.id === (this.settings.selectedRecipeId ?? this.settings.defaultRecipeId)) ?? null
  }
  async saveRecipe(input: unknown, expectedRevision: number | null): Promise<void> {
    const recipe = parseContract(StoredRecipeSchema, input)
    await this.change(data => {
      const previous = data.recipes.find(r => r.id === recipe.id)
      if ((previous?.revision ?? null) !== expectedRevision || recipe.revision !== (expectedRevision ?? 0) + 1)
        throw new Error('recipe_conflict')
      return { ...data, recipes: [...data.recipes.filter(r => r.id !== recipe.id), recipe] }
    })
  }
  async deleteRecipe(id: string, expectedRevision: number): Promise<void> {
    await this.change(data => {
      if (data.recipes.find(r => r.id === id)?.revision !== expectedRevision) throw new Error('recipe_conflict')
      return this.repairRecipeReferences({ ...data, recipes: data.recipes.filter(r => r.id !== id) })
    })
  }
  private repairRecipeReferences(data: WorkspaceData): WorkspaceData {
    const ids = new Set(recipeLibrary(data).map(r => r.id))
    return {
      ...data,
      settings: {
        ...data.settings,
        selectedRecipeId: ids.has(data.settings.selectedRecipeId ?? '') ? data.settings.selectedRecipeId : null,
        defaultRecipeId: ids.has(data.settings.defaultRecipeId ?? '') ? data.settings.defaultRecipeId : null,
      },
    }
  }
  /** Explicit install/update of an immutable local copy. No request, provider or document action is performed. */
  async installRecipePack(input: unknown, expectedVersion: number | null): Promise<void> {
    const pack = parseContract(RecipePackSchema, input)
    await this.change(data => {
      const previous = data.recipePacks.find(p => p.pack.id === pack.id)
      if ((previous?.pack.version ?? null) !== expectedVersion) throw new Error('recipe_conflict')
      if (previous && pack.version <= previous.pack.version) throw new Error('recipe_version_conflict')
      if (
        previous &&
        pack.recipes.some(r => {
          const old = previous.pack.recipes.find(p => p.id === r.id)
          return (
            old &&
            (r.revision < old.revision || (JSON.stringify(r) !== JSON.stringify(old) && r.revision <= old.revision))
          )
        })
      )
        throw new Error('recipe_version_conflict')
      const installation: InstalledRecipePack = {
        schemaVersion: 1,
        kind: 'installed_recipe_pack',
        id: previous?.id ?? `pack_${crypto.randomUUID().replaceAll('-', '')}`,
        installedAt: this.clock(),
        pack,
      }
      return this.repairRecipeReferences({
        ...data,
        recipePacks: [...data.recipePacks.filter(p => p.id !== previous?.id), installation],
      })
    })
  }
  async removeRecipePack(id: string, expectedVersion: number): Promise<void> {
    await this.change(data => {
      if (data.recipePacks.find(p => p.id === id)?.pack.version !== expectedVersion) throw new Error('recipe_conflict')
      return this.repairRecipeReferences({ ...data, recipePacks: data.recipePacks.filter(p => p.id !== id) })
    })
  }
  exportData(pending?: ReadonlyMap<string, StoredConversation>): string {
    const data = this.data
    const snapshot = pending?.size
      ? { ...data, conversations: data.conversations.map(c => pending.get(c.id) ?? c) }
      : data
    return encodeContract(WorkspaceExportSchema, workspaceExport(snapshot, this.clock()))
  }
  acknowledgeExport(): void {
    this.backupRevision = this.data.revision
  }
  get hasCurrentBackup(): boolean {
    return this.backupRevision === this.data.revision
  }
  async importData(json: string): Promise<void> {
    // Only a fresh workspace adopts imported preferences. Collisions reject the entire import.
    const imported = decodeContract(WorkspaceExportSchema, json).data
    await this.change(data => {
      for (const key of ['profiles', 'recipes', 'recipePacks', 'conversations', 'operations'] as const)
        if (imported[key].some(item => data[key].some(existing => existing.id === item.id)))
          throw new Error('import_identity_conflict')
      return {
        ...data,
        settings: data.revision === 0 ? imported.settings : data.settings,
        profiles: [...data.profiles, ...imported.profiles],
        recipes: [...data.recipes, ...imported.recipes],
        recipePacks: [...data.recipePacks, ...imported.recipePacks],
        conversations: [
          ...data.conversations,
          ...imported.conversations.map(c => ({
            ...c,
            origin: 'import' as const,
            // A profile ID in a file cannot grant permission to share an imported transcript.
            // Keep the historical destination for provenance, but require a fresh local binding.
            outcomes: c.outcomes.map(outcome => {
              const archived = { ...outcome }
              delete archived.profileId
              return archived
            }),
            conversation: { ...c.conversation, archived: true },
          })),
        ],
        operations: [...data.operations, ...imported.operations],
      }
    })
    this.session = null
    this.publish('session')
  }
  async newChat(): Promise<void> {
    const id = this.newId()
    const at = this.clock()
    const conversation = parseContract(StoredConversationV2Schema, {
      schemaVersion: 2,
      kind: 'stored_conversation',
      historyPolicy: 'inert',
      outcomes: [],
      id,
      origin: 'local',
      conversation: {
        schemaVersion: 1,
        kind: 'conversation',
        id,
        title: uiText(this.settings.language, 'New conversation'),
        createdAt: at,
        updatedAt: at,
        instructions: '',
        turns: [],
        archived: false,
      },
    })
    await this.enqueue({ conversation, create: true })
    this.session = this.session ? resetSession(this.session, id) : historySession(id)
    this.publish('session')
  }
  leaveChat(): void {
    this.session = null
    this.publish('session')
  }
  async renameConversation(id: string, title: string): Promise<void> {
    const name = conversationTitle(title, 256)
    if (!name) throw new Error('invalid_title')
    await this.change(data => {
      if (!data.conversations.some(item => item.id === id)) throw new Error('history_not_found')
      return {
        ...data,
        conversations: data.conversations.map(item =>
          item.id === id ? { ...item, conversation: { ...item.conversation, title: name } } : item,
        ),
      }
    })
  }
  reopen(id: string): void {
    if (!this.data.conversations.some(c => c.id === id)) throw new Error('history_not_found')
    this.session = historySession(id)
    this.publish('session')
  }
  async branch(id: string, throughTurnId?: string): Promise<void> {
    const original = this.data.conversations.find(c => c.id === id)
    if (!original) throw new Error('history_not_found')
    const newId = this.newId()
    const conversation = branchConversation(
      original,
      newId,
      this.clock(),
      uiText(this.settings.language, '· branch'),
      throughTurnId,
    )
    await this.enqueue({ conversation, create: true })
    this.session = historySession(newId)
    this.publish('session')
  }
  async deleteConversation(id: string): Promise<void> {
    if (!this.hasCurrentBackup) throw new Error('export_required')
    await this.change(data => {
      if (this.backupRevision !== data.revision) throw new Error('export_required')
      return {
        ...data,
        conversations: data.conversations.filter(c => c.id !== id),
        operations: data.operations.filter(o => o.conversationId !== id),
      }
    })
    if (this.session?.conversationId === id) this.leaveChat()
  }
  async saveConversation(record: StoredConversation): Promise<void> {
    const conversation = parseContract(StoredConversationV2Schema, record)
    await this.enqueue({ conversation, create: false })
  }
  async saveExecutionReceipt(receipt: ExecutionReceipt): Promise<void> {
    const validated = parseContract(ExecutionReceiptSchema, receipt)
    await this.change(data => ({
      ...data,
      operations: [...data.operations.filter(o => o.id !== validated.id), validated],
    }))
  }
  dispose(): void {
    this.disposed = true
    this.memoryCredentials.clear()
    this.backend.close()
    this.session = null
    this.listeners.clear()
  }
}
