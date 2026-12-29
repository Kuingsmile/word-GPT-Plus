import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readImage } from '../apps/taskpane/src/reference-file.ts'
import { readInlinePictures } from '../packages/office/src/document-images.ts'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
)
const original = { type: 'image', mediaType: 'image/png', data: png.toString('base64') }
const compressed = { type: 'image', mediaType: 'image/jpeg', data: '/9j/AA==' }
const threshold = 1.5 * 1024 * 1024
const file = (bytes = png) => new File([bytes], 'picture.png', { type: 'image/png' })
const read = (input = file()) => readImage(input, new AbortController().signal)

function wordPictures(count = 1, signal) {
  const items = Array.from({ length: count }, () => ({
    width: 128,
    height: 96,
    altTextTitle: 'Chart',
    altTextDescription: 'Quarterly revenue',
    getBase64ImageSrc: () => ({ value: 'data:image/png;base64,' + original.data }),
  }))
  return readInlinePictures({ inlinePictures: { items, load() {} } }, {}, async () => {}, signal)
}

function canvas(t, width, height) {
  const { createImageBitmap, OffscreenCanvas } = globalThis
  t.after(() => {
    Object.assign(globalThis, { createImageBitmap, OffscreenCanvas })
  })
  const calls = { closed: 0, draws: [], qualities: [], sources: [] }
  globalThis.createImageBitmap = async blob => {
    calls.sources.push(blob.size)
    return { width, height, close: () => calls.closed++ }
  }
  globalThis.OffscreenCanvas = class {
    getContext() {
      return {
        fillRect() {},
        drawImage: (_bitmap, ...args) => calls.draws.push(args),
      }
    }
    async convertToBlob({ type, quality }) {
      calls.qualities.push(quality)
      return new Blob([Buffer.from(compressed.data, 'base64')], { type })
    }
  }
  return calls
}

test('Both image readers preserve original bytes without bitmap, canvas or FileReader APIs', async () => {
  assert.deepEqual(await read(), original)
  assert.deepEqual((await wordPictures()).pictures[0].image, original)
  await assert.rejects(read(file('invalid')), /unsupported_image/)
})

test('Images exactly at both thresholds stay byte-identical and release the bitmap without drawing', async t => {
  const calls = canvas(t, 1568, 900)
  const bytes = Buffer.alloc(threshold)
  png.copy(bytes)
  assert.deepEqual(await read(file(bytes)), { ...original, data: bytes.toString('base64') })
  assert.deepEqual((await wordPictures()).pictures[0].image, original)
  assert.deepEqual(calls.draws, [])
  assert.deepEqual(calls.qualities, [])
  assert.equal(calls.closed, 2)
})

test('Large byte size alone triggers JPEG compression without upscaling and retries a large encoding', async t => {
  const calls = canvas(t, 320, 180)
  const bytes = Buffer.alloc(threshold + 1)
  png.copy(bytes)
  const convert = globalThis.OffscreenCanvas.prototype.convertToBlob
  globalThis.OffscreenCanvas.prototype.convertToBlob = async options => {
    const result = await convert(options)
    return calls.qualities.length === 1 ? new Blob([Buffer.alloc(4 * 1024 * 1024 + 1)], options) : result
  }
  assert.deepEqual(await read(file(bytes)), compressed)
  assert.deepEqual(calls.draws, [[0, 0, 320, 180]])
  assert.equal(calls.qualities.length, 2)
  assert.ok(calls.qualities[1] < calls.qualities[0])
  assert.equal(calls.closed, 1)
})

test('Tall attachments and Word images scale proportionally and retain the original Word layout metadata', async t => {
  const calls = canvas(t, 1000, 4000)
  assert.deepEqual(await read(), compressed)
  const { pictures } = await wordPictures(2)
  assert.deepEqual(
    pictures.map(p => [p.index, p.width, p.height, p.altTextTitle, p.image]),
    [
      [1, 128, 96, 'Chart', compressed],
      [2, 128, 96, 'Chart', compressed],
    ],
  )
  assert.deepEqual(calls.sources, Array(3).fill(png.length))
  assert.deepEqual(calls.draws, Array(3).fill([0, 0, 392, 1568]))
  assert.equal(calls.closed, 3)
})

test('Unavailable canvas, decode errors and failed JPEG encodes keep the input and close decoded bitmaps', async t => {
  const calls = canvas(t, 4096, 1)
  globalThis.OffscreenCanvas.prototype.convertToBlob = async () => {
    throw new Error('encoder failed')
  }
  assert.deepEqual(await read(), original)
  assert.deepEqual(calls.draws, [[0, 0, 1568, 1]])
  assert.equal(calls.closed, 1)
  globalThis.OffscreenCanvas.prototype.getContext = () => null
  assert.deepEqual((await wordPictures()).pictures[0].image, original)
  assert.equal(calls.closed, 2)
  globalThis.createImageBitmap = async () => {
    throw new Error('decoder failed')
  }
  assert.deepEqual(await read(), original)
  assert.deepEqual((await wordPictures()).pictures[0].image, original)
  globalThis.OffscreenCanvas = undefined
  assert.deepEqual(await read(), original)
})

test('Cancellation while decoding releases the bitmap and prevents later images in a Word batch', async t => {
  const calls = canvas(t, 4096, 2048)
  const decode = globalThis.createImageBitmap
  for (const word of [false, true]) {
    const controller = new AbortController()
    globalThis.createImageBitmap = blob => {
      controller.abort()
      return decode(blob)
    }
    if (word) await assert.rejects(wordPictures(3, controller.signal), { code: 'cancelled' })
    else await assert.rejects(readImage(file(), controller.signal), { name: 'AbortError' })
  }
  assert.equal(calls.closed, 2)
  assert.equal(calls.sources.length, 2)
  assert.deepEqual(calls.draws, [])
  assert.deepEqual(calls.qualities, [])
})
