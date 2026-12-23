import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { loadTeamPrompts, supportsTeamPrompts } from '../apps/taskpane/src/team-prompts.ts'
import { decodeRecipePack, packRecipes, recipePackByteLimit, teamRecipePack } from '../packages/core/src/recipes.ts'
import { answer, transport, workspace } from './fixtures.mjs'

const example = readFileSync(new URL('../deployment/team-prompts.example.json', import.meta.url), 'utf8')

test('Team prompts are limited to self-hosted HTTPS or development loopback sites', () => {
  for (const origin of ['https://word.msq.pub', 'http://word.example.com', 'http://localhost.example.com', 'file:///'])
    assert.equal(supportsTeamPrompts(new URL(origin)), false)
  for (const origin of ['https://word.example.com', 'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]'])
    assert.equal(supportsTeamPrompts(new URL(origin)), true)
})

test('Pack discovery uses only the site session and bounds the stream even without a Content-Length', async t => {
  const signal = new AbortController().signal
  const headers = { 'Content-Type': 'application/json; charset=utf-8' }
  let response = new Response(example, { headers })
  const fetch = t.mock.method(globalThis, 'fetch', async () => response)
  globalThis.location = new URL('https://word.msq.pub')
  t.after(() => {
    delete globalThis.location
  })
  assert.equal(await loadTeamPrompts(signal), null)
  assert.equal(fetch.mock.callCount(), 0)
  globalThis.location = new URL('https://word.example.com')
  assert.deepEqual(await loadTeamPrompts(signal), decodeRecipePack(example))
  const [path, options] = fetch.mock.calls[0].arguments
  assert.equal(path, '/team-prompts.json')
  assert.equal(options.mode, 'same-origin')
  assert.equal(options.credentials, 'same-origin')
  assert.equal(options.redirect, 'error')
  assert.equal(options.cache, 'no-store')
  assert.deepEqual(options.headers, { Accept: 'application/json' })
  let cancelled = false
  response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(recipePackByteLimit))
        controller.enqueue(new Uint8Array([1]))
      },
      cancel() {
        cancelled = true
      },
    }),
    { headers },
  )
  await assert.rejects(loadTeamPrompts(signal), /recipe_pack_size/)
  assert.equal(cancelled, true)
  response = new Response(new Uint8Array([0xff]), { headers })
  await assert.rejects(loadTeamPrompts(signal), TypeError)
  response = new Response(example, { headers: { ...headers, 'Content-Length': String(recipePackByteLimit + 1) } })
  await assert.rejects(loadTeamPrompts(signal), /team_prompts_unavailable/)
})

test('Team exports preserve task identity across edits, omit private metadata and enforce the pack limits', () => {
  const tasks = decodeRecipePack(example).recipes.map(r => ({
    ...r,
    id: 'recipe_' + r.id,
    sourceId: 'private',
    basedOn: { id: 'private' },
  }))
  const first = teamRecipePack(tasks, 'Team', 1)
  assert.doesNotMatch(JSON.stringify(first), /private|basedOn|sourceId/)
  const edited = { ...tasks[0], name: 'New title', revision: 2 }
  const second = teamRecipePack([tasks[1], edited], 'Team', 2)
  assert.equal(second.recipes[1].id, first.recipes[0].id)
  assert.equal(second.recipes[1].revision, 2)
  assert.throws(() => teamRecipePack([], 'Team', 1))
  assert.throws(() => teamRecipePack([tasks[0], edited], 'Team', 1))
  const many = Array.from({ length: 25 }, (_, i) => ({ ...edited, id: 'task_' + i }))
  assert.throws(() => teamRecipePack(many, 'Team', 1))
  assert.throws(() =>
    teamRecipePack(
      many.slice(0, 10).map(r => ({ ...r, systemPrompt: 'a'.repeat(16384) })),
      'Team',
      1,
    ),
  )
})

test('A team prompt can coexist with the same local pack and stays scoped to the active chat', async t => {
  const { repo, pane } = await workspace(t)
  const pack = decodeRecipePack(example)
  await repo.installRecipePack(pack, null)
  const local = repo.recipes.find(r => r.provenance.origin === 'manual_pack')
  await repo.patchPreferences({ defaultRecipeId: local.id })
  const [shared] = packRecipes(pack, null)
  assert.notEqual(shared.id, local.id)
  const before = repo.exportData()
  const configured = pane.tasks.choose(shared, ['Acme'])
  assert.equal(configured.userPrompt, 'Which deadlines apply to Acme?')
  assert.equal(repo.exportData(), before)
  assert.equal(repo.selectedRecipe.id, local.id)
  assert.equal(pane.tasks.current.provenance.origin, 'team_pack')
  const provider = transport(answer())
  pane.setTransport(provider)
  await pane.send(configured.userPrompt, 'ask')
  assert.match(provider.calls[0].conversation.instructions, /List deadlines for Acme/)
  assert.doesNotMatch(JSON.stringify(provider.calls), /short email/)
  assert.equal(pane.requestRecipe.provenance.version, 1)
  await pane.newChat()
  assert.equal(pane.tasks.current.id, local.id)
  await repo.removeRecipePack(repo.data.recipePacks[0].id, 1)
  assert.throws(() => pane.tasks.choose(local, ['Acme']), /recipe_conflict/)
})
