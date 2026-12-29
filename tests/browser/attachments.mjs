import assert from 'node:assert/strict'
import { test } from 'node:test'

import { strToU8, zipSync } from 'fflate'

import { audit, button, connect, label, mockChat, openPane, openWord, screenshot, send } from './support.mjs'

// A small, local PDF with a real page, content stream, font and xref table.
function samplePdf() {
  const stream = 'BT /F1 16 Tf 40 120 Td (Extracted from PDF) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ]
  let data = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  for (const [i, object] of objects.entries()) {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n ')
    data += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }
  const xref = data.length
  data +=
    'xref\n0 ' +
    offsets.length +
    '\n' +
    offsets.join('\n') +
    '\ntrailer\n<< /Size ' +
    offsets.length +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n'
  return Buffer.from(data)
}

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
async function files(page, method, entries) {
  const transfer = await page.evaluateHandle(rows => {
    const data = new globalThis.DataTransfer()
    for (const [name, type, base64] of rows) {
      const bytes = Uint8Array.from(globalThis.atob(base64), s => s.charCodeAt(0))
      data.items.add(new globalThis.File([bytes], name, { type }))
    }
    return data
  }, entries)
  try {
    const input = label(page, 'Message')
    if (method === 'paste') {
      const cancelled = await input.evaluate(
        (el, data) =>
          !el.dispatchEvent(
            new globalThis.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
          ),
        transfer,
      )
      assert.equal(cancelled, true)
    } else {
      await input.dispatchEvent('dragover', { dataTransfer: transfer })
      await page.getByText('Drop files or images to attach').waitFor()
      await input.dispatchEvent('drop', { dataTransfer: transfer })
    }
  } finally {
    await transfer.dispose()
  }
}

test('Drag and drop uses local PDF and DOCX readers, text files and vision, with no eager PDF download or image replay', async t => {
  const page = await openPane(t, 350, 700)
  const pdfRequests = []
  page.on('request', request => {
    if (/\/pdf[.-]/.test(new URL(request.url()).pathname)) pdfRequests.push(request.url())
  })
  await connect(page)
  const requests = await mockChat(page, ['All five files', 'Now text only'])
  await label(page, 'Message').fill('What do these contain?')
  const docx = zipSync({
    'word/document.xml': strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Office reference</w:t></w:r></w:p></w:body></w:document>',
    ),
  })
  const base64 = value => Buffer.from(value).toString('base64')
  await files(page, 'drop', [
    ['notes.txt', 'text/plain', base64('Plain reference')],
    ['summary.md', 'text/markdown', base64('# Markdown reference')],
    ['memo.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', base64(docx)],
    ['sketch.png', 'image/png', png],
  ])
  await button(page, 'References · 4 selected').waitFor()
  const chips = page.locator('.attachment-chip')
  assert.equal(await chips.count(), 4)
  assert.equal(await chips.locator('img').getAttribute('src'), 'data:image/png;base64,' + png)
  await screenshot(page, 'attachment-chips')
  assert.equal(pdfRequests.length, 0)
  assert.ok(await button(page, 'Send message').isDisabled())
  const warning = page.getByText('Choose a model with vision or deselect the images before sending.')
  await warning.waitFor()
  await files(page, 'drop', [['report.pdf', 'application/pdf', base64(samplePdf())]])
  await button(page, 'References · 5 selected').click()
  assert.ok(pdfRequests.some(url => url.includes('/pdf-')))
  assert.ok(pdfRequests.some(url => url.includes('pdf.worker')))
  assert.ok(pdfRequests.every(url => new URL(url).origin === new URL(page.url()).origin))
  await page.getByTestId('reference-preview').last().locator('summary').click()
  assert.match(await page.getByTestId('reference-preview').last().locator('pre').innerText(), /Extracted from PDF/)
  assert.ok(
    await page
      .getByTestId('reference-preview')
      .last()
      .locator('pre')
      .evaluate(el => {
        const tray = el.closest('.tool-tray-body').getBoundingClientRect()
        const rect = el.getBoundingClientRect()
        return rect.top >= tray.top && rect.bottom <= tray.bottom + 1
      }),
  )
  assert.equal(await page.locator('.image-preview').evaluate(el => el.naturalWidth), 1)
  assert.equal(requests.length, 0)
  assert.ok(
    await warning.evaluate(el => {
      const dock = el.closest('.dock-panels').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      return rect.top >= dock.top && rect.bottom <= dock.bottom
    }),
  )
  await screenshot(page, 'pdf-and-images')
  await button(page, 'Close').click()
  await button(page, 'Connection').click()
  await page.getByText('Model options', { exact: true }).click()
  await label(page, 'This model supports images (vision)').check()
  await button(page, 'Save and use model').click()
  await button(page, 'Send message').click()
  await button(page, 'Copy response').waitFor()
  const parts = requests[0].messages.at(-1).content
  assert.deepEqual(
    parts.map(part => part.type),
    ['text', 'image_url'],
  )
  assert.equal(parts[1].image_url.url, 'data:image/png;base64,' + png)
  assert.match(
    parts[0].text,
    /Plain reference[\s\S]*Markdown reference[\s\S]*Office reference[\s\S]*\[S4\] report.pdf\nExtracted from PDF/,
  )
  await button(page, 'References · 4 selected').waitFor()
  assert.equal(await chips.locator('img').count(), 0)
  await button(page, 'Remove reference · notes.txt').press('Enter')
  assert.ok(
    await button(page, 'Remove reference · summary.md').evaluate(el => el === globalThis.document.activeElement),
  )
  await button(page, 'Remove reference · memo.docx').click()
  await button(page, 'Connection').click()
  await page.getByText('Model options', { exact: true }).click()
  await label(page, 'This model supports images (vision)').uncheck()
  await button(page, 'Save and use model').click()
  await label(page, 'Switch model').waitFor()
  await send(page, 'Check again')
  assert.doesNotMatch(JSON.stringify(requests[1]), /image_url|Plain reference|Office reference/)
  assert.match(requests[1].messages.at(-1).content, /Markdown reference[\s\S]+Extracted from PDF/)
  await audit(page)
})

test('Pasted and inline Word pictures send proportional JPEGs with either browser canvas implementation', async t => {
  const page = await openWord(t)
  await connect(page)
  await button(page, 'Connection').click()
  await page.getByText('Model options', { exact: true }).click()
  await label(page, 'This model supports images (vision)').check()
  await button(page, 'Save and use model').click()
  await label(page, 'Include current document').uncheck()
  await button(page, 'Agent').click()
  const wide = await page.evaluate(() => {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = 3136
    canvas.height = 784
    canvas.getContext('2d').fillRect(0, 0, 1568, 784)
    globalThis.wordTest.text = 'Chart\uFFFC'
    globalThis.wordTest.pictureData = canvas.toDataURL()
    return globalThis.wordTest.pictureData.split(',')[1]
  })
  assert.ok(Buffer.byteLength(wide, 'base64') < 1.5 * 1024 * 1024)
  await files(page, 'paste', [['wide.png', 'image/png', wide]])
  const preview = await page.locator('.attachment-chip img').getAttribute('src')
  assert.match(preview, /^data:image\/jpeg;base64,\/9j\//)
  await page.evaluate(() => {
    // Force the Word tool to use a regular HTML canvas in the same browser.
    globalThis.OffscreenCanvas = undefined
  })
  const requests = await mockChat(page, [
    { tools: [{ id: 'read_chart', name: 'read_images', args: {} }] },
    'The same diagram.',
  ])
  await send(page, 'Compare the attachment and the document picture')
  assert.equal(requests[0].messages.at(-1).content[1].image_url.url, preview)
  const [metadata, evidence] = requests[1].messages.slice(-2)
  const picture = JSON.parse(metadata.content).result.images[0]
  assert.deepEqual([picture.width, picture.height, picture.mediaType], [128, 96, 'image/jpeg'])
  for (const url of [preview, evidence.content[1].image_url.url]) {
    assert.match(url, /^data:image\/jpeg;base64,\/9j\//)
    assert.ok(Buffer.byteLength(url.split(',')[1], 'base64') <= 1.5 * 1024 * 1024)
    const [width, height, ink, background] = await page.evaluate(async src => {
      const image = new globalThis.Image()
      image.src = src
      await image.decode()
      const context = globalThis.document.createElement('canvas').getContext('2d')
      context.drawImage(image, 0, 0, 2, 1)
      const pixels = context.getImageData(0, 0, 2, 1).data
      return [image.naturalWidth, image.naturalHeight, pixels[0], pixels[4]]
    }, url)
    assert.deepEqual([width, height], [1568, 392])
    assert.ok(ink < 10 && background > 245, 'Black lines remain visible on a white background')
  }
  await page.evaluate(() => {
    globalThis.createImageBitmap = undefined
  })
  await files(page, 'drop', [['fallback.png', 'image/png', wide]])
  assert.equal(await page.locator('.attachment-chip img').getAttribute('src'), 'data:image/png;base64,' + wide)
})

test('Picking a large PNG below the dimension limit compresses it without enlarging it', async t => {
  const page = await openPane(t)
  await connect(page)
  await button(page, 'Add references and tools').click()
  await button(page, 'References').click()
  const picker = page.getByTestId('source-panel').locator('[type=file]')
  const size = await picker.evaluate(async input => {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 768
    const context = canvas.getContext('2d')
    const pixels = context.createImageData(canvas.width, canvas.height)
    for (let i = 0; i < pixels.data.length; i += 65536)
      globalThis.crypto.getRandomValues(pixels.data.subarray(i, i + 65536))
    context.putImageData(pixels, 0, 0)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    const data = new globalThis.DataTransfer()
    data.items.add(new globalThis.File([blob], 'noisy.png', { type: blob.type }))
    input.files = data.files
    input.dispatchEvent(new globalThis.Event('change', { bubbles: true }))
    return blob.size
  })
  assert.ok(size > 1.5 * 1024 * 1024)
  const preview = await page.locator('.image-preview').evaluate(async img => {
    await img.decode()
    return [img.naturalWidth, img.naturalHeight, img.src.split(',')[0], globalThis.atob(img.src.split(',')[1]).length]
  })
  assert.deepEqual(preview.slice(0, 3), [1024, 768, 'data:image/jpeg;base64'])
  assert.ok(preview[3] < 1.5 * 1024 * 1024)
})

test('Chinese attachment controls and the inline editor stay keyboard accessible in narrow dark and contrast panes', async t => {
  const page = await openPane(t, 300, 660)
  await connect(page)
  const requests = await mockChat(page, ['初稿', '修改完成', '新回答'])
  await send(page, '校对文稿')
  const name = '截图'.repeat(30) + '.png'
  await files(page, 'paste', [[name, 'image/png', png]])
  await button(page, 'References · 1 selected').waitFor()
  await button(page, 'Preferences').click()
  await label(page, 'Appearance').selectOption('dark')
  await label(page, 'Display language').selectOption('zh-cn')
  await button(page, '返回对话').click()
  const edit = button(page, '编辑并重新发送')
  const regenerate = button(page, '重新生成')
  assert.ok(await edit.isDisabled())
  assert.ok(await regenerate.isDisabled())
  assert.ok(await page.locator('.attachment-chips').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  const remove = button(page, '移除参考资料 · ' + name)
  await remove.focus()
  await screenshot(page, 'chips-zh-dark')
  await audit(page)
  await remove.press('Space')
  assert.ok(await label(page, '消息').evaluate(el => el === globalThis.document.activeElement))
  await button(page, '偏好设置').click()
  await label(page, '外观').selectOption('contrast')
  await button(page, '返回对话').click()
  await edit.press('Enter')
  const editor = label(page, '编辑消息')
  await editor.fill('核对文稿')
  await editor.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
  assert.equal(requests.length, 1)
  await screenshot(page, 'editor-zh-contrast')
  await audit(page)
  await button(page, '重新发送').press('Enter')
  await page.getByText('修改完成', { exact: true }).waitFor()
  await regenerate.press('Enter')
  await page.getByText('新回答', { exact: true }).waitFor()
  assert.equal(requests.length, 3)
  for (const request of requests.slice(1)) assert.equal(request.messages.at(-1).content, '核对文稿')
})

test('Pasting an image preserves the draft, and invalid images and scanned PDFs leave earlier references intact', async t => {
  const page = await openWord(t)
  await connect(page)
  await label(page, 'Message').fill('Unsent notes')
  await files(page, 'paste', [['image.png', 'image/png', png]])
  await button(page, 'Remove reference · image.png').press('Enter')
  assert.ok(await label(page, 'Message').evaluate(el => el === globalThis.document.activeElement))
  assert.ok(await button(page, 'Send message').isEnabled())
  await files(page, 'paste', [['image.png', 'image/png', png]])
  await button(page, 'References · 1 selected').click()
  assert.equal(await label(page, 'Message').inputValue(), 'Unsent notes')
  assert.equal(await page.locator('.image-preview').getAttribute('src'), 'data:image/png;base64,' + png)
  const picker = page.getByTestId('source-panel').locator('[type=file]')
  await picker.setInputFiles({ name: 'spoofed.png', mimeType: 'image/png', buffer: Buffer.from('not an image') })
  await page.getByText(/Could not read a file/).waitFor()
  await picker.setInputFiles({
    name: 'empty.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(samplePdf().toString().replace('Extracted from PDF', ' '.repeat(18))),
  })
  await page.getByText(/No readable PDF text/).waitFor()
  assert.equal(await page.getByTestId('reference-preview').count(), 1)
  await label(page, 'Include reference · image.png').uncheck()
  await button(page, 'Close').click()
  assert.ok(await button(page, 'Send message').isEnabled())
  assert.equal(await label(page, 'Message').inputValue(), 'Unsent notes')
})
