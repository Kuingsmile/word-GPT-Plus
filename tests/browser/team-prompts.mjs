import assert from 'node:assert/strict'
import { test } from 'node:test'

import { audit, button, connect, label, mockChat, openPane, screenshot } from './support.mjs'

async function openTasks(page) {
  await button(page, 'Add references and tools').click()
  await button(page, 'Writing tasks').click()
  await label(page, 'Library task').waitFor()
}

test('An author can publish a selection of tasks for another profile to review and use', async t => {
  const author = await openPane(t)
  await button(author, 'Preferences').click()
  await button(author, 'Tasks').click()
  for (const name of ['Find deadlines', 'Follow up', 'Personal only']) {
    await button(author, 'Create task').click()
    assert.deepEqual(await label(author, 'Suggested workflow').locator('option').allTextContents(), ['Ask', 'Agent'])
    await label(author, 'Task name').fill(name)
    await label(author, 'Task instructions').fill(name + ' for {{party}}.')
    await label(author, 'Task prompt').fill('Review the notes for {{party}}.')
    await button(author, 'Add parameter').click()
    await label(author, 'Parameter ID 1').fill('party')
    await label(author, 'Parameter label 1').fill('Party')
    await label(author, 'Parameter value 1').fill('the supplier')
    await button(author, 'Save task').click()
    await button(author, 'Save task').waitFor({ state: 'hidden' })
  }
  await author.getByText('Export team prompts', { exact: true }).click()
  await label(author, 'Team name').fill('Review group')
  const downloadButton = button(author, 'Download team-prompts.json')
  assert.ok(await downloadButton.isDisabled())
  await label(author, 'Find deadlines · r1').check()
  await label(author, 'Follow up · r1').check()
  const download = author.waitForEvent('download')
  await downloadButton.click()
  const file = await download
  assert.equal(file.suggestedFilename(), 'team-prompts.json')
  const stream = await file.createReadStream()
  let json = ''
  for await (const chunk of stream) json += chunk.toString()
  assert.doesNotMatch(json, /Personal only/)
  const pack = JSON.parse(json)
  assert.equal(pack.recipes.length, 2)

  const member = await openPane(t, 320, 660)
  const loads = []
  await member.route('**/team-prompts.json', route => {
    loads.push(route.request())
    return route.fulfill({ json: pack })
  })
  await connect(member)
  const calls = await mockChat(member, ['Review complete'])
  await label(member, 'Message').fill('Private notes')
  assert.equal(loads.length, 0)
  await openTasks(member)
  await label(member, 'Show only team prompts (2)').check()
  assert.equal(loads.length, 1)
  assert.equal(loads[0].method(), 'GET')
  assert.equal(loads[0].postData(), null)
  assert.equal(loads[0].url(), new URL('/team-prompts.json', member.url()).href)
  assert.equal(loads[0].headers().authorization, undefined)
  assert.equal(await label(member, 'Library task').locator('option').count(), 2)
  await member.getByText('Team prompts · v1 · Review group · r1').waitFor()
  await label(member, 'Party').fill('Acme')
  await member.getByText('Find deadlines for Acme.', { exact: true }).waitFor()
  await screenshot(member, 'team-prompts')
  await audit(member)
  await button(member, 'Use task').click()
  assert.equal(await label(member, 'Message').inputValue(), 'Private notes')
  assert.equal(calls.length, 0)

  // Reopening fetches the new version, but cancelling keeps the selected version and parameters.
  pack.version = 2
  pack.recipes[0].revision = 2
  pack.recipes[0].systemPrompt = 'Revised instructions for {{party}}.'
  await button(member, 'Team v1 · Find deadlines').click()
  await member.getByText('Revised instructions for the supplier.', { exact: true }).waitFor()
  await button(member, 'Cancel').click()
  await button(member, 'Send message').click()
  await member.getByText('Review complete', { exact: true }).first().waitFor()
  assert.match(JSON.stringify(calls[0]), /Find deadlines for Acme/)
  assert.doesNotMatch(JSON.stringify(calls[0]), /Revised instructions|Follow up/)
  await button(member, 'Team v1 · Find deadlines').click()
  await member.getByText('Revised instructions for the supplier.', { exact: true }).waitFor()
  await button(member, 'Use task').click()
  await button(member, 'Team v2 · Find deadlines').waitFor()
  assert.equal(loads.length, 3)
  assert.equal(calls.length, 1)
  pack.recipes.shift()
  pack.version++
  await button(member, 'Team v2 · Find deadlines').click()
  await member.getByText(/The site no longer lists your current prompt/).waitFor()
  assert.equal(await member.getByRole('option', { name: /Find deadlines/ }).count(), 0)
  await button(member, 'Cancel').click()
  await button(member, 'Team v2 · Find deadlines').waitFor()
  await button(member, 'New chat').click()
  await button(member, 'Summarize text').waitFor()
  assert.equal(await member.getByTestId('selected-task').count(), 0)
})

test('Missing, invalid or inaccessible team packs leave the local task picker usable', async t => {
  const page = await openPane(t)
  for (const response of [
    { status: 404 },
    { status: 403 },
    { json: { kind: 'recipe_pack', recipes: [] } },
    { contentType: 'text/html', body: '<html>Sign in</html>' },
    { status: 302, headers: { location: 'https://outside.example/team-prompts.json' } },
  ]) {
    await page.route('**/team-prompts.json', route => route.fulfill(response), { times: 1 })
    await openTasks(page)
    await page.getByText('Checking for team prompts…').waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(/Could not load team prompts/).count(), response.status === 404 ? 0 : 1)
    assert.equal(await page.getByText(/Show only team prompts/).count(), 0)
    await label(page, 'Library task').selectOption('builtin_summary')
    assert.ok(await button(page, 'Use task').isEnabled())
    await button(page, 'Cancel').click()
  }
})
