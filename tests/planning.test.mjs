import assert from 'node:assert/strict'
import { test } from 'node:test'

import { textEdits } from '../packages/core/src/edit-planning.ts'
import { organizationEdits, styleRecipes } from '../packages/core/src/organization.ts'
import { InsertContentSchema } from '../packages/core/src/planning-contracts.ts'
import { insertContent } from '../packages/office/src/insert-content.ts'
import { pictureSegments } from '../packages/office/src/picture-paragraph.ts'
import { word, workspace } from './fixtures.mjs'

test('Text edits preserve Unicode boundaries and apply multiple replacements in reverse order', () => {
  const original = '🙂 Paris and Paris in 2026'
  const edits = textEdits(original, [
    { original: 'Paris', start: 3, text: 'London' },
    { original: '2026', text: '2027' },
    { original: ' in ', text: ' in ' },
    { original: '', start: 0, text: 'Hello ' },
  ])
  let result = original
  for (const { start, end, text } of edits) result = result.slice(0, start) + text + result.slice(end)
  assert.equal(result, 'Hello 🙂 London and Paris in 2027')
  assert.equal(edits.length, 3)
  for (const [change, code] of [
    [{ original: 'Paris', text: 'Rome' }, 'ambiguous_target'],
    [{ original: '', text: '!', start: 1 }, 'stale_target'],
    [{ original: 'wrong', text: 'right' }, 'stale_target'],
  ])
    assert.throws(() => textEdits(original, [change]), { code })
  assert.throws(
    () =>
      textEdits(original, [
        { original: '2026', text: 'year' },
        { original: '26', text: '25' },
      ]),
    { code: 'overlapping_edits' },
  )
})

test('Hundreds of edits and long paragraphs have no request or operation count budget', () => {
  const text = 'long paragraph '.repeat(6000) + '🙂'
  const changes = Array.from({ length: 600 }, (_, i) => ({ start: i * 15, original: 'long', text: 'short' }))
  assert.equal(textEdits(text, changes).length, 600)
  assert.equal(InsertContentSchema.parse({ mode: 'replace', text }).text, text)
  for (const input of [
    { mode: 'replace', text: '' },
    { mode: 'end', text: 'bad\0text' },
    { mode: 'bad', text: 'ok' },
  ])
    assert.equal(InsertContentSchema.safeParse(input).success, false)
})

test('The insertion target is the current selection, its inline end or a paragraph at either document edge', () => {
  for (const [mode, where] of Object.entries({
    replace: 'Replace',
    append: 'Start',
    before: 'Before',
    after: 'After',
    new_line: 'After',
    start: 'Start',
    end: 'End',
  })) {
    const writes = []
    const selection = {
      getRange(which) {
        assert.equal(which, 'End')
        return this
      },
      insertText(text, position) {
        writes.push(['inline', text, position])
      },
      insertParagraph(text, position) {
        writes.push(['selection', text, position])
      },
    }
    const host = {
      getSelection: () => selection,
      body: {
        insertParagraph(text, position) {
          writes.push(['document', text, position])
        },
      },
    }
    insertContent(host, { mode, text: 'Content' })
    const target = ['replace', 'append'].includes(mode)
      ? 'inline'
      : ['start', 'end'].includes(mode)
        ? 'document'
        : 'selection'
    assert.deepEqual(writes, [[target, 'Content', where]])
  }
})

test('Word picture endpoints distinguish surrounding text whether or not Range.text contains an object marker', () => {
  for (const marker of ['', '\u0001', '\ufffc']) {
    const range = text => ({
      expandTo() {
        return this
      },
      load() {
        return this
      },
      text,
    })
    const body = { text: 'left' + marker + 'right', getRange: () => range('left') }
    const picture = { getRange: () => range('right') }
    const spans = pictureSegments(body, [picture])()
    assert.deepEqual(
      spans.map(s => [s.text, s.start, s.end]),
      [
        ['left', 0, 4],
        ['right', 4 + marker.length, 9 + marker.length],
      ],
    )
  }
})

test('A style recipe addresses headings, lists, body paragraphs and tables in the full outline', () => {
  const blocks = [
    { type: 'paragraph', heading: 1 },
    { type: 'paragraph' },
    { type: 'table' },
    { type: 'paragraph', list: { level: 0 } },
  ].map((b, i) => ({ ...b, targetId: 'p_' + i }))
  const snapshot = { scope: 'document', blocks }
  const edits = organizationEdits(snapshot, { recipe: styleRecipes[0] })
  assert.equal(edits.length, 4)
  assert.deepEqual(edits.flatMap(e => e.targetIds).sort(), ['p_0', 'p_1', 'p_2', 'p_3'])
  assert.equal(edits.find(e => e.format.kind === 'table').format.style, 'TableGrid')
  assert.throws(() => organizationEdits(snapshot, { moveAfter: { sourceId: 'p_1', destinationId: 'p_1' } }), {
    code: 'invalid_request',
  })
})

test('Local outline formatting and cell edits need no conversation or provider', async t => {
  const { pane, repo } = await workspace(t)
  const port = word()
  pane.setDocumentPort(port)
  await pane.edits.readOutline()
  await pane.edits.navigate('target_1')
  await pane.edits.organize({ targetIds: ['target_1'], format: { kind: 'paragraph', leftIndent: 51 } })
  await pane.edits.organize({ cellText: 'Updated cell' })
  assert.deepEqual(
    port.writes.map(w => w.kind),
    ['organize', 'replace_cell'],
  )
  assert.equal(port.navigated[0].id, 'target_1')
  assert.equal(repo.data.conversations.length, 0)
  assert.equal(pane.edits.receipt.outcome, 'completed')
})
