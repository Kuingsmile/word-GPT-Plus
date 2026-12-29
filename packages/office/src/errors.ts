import { ContextFailure, ExecutionFailure } from '@word-gpt-plus/core'

import type { OfficeFailureCode } from './types.ts'

export class OfficeFailure extends Error {
  readonly code: OfficeFailureCode
  constructor(code: OfficeFailureCode) {
    super('Office operation did not complete.')
    this.name = 'OfficeFailure'
    this.code = code
  }
}
/** Never return/log a raw Office error message, stack, debugInfo, URL or content. */
export function safeOfficeFailure(error: unknown): OfficeFailure {
  if (error instanceof OfficeFailure) return error
  let code: unknown
  try {
    code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  } catch {
    /* Untrusted exception shape. */
  }
  if (typeof code !== 'string') return new OfficeFailure('host_error')
  switch (code.toLowerCase()) {
    case 'accessdenied':
    case 'documentreadonly':
      return new OfficeFailure('permission_denied')
    case 'apinotfound':
    case 'notsupported':
      return new OfficeFailure('unsupported_api')
    case 'invalidobjectpath':
    case 'invalidrequestcontext':
      return new OfficeFailure('stale_session')
    case 'activitylimitreached':
      return new OfficeFailure('busy')
    default:
      return new OfficeFailure('host_error')
  }
}

export function wordFailure(error: unknown, dispatched = false) {
  if (error instanceof ContextFailure || error instanceof ExecutionFailure) {
    if (!dispatched) return error
    return new ExecutionFailure('sync_failed', true)
  }
  const raw = typeof error === 'object' && error && 'code' in error ? error.code : undefined
  const officeCode = typeof raw === 'string' && /^[a-z][a-z_0-9]*$/i.test(raw) ? raw : undefined
  const { code } = safeOfficeFailure(error)
  const mapped =
    code === 'permission_denied' || code === 'busy'
      ? code
      : code === 'unsupported_api'
        ? 'unsupported'
        : code === 'stale_session'
          ? 'stale_target'
          : dispatched
            ? 'sync_failed'
            : 'host_error'
  return new ExecutionFailure(mapped, dispatched, officeCode)
}
