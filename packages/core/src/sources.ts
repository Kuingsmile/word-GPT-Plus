import { z } from 'zod'

import { SourceReferenceSchema } from './documents.ts'

export const ReferenceEvidenceSchema = z
  .strictObject({
    label: z.string().regex(/^S[1-9][0-9]?$/),
    source: SourceReferenceSchema,
  })
  .refine(v => v.source.origin !== 'document' && v.source.binding === undefined)
