import {
  type Cancellation,
  ContextFailure,
  ExecutionFailure,
  imageMediaType,
  type ImagePart,
  ImagePartSchema,
  type ImageRead,
  type PicturePage,
} from '@word-gpt-plus/core'

import { prepareImage } from './images.ts'

function inlineImage(value: string): ImagePart | undefined {
  if (!value) return
  const data = value.replace(/^data:image\/[\w.+-]+;base64,/i, '').replace(/\s/g, '')
  try {
    // Decode just the signature. Unsupported Word pictures still contribute their metadata.
    const mediaType = imageMediaType(atob(data.slice(0, 16)))
    if (!mediaType) return
    return ImagePartSchema.safeParse({ type: 'image', mediaType, data }).data
  } catch {
    return
  }
}

/** Queue all image reads in the page together. No client objects escape the Word batch. */
export async function readInlinePictures(
  range: Word.Range | Word.Body,
  { start = 1, limit = 4 }: ImageRead,
  sync: () => Promise<void>,
  signal?: Cancellation,
): Promise<PicturePage> {
  const collection = range.inlinePictures
  if (!collection?.load) throw new ExecutionFailure('unsupported')
  collection.load('width,height,altTextTitle,altTextDescription')
  await sync()
  const total = collection.items.length
  const offset = start - 1
  const page = collection.items.slice(offset, offset + limit)
  const results = page.map(picture => {
    if (typeof picture.getBase64ImageSrc !== 'function') throw new ExecutionFailure('unsupported')
    return picture.getBase64ImageSrc()
  })
  if (results.length) await sync()
  // Decode just one bitmap at a time. Word's layout dimensions stay in the metadata.
  const pictures: PicturePage['pictures'] = []
  for (const [i, { width, height, altTextTitle, altTextDescription }] of page.entries()) {
    const original = inlineImage(results[i]!.value)
    const image = original && (await prepareImage(original.mediaType, original.data, signal))
    if (signal?.aborted) throw new ContextFailure('cancelled')
    pictures.push({ index: start + i, width, height, altTextTitle, altTextDescription, image })
  }
  return {
    total,
    ...(offset + page.length < total ? { nextStart: start + page.length } : {}),
    pictures,
  }
}
