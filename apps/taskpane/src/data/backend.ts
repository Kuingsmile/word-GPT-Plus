import type { Settings, StoredConversation, WorkspaceData } from '@word-gpt-plus/core'

export const workspaceDatabaseName = 'WordGPTPlus'
export const storeNames = ['settings', 'profiles', 'recipes', 'conversations', 'operations', 'recipePacks'] as const
export interface ProfileCredential {
  scope: string
  key: string
}
export interface CredentialChange {
  profileId: string
  credential: ProfileCredential | null
}
export interface WorkspaceBackend {
  read(): Promise<WorkspaceData>
  readCredential(profileId: string): Promise<ProfileCredential | undefined>
  commit(data: WorkspaceData, previous: WorkspaceData, credentialChange?: CredentialChange): Promise<void>
  saveConversation(record: StoredConversation, expectedRevision: number, initialSettings?: Settings): Promise<void>
  close(): void
}
export class PersistenceFailure extends Error {
  readonly code: 'unavailable' | 'quota' | 'invalid_data' | 'conflict' | 'write_failed'
  constructor(code: PersistenceFailure['code']) {
    super(code)
    this.code = code
  }
}
export function storageFailure(error: unknown): PersistenceFailure {
  if (error instanceof PersistenceFailure) return error
  const name = error !== null && typeof error === 'object' && 'name' in error ? error.name : ''
  return new PersistenceFailure(
    name === 'QuotaExceededError'
      ? 'quota'
      : name === 'VersionError' || name === 'NotFoundError' || name === 'ContractValidationError'
        ? 'invalid_data'
        : name === 'SecurityError' || name === 'InvalidStateError'
          ? 'unavailable'
          : 'write_failed',
  )
}

/** Diff validated snapshots before taking the IndexedDB write lock. Never clear unrelated stores. */
export function workspaceChanges(previous: WorkspaceData, next: WorkspaceData) {
  type Row = { id: string }
  const changes: { store: (typeof storeNames)[number]; put: Row[]; remove: string[] }[] = []
  for (const store of storeNames) {
    if (store === 'settings') {
      if (!previous.revision || JSON.stringify(previous.settings) !== JSON.stringify(next.settings))
        changes.push({ store, put: [next.settings], remove: [] })
      continue
    }
    if (previous[store] === next[store]) continue
    const before = new Map<string, Row>(previous[store].map(row => [row.id, row] as const))
    const put: Row[] = []
    for (const row of next[store]) {
      const prior = before.get(row.id)
      if (!prior || (row !== prior && JSON.stringify(prior) !== JSON.stringify(row))) put.push(row)
      before.delete(row.id)
    }
    if (put.length || before.size) changes.push({ store, put, remove: [...before.keys()] })
  }
  return changes
}
