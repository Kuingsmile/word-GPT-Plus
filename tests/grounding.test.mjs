import assert from 'node:assert/strict'
import { test } from 'node:test'

import { verifyGroundedAnswer } from '../packages/core/src/document-context.ts'
import { verifyGroundedMarkdown } from '../packages/core/src/markdown.ts'
import { answer, transport, workspace } from './fixtures.mjs'

const sources = [
  { label: 'S1', source: { excerpt: "The proposal is due on May 1. Don't delay. The heading is Page 2." } },
  { label: 'S2', source: { excerpt: '请在五月一日前提交。上午九点开会。' } },
]

test('Visible evidence labels and verbatim quotes work in both languages and with Markdown formatting', () => {
  for (const text of [
    'The deadline is “May 1” [S1].',
    'As noted [S1][S2].',
    'The reviewer’s note says **“May 1”** **[S1]**.',
    "'Don't delay.' [S1]",
    '[Summary] “Page 2” [S1].',
    '[Source material](https://example.com) gives May 1 [S1].',
    '| Due | Source |\n| --- | --- |\n| May 1 | [S1] |',
    '请在「五月一日」[S2]前提交。\n\n> “上午九点开会。” [S2]',
    '“May 1” [S1] and “May 1” [S1]',
    '“May 1” [S1] '.repeat(1500),
  ])
    assert.ok(verifyGroundedMarkdown(text, sources), text.slice(0, 120))
})

test('Missing, malformed and invented sources or unverifiable quotes fail even alongside a real ID', () => {
  for (const text of [
    'Missing label',
    'Unknown [S3]',
    'Invented “May 3” [S1]',
    'Wrong source “May 1” [S2]',
    'It says “May 1” in the heading [S1]',
    'Extra “May 1” [S1] and “May 1” [S2]',
    'Unclosed “May 1 [S1]',
    'Unverified pages 2–3 [S2]',
    '见第 2 页 [S2]',
    ...['[s1]', '[S0]', '[S01]', '[S-2]', '[ S1]', '[S 1]', '[S2', '[S100]', '[S1, S2]'].map(
      label => 'Due [S1] ' + label,
    ),
  ])
    assert.equal(verifyGroundedAnswer(text, sources), false, text)
})

test('Page claims require an immediate citation whose excerpt intersects that physical page', () => {
  const paged = [
    { ...sources[0], pages: [2, 3] },
    { ...sources[1], pages: [6] },
  ]
  for (const text of ['On page 2 [S1].', 'Page 3 [S1] and page 6 [S2]', '见第 3 页 [S1]。', '“Page 2” [S1].'])
    assert.ok(verifyGroundedMarkdown(text, paged), text)
  for (const text of ['On page 1 [S1]', '见第 2 页 [S2]', 'Page 3 [S2]', 'Page 2 is here [S1]', 'pages 2–6 [S1]'])
    assert.equal(verifyGroundedMarkdown(text, paged), false, text)
  assert.equal(verifyGroundedMarkdown('Page 2 [S1]', sources), false)
})

test('A protected marker must be visible where the renderer can link it back to a source', () => {
  for (const text of [
    '[S1](https://example.com)',
    '![S1](https://example.com/image)',
    'A [link containing [S1]](https://example.com) [S1]',
    'A reference [S1]\n\n[S1]: https://example.com',
    'A code span \u0060[S1]\u0060',
    '~~~txt\n[S1]\n~~~',
    'Only part of [**S1**] is plain text.',
    'Encoded &#91;S1&#93;',
    '[S1] and [S2](https://example.com)',
  ])
    assert.equal(verifyGroundedMarkdown(text, sources), false, text)
})

test('An unverified final answer can never replace its pending turn or become history sent to a provider', async t => {
  const { pane } = await workspace(t)
  const model = transport(answer('Private, unverified “wrong” [S1]'), answer('Next turn'))
  pane.setTransport(model)
  await pane.sources.paste('Notes', sources[0].source.excerpt)
  pane.sources.choose(pane.sources.entries[0].source.id, true)
  pane.sources.allowEgress(model, true)
  await pane.send('Explain the note', 'ask')
  assert.equal(pane.chatView.error.code, 'grounding_failed')
  assert.equal(pane.chatView.contexts[0].checked, false)
  assert.doesNotMatch(JSON.stringify(pane.chatView.conversation), /Private, unverified/)
  pane.sources.clear()
  await pane.send('New topic', 'ask')
  assert.equal(pane.chatView.phase, 'completed')
  assert.doesNotMatch(JSON.stringify(model.calls[1]), /unverified|Explain the note|The proposal/)
})
