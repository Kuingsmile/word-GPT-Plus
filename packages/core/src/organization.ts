import { z } from 'zod'

import {
  type EditSuggestion,
  PlanningFailure,
  type PlanningHash,
  type PlanningSnapshot,
  proposalFromSuggestions,
} from './edit-planning.ts'
import { OrganizationFormatSchema } from './organization-contracts.ts'
import type { Cancellation } from './ports.ts'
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
      .max(12)
      .refine(v => unique(v.map(m => m.role))),
  })
  .refine(v => v.mappings.every(m => (m.role === 'table') === (m.format.kind === 'table')))
export type StyleRecipe = z.infer<typeof StyleRecipeSchema>
export type OrganizationRequest =
  | { targetIds: string[]; format: unknown }
  | { recipe: unknown }
  | { storyTargetId: string; text: string }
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
/** Pure local preview for user and Agent actions. Does not call a model or persist an executable recipe. */
export async function planOrganization(
  snapshot: PlanningSnapshot,
  request: OrganizationRequest,
  identity: { id: string; conversationId: string; runId: string; createdAt: string },
  hash: PlanningHash,
  signal?: Cancellation,
) {
  const changes: EditSuggestion[] = []
  if ('moveAfter' in request || 'cellText' in request) {
    const move = 'moveAfter' in request ? request.moveAfter : null
    const target = move ? snapshot.targets.find(t => t.reference.id === move.sourceId) : snapshot.targets[0]
    const destination = move && snapshot.targets.find(t => t.reference.id === move.destinationId)
    if (!target || (move && !destination)) throw new PlanningFailure('proposal_stale')
    const source = {
      targetId: target.reference.id,
      start: 0,
      end: target.reference.end,
      original: target.reference.expectedText,
      rationale: '',
    }
    return await proposalFromSuggestions(
      {
        intent: destination ? 'Move paragraph' : 'Edit table cell',
        changes: [
          destination
            ? {
                ...source,
                operation: 'move_paragraph',
                destinationId: destination.reference.id,
                sourceIds: [target.source.id, destination.source.id],
              }
            : {
                ...source,
                operation: 'replace_cell',
                text: 'cellText' in request ? request.cellText : '',
                sourceIds: [target.source.id],
              },
        ],
      },
      snapshot,
      identity,
      hash,
      signal,
    )
  }
  if ('storyTargetId' in request) {
    const target = snapshot.targets.find(t => t.reference.id === request.storyTargetId)
    if (
      !target ||
      !['header', 'footer'].includes(snapshot.evidence.scope.mode) ||
      target.contentSupport !== 'plain_text'
    )
      throw new PlanningFailure('proposal_unsupported')
    return await proposalFromSuggestions(
      {
        intent: 'Header/footer text',
        changes: [
          {
            operation: 'replace_text',
            targetId: target.reference.id,
            start: 0,
            end: target.reference.end,
            original: target.reference.expectedText,
            text: request.text,
            rationale: 'Header/footer text',
            sourceIds: [target.source.id],
          },
        ],
      },
      snapshot,
      identity,
      hash,
      signal,
    )
  }
  const explicitFormat = 'format' in request ? parseContract(OrganizationFormatSchema, request.format) : null
  const recipe = 'recipe' in request ? parseContract(StyleRecipeSchema, request.recipe) : null
  if (
    !recipe &&
    'targetIds' in request &&
    (!request.targetIds.length ||
      !unique(request.targetIds) ||
      request.targetIds.some(id => !snapshot.targets.some(t => t.reference.id === id)))
  )
    throw new PlanningFailure('proposal_invalid')
  for (const target of snapshot.targets) {
    if ('targetIds' in request && !request.targetIds.includes(target.reference.id)) continue
    const block = snapshot.evidence.blocks.find(b => b.id === target.reference.blockId)!
    const role =
      block.type === 'table' ? 'table' : block.list ? 'list' : block.heading ? `heading${block.heading}` : 'body'
    const format = recipe ? recipe.mappings.find(m => m.role === role)?.format : explicitFormat
    if (!format) continue
    // Captions are a distinct authored role. A body recipe never silently restyles them.
    if (recipe && target.organization?.style.name === 'Caption') continue
    changes.push({
      operation: 'organize',
      targetId: target.reference.id,
      start: 0,
      end: target.reference.end,
      original: target.reference.expectedText,
      sourceIds: [target.source.id],
      rationale: recipe?.name ?? 'Organization',
      format,
    })
  }
  return await proposalFromSuggestions(
    { intent: recipe?.name ?? 'Organization', changes },
    snapshot,
    identity,
    hash,
    signal,
  )
}
