import type { ConversationTransport, StoredProvider } from '@word-gpt-plus/core'

import type { ProfileCredential } from './data/backend.ts'
import type { WorkspaceRepository } from './data/repository.ts'
import type { createModelConnection } from './model-profile.ts'

type Connection = ReturnType<typeof createModelConnection>

/** The active transport outlives the connection form. Credentials never enter component props or backups. */
export class ModelSession {
  private active: Connection | null = null
  private epoch = 0
  private disposed = false
  private saving = false
  private unsubscribe?: () => void
  loading = false
  error = ''

  constructor(
    private readonly repository: WorkspaceRepository,
    private readonly changed: (transport: ConversationTransport | null) => void,
  ) {}

  start(): void {
    if (this.unsubscribe) return
    let previous = ''
    const sync = () => {
      const { mode, settings } = this.repository
      const key = mode + '/' + (settings.selectedProfileId ?? '')
      if (previous === key) return
      previous = key
      if (!this.saving || mode === 'blocked') void this.restore()
    }
    this.unsubscribe = this.repository.subscribe(sync)
    sync()
  }

  get activeLabel(): string {
    return this.active?.transport.label ?? ''
  }

  private activate(connection: Connection | null): void {
    this.active?.close()
    this.active = connection
    this.changed(connection?.transport ?? null)
  }

  private async restore(): Promise<void> {
    const attempt = ++this.epoch
    this.error = ''
    if (this.active) this.activate(null)
    const saved = this.repository.profiles.find(profile => profile.id === this.repository.settings.selectedProfileId)
    this.loading = !!saved && ['persistent', 'memory'].includes(this.repository.mode)
    if (!this.loading || !saved) return
    try {
      const { modelEndpoint, credentialScope, createModelConnection } = await import('./model-profile.ts')
      const endpoint = modelEndpoint(saved)
      const credential = endpoint.auth === 'none' ? undefined : await this.repository.readCredential(endpoint.id)
      if (attempt !== this.epoch || this.disposed) return
      if (endpoint.auth !== 'none' && credential?.scope !== credentialScope(endpoint)) {
        this.error = 'Enter an API key for this endpoint.'
        return
      }
      this.activate(createModelConnection(saved, endpoint, credential?.key ?? ''))
    } catch {
      if (attempt === this.epoch) this.error = 'Could not restore this model. Check its connection settings.'
    } finally {
      if (attempt === this.epoch) this.loading = false
    }
  }

  async select(id: string): Promise<void> {
    if (this.saving || this.loading || this.disposed) return
    if (!this.repository.profiles.some(p => p.id === id)) throw new Error('setup_required')
    if (id === this.repository.settings.selectedProfileId) return this.restore()
    await this.repository.patchPreferences({ selectedProfileId: id })
  }

  async save(profile: StoredProvider, credential: ProfileCredential | null, connection: Connection): Promise<void> {
    if (this.saving || this.disposed) {
      connection.close()
      throw new Error('storage_not_ready')
    }
    this.saving = true
    const attempt = ++this.epoch
    this.loading = false
    try {
      await this.repository.saveProfile(profile, credential, profile.rememberKey !== false)
      if (attempt !== this.epoch || this.disposed) return connection.close()
      this.error = ''
      this.activate(connection)
    } catch (cause) {
      connection.close()
      throw cause
    } finally {
      this.saving = false
    }
  }

  dispose(): void {
    this.disposed = true
    this.epoch++
    this.unsubscribe?.()
    this.active?.close()
    this.active = null
  }
}
