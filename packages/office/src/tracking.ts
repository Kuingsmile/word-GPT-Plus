import type { EditOptions } from '@word-gpt-plus/core'

import { safeOfficeFailure } from './errors.ts'

type TrackingMode = Word.Document['changeTrackingMode']

// Run setup and cleanup as independent batches on the same serialized document queue.
// A failed edit context must never be synced a second time just to reset tracking.
export async function withTracking<T>(
  supported: boolean,
  options: EditOptions | undefined,
  write: () => Promise<T>,
): Promise<T> {
  if (!options?.trackChanges) return write()
  if (!supported) {
    options.notice('unsupported')
    return write()
  }
  let original: TrackingMode | undefined
  try {
    try {
      await Word.run(async context => {
        const host = context.document
        if (!('changeTrackingMode' in host)) {
          options.notice('unsupported')
          return
        }
        host.load('changeTrackingMode')
        await context.sync()
        const mode = host.changeTrackingMode
        if (mode === 'TrackAll') return
        if (mode !== 'Off' && mode !== 'TrackMineOnly') {
          options.notice('unsupported')
          return
        }
        original = mode
        host.changeTrackingMode = 'TrackAll'
        await context.sync()
      })
    } catch (error) {
      if (safeOfficeFailure(error).code !== 'unsupported_api') throw error
      options.notice('unsupported')
    }
    return await write()
  } finally {
    if (original) {
      const previous = original
      try {
        await Word.run(async context => {
          const host = context.document
          host.load('changeTrackingMode')
          await context.sync()
          if (host.changeTrackingMode === 'TrackAll') {
            host.changeTrackingMode = previous
            await context.sync()
          } else if (host.changeTrackingMode !== previous) options.notice('external_change')
        })
      } catch {
        // Do not mark a successful write as failed or suggest retrying it.
        options.notice('restore_failed')
      }
    }
  }
}
