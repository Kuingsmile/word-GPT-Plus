import {
  branchConversation,
  ContractValidationError,
  conversationTitle,
  decodeContract,
  emptyWorkspace,
  encodeContract,
  type ExecutionReceipt,
  ExecutionReceiptSchema,
  type InstalledRecipePack,
  type LibraryRecipe,
  parseContract,
  recipeLibrary,
  RecipePackSchema,
  type Settings,
  SettingsSchema,
  type StoredConversation,
  StoredConversationV2Schema,
  type StoredProvider,
  StoredProviderSchema,
  StoredRecipeSchema,
  validSettingsReferences,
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
  | { settings: (current: Settings) => Settings }
  | { receipt: ExecutionReceipt }
  | { deleteId: string }

export class WorkspaceRepository {
  data: WorkspaceData = emptyWorkspace()
  mode: StorageMode = 'opening'
  failure: PersistenceFailure['code'] | null = null
  activeConversationId: string | null = null
  private pending: WorkspaceData | null = null
  private memoryCredentials = new Map<string, ProfileCredential>()
  private busy = false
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
    this.publish()
  }
  private change(update: (value: WorkspaceData) => WorkspaceData, credentialChange?: CredentialChange): Promise<void> {
    return this.enqueue({ update, credentialChange })
  }
  private async enqueue(change: WorkspaceChange | ((current: WorkspaceData) => WorkspaceChange)): Promise<void> {
    const operation = this.writes.then(() =>
      this.commitChange(typeof change === 'function' ? change(this.data) : change),
    )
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
      if (!Number.isSafeInteger(revision)) throw new ContractValidationError()
      const next = this.applyChange(change, revision)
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
    } finally {
      this.busy = false
      this.publish()
    }
  }
  // Single-record writes preserve unrelated object identity. Validate foreign keys against
  // the latest committed snapshot inside the queue, including concurrent deletes.
  private applyChange(change: WorkspaceChange, revision: number): WorkspaceData {
    const current = this.data
    if ('update' in change)
      return parseContract(
        WorkspaceExportSchema,
        workspaceExport({ ...change.update(current), revision }, this.clock()),
      ).data
    if ('settings' in change) {
      const settings = change.settings(current.settings)
      if (!validSettingsReferences(settings, current.profiles, this.recipes)) throw new ContractValidationError()
      return { ...current, revision, settings }
    }
    if ('receipt' in change) {
      const { receipt } = change
      if (!current.conversations.some(c => c.id === receipt.conversationId)) throw new ContractValidationError()
      return { ...current, revision, operations: [...current.operations.filter(o => o.id !== receipt.id), receipt] }
    }
    if ('deleteId' in change) {
      const conversations = current.conversations.filter(c => c.id !== change.deleteId)
      if (conversations.length === current.conversations.length) throw new Error('history_not_found')
      return {
        ...current,
        revision,
        conversations,
        operations: current.operations.filter(o => o.conversationId !== change.deleteId),
      }
    }
    const { conversation, create } = change
    const previous = current.conversations.find(item => item.id === conversation.id)
    if (create && previous) throw new Error('history_conflict')
    if (!create && !previous) throw new Error('history_not_found')
    return {
      ...current,
      revision,
      conversations: create
        ? [...current.conversations, conversation]
        : current.conversations.map(item => (item === previous ? conversation : item)),
    }
  }
  async savePreferences(settings: unknown): Promise<void> {
    const parsed = parseContract(SettingsSchema, settings)
    await this.enqueue({ settings: () => parsed })
  }
  async patchPreferences(changes: Partial<Settings>): Promise<void> {
    const patch = structuredClone(changes)
    await this.enqueue({ settings: current => parseContract(SettingsSchema, { ...current, ...patch }) })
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
            conversation: { ...c.conversation, archived: true },
          })),
        ],
        operations: [...data.operations, ...imported.operations],
      }
    })
    this.activeConversationId = null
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
    this.activeConversationId = id
    this.publish('session')
  }
  leaveChat(): void {
    this.activeConversationId = null
    this.publish('session')
  }
  async renameConversation(id: string, title: string): Promise<void> {
    const name = conversationTitle(title, 256)
    if (!name) throw new Error('invalid_title')
    // Resolve the latest checkpoint inside the queue to avoid overwriting a concurrent save.
    await this.enqueue(data => {
      const existing = data.conversations.find(item => item.id === id)
      if (!existing) throw new Error('history_not_found')
      return {
        conversation: parseContract(StoredConversationV2Schema, {
          ...existing,
          conversation: { ...existing.conversation, title: name },
        }),
        create: false,
      }
    })
  }
  reopen(id: string): void {
    if (!this.data.conversations.some(c => c.id === id)) throw new Error('history_not_found')
    this.activeConversationId = id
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
    this.activeConversationId = newId
    this.publish('session')
  }
  async deleteConversation(id: string): Promise<void> {
    await this.enqueue({ deleteId: id })
    if (this.activeConversationId === id) this.leaveChat()
  }
  async saveConversation(record: StoredConversation): Promise<void> {
    const conversation = parseContract(StoredConversationV2Schema, record)
    await this.enqueue({ conversation, create: false })
  }
  async saveExecutionReceipt(receipt: ExecutionReceipt): Promise<void> {
    await this.enqueue({ receipt: parseContract(ExecutionReceiptSchema, receipt) })
  }
  dispose(): void {
    this.disposed = true
    this.memoryCredentials.clear()
    this.backend.close()
    this.activeConversationId = null
    this.listeners.clear()
  }
}
