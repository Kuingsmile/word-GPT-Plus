import assert from 'node:assert/strict'
import { test } from 'node:test'

import { matchRevisions } from '../packages/office/src/native-revisions.ts'
import { TrackingModeSession } from '../packages/office/src/tracking-mode.ts'

function host(initial = 'Off') {
  const writes = []
  let mode = initial
  const context = {
    document: {
      load() {},
      get changeTrackingMode() {
        return mode
      },
      set changeTrackingMode(value) {
        writes.push(value)
        mode = value
      },
      protectionType: 'NoProtection',
    },
    async sync() {},
    writes,
    external(value) {
      mode = value
    },
  }
  return context
}

test('A tracking session can only restore a mode it changed, once', async () => {
  for (const initial of ['Off', 'TrackMineOnly', 'TrackAll']) {
    const context = host(initial)
    const session = new TrackingModeSession()
    session.observe(initial)
    await session.begin(context)
    assert.ok(session.active)
    await assert.rejects(session.begin(context), { code: 'unsupported' })
    assert.equal(context.document.changeTrackingMode, initial === 'Off' ? 'TrackAll' : initial)
    await session.restore(
      context,
      () => {},
      () => true,
    )
    assert.equal(session.active, false)
    assert.deepEqual(session.report, { original: initial, cleanup: initial === 'Off' ? 'restored' : 'unchanged' })
    assert.equal(context.document.changeTrackingMode, initial)
    await session.restore(
      context,
      () => {},
      () => true,
    )
    assert.deepEqual(context.writes, initial === 'Off' ? ['TrackAll', 'Off'] : [])
  }
})

test('A rejected tracking sync can still have reached Word and must be checked for cleanup', async () => {
  const context = host()
  const session = new TrackingModeSession()
  session.observe('Off')
  context.sync = async () => {
    throw new Error('Lost acknowledgement')
  }
  await assert.rejects(session.begin(context), { code: 'sync_failed' })
  assert.equal(context.document.changeTrackingMode, 'TrackAll')
  context.sync = async () => {}
  await session.restore(
    context,
    () => {},
    () => true,
  )
  assert.deepEqual(context.writes, ['TrackAll', 'Off'])
  assert.equal(session.report.cleanup, 'restored')
})

test('Tracking cleanup respects a different document, changed permission, external mode and protection', async () => {
  for (const scenario of ['identity', 'mode', 'permission', 'protected']) {
    const context = host()
    const session = new TrackingModeSession()
    session.observe('Off')
    await session.begin(context)
    if (scenario === 'mode') context.external('TrackMineOnly')
    if (scenario === 'protected') context.document.protectionType = 'AllowOnlyReading'
    const restore = () =>
      session.restore(
        context,
        () => {
          if (scenario === 'identity') throw new Error('Different document')
        },
        () => scenario !== 'permission',
      )
    if (scenario === 'mode') await restore()
    else {
      await assert.rejects(restore)
      session.failed()
    }
    assert.equal(session.report.cleanup, scenario === 'mode' ? 'external_change' : 'failed')
    assert.deepEqual(context.writes, ['TrackAll'])
  }
})

test('Native revision identities bind author, timestamp, operation and text without relying on collection order', () => {
  const added = { type: 'Added', text: 'Tues', author: 'Example', date: new Date('2026-01-01T12:00:00Z') }
  const deleted = { ...added, type: 'Deleted', text: 'Mon' }
  const expected = [added, deleted].map(revision => ({ ...revision, date: revision.date.toISOString() }))
  const revisions = matchRevisions([deleted, added], expected)
  assert.equal(revisions[0], added)
  assert.equal(revisions[1], deleted)
  for (const changed of [
    { author: 'Other' },
    { date: new Date('2026-01-01T12:00:01Z') },
    { text: 'Tue' },
    { type: 'Deleted' },
  ])
    assert.throws(() => matchRevisions([{ ...added, ...changed }, deleted], expected), { code: 'stale_target' })
  assert.throws(() => matchRevisions([added, { ...added }], [expected[0], expected[0]]), { code: 'stale_target' })
  assert.throws(() => matchRevisions([added], expected), { code: 'stale_target' })
})
