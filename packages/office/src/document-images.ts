import {
  ExecutionFailure,
  imageMediaType,
  type ImagePart,
  ImagePartSchema,
  type ImageRead,
  type PicturePage,
} from '@word-gpt-plus/core'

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
  return {
    total,
    ...(offset + page.length < total ? { nextStart: start + page.length } : {}),
    pictures: page.map(({ width, height, altTextTitle, altTextDescription }, i) => ({
      index: start + i,
      width,
      height,
      altTextTitle,
      altTextDescription,
      image: inlineImage(results[i]!.value),
    })),
  }
}
