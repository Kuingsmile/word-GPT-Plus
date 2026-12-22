import {
  emptyWorkspace,
  parseContract,
  type Settings,
  type StoredConversation,
  type WorkspaceData,
  WorkspaceDataSchema,
} from '@word-gpt-plus/core'

import {
  type CredentialChange,
  PersistenceFailure,
  type ProfileCredential,
  storageFailure,
  storeNames,
  type WorkspaceBackend,
  workspaceChanges,
  workspaceDatabaseName,
} from './backend.ts'

// Dexie version(1) used physical version 10. Opening an existing workspace
// must never upgrade, rewrite or delete it. Validate the records separately.
const databaseVersion = 10
const allStores = [...storeNames, 'meta', 'providerCredentials']

function openWorkspace(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw new PersistenceFailure('unavailable')
    const request = indexedDB.open(workspaceDatabaseName, databaseVersion)
    let settled = false
    const fail = (reason: unknown = new PersistenceFailure('unavailable')) => {
      settled = true
      clearTimeout(timer)
      reject(storageFailure(reason))
    }
    const timer = setTimeout(fail, 5000)
    request.onblocked = () => fail()
    request.onerror = () => fail(request.error)
    request.onupgradeneeded = event => {
      if (settled || event.oldVersion !== 0) {
        request.transaction?.abort()
        fail(new PersistenceFailure('invalid_data'))
        return
      }
      for (const name of allStores) {
        const store = request.result.createObjectStore(name, { keyPath: 'id' })
        if (name === 'operations') store.createIndex('conversationId', 'conversationId')
      }
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) return db.close()
      clearTimeout(timer)
      settled = true
      if (!allStores.every(name => db.objectStoreNames.contains(name))) {
        db.close()
        fail(new PersistenceFailure('invalid_data'))
        return
      }
      resolve(db)
    }
  })
}

// IDBRequest success is provisional until the transaction commits, including
// for writes that the browser later aborts because the storage quota is full.
function completed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(storageFailure(tx.error))
  })
}

function revision(meta: unknown): number {
  if (meta === undefined) return 0
  if (
    !meta ||
    typeof meta !== 'object' ||
    !('id' in meta) ||
    meta.id !== 'workspace' ||
    !('schemaVersion' in meta) ||
    meta.schemaVersion !== 1 ||
    !('revision' in meta) ||
    typeof meta.revision !== 'number' ||
    !Number.isSafeInteger(meta.revision) ||
    meta.revision < 1 ||
    Object.keys(meta).length !== 3
  )
    throw new PersistenceFailure('invalid_data')
  return meta.revision
}

export class IndexedWorkspaceBackend implements WorkspaceBackend {
  private connection: Promise<IDBDatabase> | null = null
  private closed = false

  private async open(): Promise<IDBDatabase> {
    if (this.closed) throw new PersistenceFailure('unavailable')
    if (!this.connection) {
      this.connection = openWorkspace()
        .then(db => {
          db.onversionchange = () => this.close()
          db.onclose = () => this.close()
          return db
        })
        .catch(error => {
          this.connection = null
          throw storageFailure(error)
        })
    }
    const db = await this.connection
    if (this.closed) throw new PersistenceFailure('unavailable')
    return db
  }

  async read(): Promise<WorkspaceData> {
    const db = await this.open()
    const tx = db.transaction([...storeNames, 'meta'])
    const meta = tx.objectStore('meta').get('workspace')
    const pending = storeNames.map(name => [name, tx.objectStore(name).getAll(null, 1001)] as const)
    await completed(tx)
    const current = revision(meta.result)
    const rows = Object.fromEntries(pending.map(([name, request]) => [name, request.result] as const))
    if (!current) {
      if (Object.values(rows).some(records => records.length)) throw new PersistenceFailure('invalid_data')
      return emptyWorkspace()
    }
    return parseContract(WorkspaceDataSchema, {
      schemaVersion: 1,
      kind: 'workspace_data',
      revision: current,
      ...rows,
      settings: rows.settings?.length === 1 ? rows.settings[0] : null,
    })
  }

  async readCredential(profileId: string): Promise<ProfileCredential | undefined> {
    const db = await this.open()
    const tx = db.transaction('providerCredentials')
    const request = tx.objectStore('providerCredentials').get(profileId)
    await completed(tx)
    const row: unknown = request.result
    if (row === undefined) return undefined
    if (
      !row ||
      typeof row !== 'object' ||
      !('id' in row) ||
      row.id !== profileId ||
      !('scope' in row) ||
      typeof row.scope !== 'string' ||
      !('key' in row) ||
      typeof row.key !== 'string'
    )
      throw new PersistenceFailure('invalid_data')
    return { scope: row.scope, key: row.key }
  }

  private async write(stores: string[], expectedRevision: number, queue: (tx: IDBTransaction) => void): Promise<void> {
    const db = await this.open()
    const tx = db.transaction([...stores, 'meta'], 'readwrite')
    const meta = tx.objectStore('meta')
    const request = meta.get('workspace')
    let failure: unknown
    // Schedule the entire write in this success handler. An await here could
    // allow a webview to commit between the revision check and the updates.
    request.onsuccess = () => {
      try {
        if (revision(request.result) !== expectedRevision) throw new PersistenceFailure('conflict')
        queue(tx)
        meta.put({ id: 'workspace', schemaVersion: 1, revision: expectedRevision + 1 })
      } catch (error) {
        failure = error
        tx.abort()
      }
    }
    try {
      await completed(tx)
    } catch (error) {
      throw storageFailure(failure ?? error)
    }
  }
  async saveConversation(
    record: StoredConversation,
    expectedRevision: number,
    initialSettings?: Settings,
  ): Promise<void> {
    const stores = initialSettings ? ['conversations', 'settings'] : ['conversations']
    await this.write(stores, expectedRevision, tx => {
      if (initialSettings) tx.objectStore('settings').put(initialSettings)
      tx.objectStore('conversations').put(record)
    })
  }
  async commit(data: WorkspaceData, previous: WorkspaceData, credentialChange?: CredentialChange): Promise<void> {
    if (data.revision !== previous.revision + 1) throw new PersistenceFailure('conflict')
    const changes = workspaceChanges(previous, data)
    const stores: string[] = changes.map(change => change.store)
    if (credentialChange) stores.push('providerCredentials')
    await this.write(stores, previous.revision, tx => {
      for (const { store, put, remove } of changes) {
        const table = tx.objectStore(store)
        for (const key of remove) table.delete(key)
        for (const row of put) table.put(row)
      }
      if (credentialChange) {
        const { profileId, credential } = credentialChange
        const credentials = tx.objectStore('providerCredentials')
        if (credential) credentials.put({ id: profileId, ...credential })
        else credentials.delete(profileId)
      }
    })
  }
  close(): void {
    this.closed = true
    void this.connection?.then(
      db => db.close(),
      () => {},
    )
    this.connection = null
  }
}
