import {
  ContextFailure,
  type ContextResolver,
  type ContextScope,
  type ConversationTransport,
  type EditPlan,
  PlanningFailure,
  type PlanningSnapshot,
  type Settings,
  type StructuralSnapshot,
  utf8Bytes,
} from '@word-gpt-plus/core'

import { acquireDocument, proposalIdentity, type ReadPort, type Workflow } from './document-pipeline.ts'
import type { SourceSelection } from './source-selection.ts'

interface DocumentRequest {
  conversationId: string
  language: Settings['language']
  workflow: Exclude<Workflow, 'agent'>
  text: string
  scope: ContextScope | null
  preview: Pick<StructuralSnapshot, 'version' | 'story'> | null
  port: ReadPort | null
  sources: SourceSelection
  destination: ConversationTransport
  authorized(): boolean
  observed(snapshot: StructuralSnapshot): void
  publish(plan: EditPlan, snapshot: PlanningSnapshot): void
}

// Each attempt reacquires live Word targets. A local preview constrains the excerpts that may leave the pane.
export function documentResolver(request: DocumentRequest): ContextResolver | undefined {
  const { scope, destination, port, sources, workflow, text, preview } = request
  const hasReferences = sources.selected.length > 0
  if (scope?.strategy === 'complete' && (!preview || workflow === 'propose'))
    throw new ContextFailure('context_unavailable')
  if (hasReferences && !sources.allowed(destination)) throw new ContextFailure('context_unavailable')
  if (scope && !port) throw new ContextFailure('context_unavailable')

  if (!scope && !hasReferences) return undefined
  return async ({ signal, byteBudget, tokenBudget }) => {
    if (scope && !request.authorized()) throw new ContextFailure('context_unavailable')
    const observed = (snapshot: StructuralSnapshot) => {
      if (!request.authorized()) throw new ContextFailure('context_unavailable')
      if (preview && (snapshot.version !== preview.version || snapshot.story !== preview.story)) {
        throw new ContextFailure('context_stale')
      }
      request.observed(snapshot)
    }

    const live = scope
      ? await acquireDocument({ port: port!, scope, query: text, signal, planning: workflow === 'propose', observed })
      : null
    if (workflow === 'propose') {
      if (!live) throw new PlanningFailure('proposal_unsupported')
      const snapshot = live.requirePlan()
      return {
        text: live.targets(byteBudget),
        sources: [],
        missing: live.evidence.coverage,
        assertFresh: live.fresh,
        proposalOutput: {
          prepare: async (output, { runId }) => {
            const plan = await live.fromModel(output, proposalIdentity(request.conversationId, runId))
            return {
              text: proposalSummary(request.language, plan.order.length, plan.noops.length),
              publish: () => request.publish(plan, snapshot),
            }
          },
        },
      }
    }
    const context = live?.resolve(byteBudget, { tokenBudget })
    if (!hasReferences) return context!
    const reference = await sources.resolve(
      byteBudget - utf8Bytes(context?.text ?? ''),
      signal,
      destination,
      context?.sources.length ?? 0,
    )
    return {
      text: (context?.text ?? '') + reference.text,
      sources: [...(context?.sources ?? []), ...reference.sources],
      missing: [...(context?.missing ?? []), ...reference.missing],
      assertFresh: async () => {
        await context?.assertFresh()
        await reference.assertFresh()
      },
    }
  }
}

function proposalSummary(language: Settings['language'], changes: number, unchanged: number): string {
  if (language === 'zh-cn') {
    if (!changes) return '没有需要应用的更改。'
    return `已准备好 ${changes} 项更改供审核。${unchanged ? `另有 ${unchanged} 项保持不变。` : ''}批准后才会修改文档。`
  }
  if (!changes) return 'No changes to apply.'
  return `${changes === 1 ? 'One change is' : changes + ' changes are'} ready for review.${unchanged ? ` ${unchanged} unchanged.` : ''} Approve to update Word.`
}
