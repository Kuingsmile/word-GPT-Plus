import type { EditExecutionPort, StructuralWordPort } from '@word-gpt-plus/core'

export type HostPlatform = 'windows' | 'mac' | 'web' | 'unknown'
export type OfficeFailureCode =
  | 'script_failed'
  | 'script_missing'
  | 'ready_failed'
  | 'timeout'
  | 'permission_denied'
  | 'unsupported_api'
  | 'stale_session'
  | 'busy'
  | 'cancelled'
  | 'disposed'
  | 'host_error'
  | 'invalid_configuration'
export type BootstrapStatus =
  | 'idle'
  | 'waiting'
  | 'ready'
  | 'missing_script'
  | 'failed'
  | 'unsupported_host'
  | 'unsupported_capability'
  | 'development'
  | 'disposed'
export interface ApiFact {
  id: string
  label: string
  set: 'WordApi' | 'WordApiDesktop'
  minimum: string
  core: boolean
  members: readonly string[]
  available: boolean
  missingMembers: string[]
  reason: 'available' | 'requirement_missing' | 'member_missing'
}
export interface WordCapabilitySet {
  schemaVersion: 1
  kind: 'word_capabilities'
  read: boolean
  plainTextEdits: boolean
  richInsert: boolean
  formatting: boolean
  trackingMode: boolean
  revisions: boolean
  headersFooters: boolean
  protectionInspection: boolean
}
export interface OfficeReport {
  schemaVersion: 1
  kind: 'office_diagnostics'
  source: 'production' | 'development'
  host: 'Word' | 'none'
  platform: HostPlatform
  coreReady: boolean
  access: 'read_write' | 'read_only' | 'protected' | 'unknown' | 'simulated'
  protection: 'none' | 'restricted' | 'unknown' | 'not_checked'
  nativeCapabilities: WordCapabilitySet
  apiFacts: ApiFact[]
}
export interface BootstrapState {
  status: BootstrapStatus
  phase: 'none' | 'script' | 'host' | 'capabilities'
  code: OfficeFailureCode | 'connected' | 'not_in_word' | 'unsupported_platform' | 'browser_development' | null
  report: OfficeReport | null
}
export interface OfficeAdapter {
  readonly adapterKind: 'production' | 'development'
  readonly documentContext?: StructuralWordPort & EditExecutionPort
  inspect(signal?: AbortSignal): Promise<OfficeReport>
  dispose(): void
}
export interface ReadyInfo {
  host: unknown
  platform: unknown
}
export interface OfficeEnvironment {
  loadScript(signal: AbortSignal): Promise<void>
  onReady(): Promise<ReadyInfo>
  createAdapter(platform: HostPlatform): OfficeAdapter | Promise<OfficeAdapter>
  dispose(): void
}
export const emptyNativeCapabilities = (): WordCapabilitySet => ({
  schemaVersion: 1,
  kind: 'word_capabilities',
  read: false,
  plainTextEdits: false,
  richInsert: false,
  formatting: false,
  trackingMode: false,
  revisions: false,
  headersFooters: false,
  protectionInspection: false,
})
