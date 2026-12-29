import { z } from 'zod'

import type { StructuralSnapshot } from './document-context.ts'
import { ExecutionFailure } from './edit-execution.ts'
import { OrganizationFormatSchema } from './organization-contracts.ts'
import type { WordEdit } from './planning-contracts.ts'
import { boundedText, IdSchema, parseContract, unique } from './validation.ts'

const MappingSchema = z.strictObject({
  role: z.enum([
    'heading1',
    'heading2',
    'heading3',
    'heading4',
    'heading5',
    'heading6',
    'heading7',
    'heading8',
    'heading9',
    'body',
    'list',
    'table',
  ]),
  format: OrganizationFormatSchema,
})
export const StyleRecipeSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal('style_recipe'),
    id: IdSchema,
    name: boundedText(128),
    mappings: z
      .array(MappingSchema)
      .min(1)
      .refine(v => unique(v.map(m => m.role))),
  })
  .refine(v => v.mappings.every(m => (m.role === 'table') === (m.format.kind === 'table')))
export type StyleRecipe = z.infer<typeof StyleRecipeSchema>
export type OrganizationRequest =
  | { targetIds: string[]; format: unknown }
  | { recipe: unknown }
  | { moveAfter: { sourceId: string; destinationId: string } }
  | { cellText: string }
export const styleRecipes: StyleRecipe[] = ['report', 'letter'].map(id =>
  parseContract(StyleRecipeSchema, {
    schemaVersion: 1,
    kind: 'style_recipe',
    id: `style_${id}`,
    name: id === 'report' ? 'Report' : 'Letter',
    mappings: [
      ...Array.from({ length: 9 }, (_, i) => ({
        role: `heading${i + 1}`,
        format: { kind: 'paragraph', style: { kind: 'builtin', name: `Heading${i + 1}` } },
      })),
      {
        role: 'body',
        format: { kind: 'paragraph', style: { kind: 'builtin', name: id === 'report' ? 'Normal' : 'NoSpacing' } },
      },
      { role: 'list', format: { kind: 'paragraph', style: { kind: 'builtin', name: 'ListParagraph' } } },
      { role: 'table', format: { kind: 'table', style: 'TableGrid' } },
    ],
  }),
)

export function organizationEdits(snapshot: StructuralSnapshot | null, request: OrganizationRequest): WordEdit[] {
  if ('cellText' in request) return [{ kind: 'replace_cell', text: request.cellText }]
  if (!snapshot) throw new ExecutionFailure('stale_target')
  const ids = new Set(snapshot.blocks.map(block => block.targetId))
  if ('moveAfter' in request) {
    const { sourceId, destinationId } = request.moveAfter
    if (!ids.has(sourceId) || !ids.has(destinationId) || sourceId === destinationId)
      throw new ExecutionFailure('invalid_request')
    return [{ kind: 'move_paragraph', sourceId, destinationId }]
  }
  if ('targetIds' in request) {
    if (!request.targetIds.length || !unique(request.targetIds) || request.targetIds.some(id => !ids.has(id)))
      throw new ExecutionFailure('invalid_request')
    return [
      {
        kind: 'organize',
        targetIds: request.targetIds,
        format: parseContract(OrganizationFormatSchema, request.format),
      },
    ]
  }
  const recipe = parseContract(StyleRecipeSchema, request.recipe)
  const edits: WordEdit[] = []
  for (const { role, format } of recipe.mappings) {
    const targetIds = snapshot.blocks
      .filter(block => {
        const actual =
          block.type === 'table' ? 'table' : block.list ? 'list' : block.heading ? 'heading' + block.heading : 'body'
        return role === actual && block.style !== 'Caption'
      })
      .map(block => block.targetId)
    if (targetIds.length) edits.push({ kind: 'organize', targetIds, format })
  }
  return edits
}
