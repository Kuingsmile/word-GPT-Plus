import type { StructuralSnapshot } from '@word-gpt-plus/core'

export function agentReadResult(snapshot: StructuralSnapshot, labels: Map<string, string>, referenceCount: number) {
  const blocks = snapshot.blocks.map(block => {
    const label = 'S' + (referenceCount + labels.size + 1)
    labels.set(label, block.targetId)
    return { label, ...block }
  })
  return { scope: snapshot.scope, blocks }
}
