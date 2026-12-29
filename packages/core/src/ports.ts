/** Structurally accepts AbortSignal without importing DOM or Node into core. */
export interface Cancellation {
  readonly aborted: boolean
}
