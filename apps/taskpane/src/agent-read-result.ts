import {
  ContextFailure,
  contextLimits,
  type GroundedSource,
  PlanningFailure,
  type StructuralSnapshot,
  type ToolData,
  toolResultCost,
} from '@word-gpt-plus/core'

import type { LiveDocument } from './document-pipeline.ts'

function pagination({ scope, hasMore, hasMoreChunks }: StructuralSnapshot) {
  if (scope.mode === 'selection') return { hasMore: false }
  return {
    ...(scope.page ? { page: scope.page } : {}),
    window: scope.window + 1,
    chunk: scope.chunk + 1,
    chunkSize: scope.chunkSize ?? contextLimits.blocks,
    hasMore: hasMore || !!hasMoreChunks,
    ...(hasMoreChunks ? { nextChunk: scope.chunk + 2 } : {}),
    ...(hasMore && scope.window + 1 < contextLimits.windows ? { nextWindow: scope.window + 2 } : {}),
  }
}

/** Fit complete labelled excerpts, accounting for metadata and escaping on the provider wire. */
export function agentReadResult(
  live: LiveDocument,
  byteBudget: number,
  tokenBudget = Infinity,
): { result: ToolData; sources: GroundedSource[] } {
  function fits(result: ToolData) {
    const cost = toolResultCost(JSON.stringify(result))
    return cost.bytes <= byteBudget && cost.estimatedTokens <= tokenBudget
  }
  const { evidence, snapshot } = live
  const page = pagination(evidence)
  if (!evidence.blocks.length) {
    if (evidence.coverage.includes('content_budget')) throw new ContextFailure('context_limit')
    return { result: { ...page, matches: 0, coverage: evidence.coverage }, sources: [] }
  }
  const emptyDraft = snapshot?.targets[0]?.local?.kind === 'draft'
  let maxSources = evidence.blocks.length
  for (;;) {
    const context = emptyDraft ? null : live.resolve(byteBudget, { maxSources, tokenBudget })
    const sources = context?.sources ?? []
    const result: ToolData = {
      ...page,
      scope: evidence.scope.mode,
      evidence: context?.text ?? '',
      blocks: emptyDraft ? 1 : sources.length,
      characters: sources.reduce((sum, source) => sum + source.source.excerpt.length, 0),
      coverage: context?.missing ?? evidence.coverage,
    }
    if (context?.missing.includes('content_budget') && 'chunkSize' in page && page.chunkSize > 1) {
      // The next page can skip material omitted from this one. Offer the same start with smaller chunks.
      result.retryFrom = { chunkSize: 1, chunk: evidence.scope.chunk * page.chunkSize + 1 }
    }
    if (snapshot) {
      try {
        result.planning = live.targets(byteBudget, sources)
      } catch (error) {
        if (!(error instanceof PlanningFailure)) throw error
        result.planningUnavailable = error.code
      }
    }
    if (fits(result) && (result.planningUnavailable !== 'context_limit' || sources.length <= 1))
      return { result, sources }
    if (sources.length <= 1) {
      // A long passage can still be read when its edit metadata would exceed the budget.
      if (result.planning && !emptyDraft) {
        delete result.planning
        result.planningUnavailable = 'context_limit'
        if (fits(result)) return { result, sources }
      }
      throw new ContextFailure('context_limit')
    }
    // Metadata can outweigh short paragraphs. Remove whole sources without shrinking the first excerpt.
    maxSources = sources.length - 1
  }
}
