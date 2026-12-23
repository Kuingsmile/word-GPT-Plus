import type { LibraryRecipe, Settings } from '@word-gpt-plus/core'

const titles: Record<string, string> = {
  builtin_draft: '根据笔记起草',
  builtin_summary: '执行摘要',
  builtin_shorten: '保留事实并精简',
  builtin_audience: '调整受众与语气',
  builtin_translate: '翻译',
  builtin_grammar: '语法与校对',
  builtin_terminology: '术语检查',
  builtin_style_report: '报告样式',
  builtin_style_letter: '信函样式',
}

/** Display only. Personal/pack content and immutable request snapshots keep their exact bytes. */
export function taskName(
  language: Settings['language'],
  recipe: Pick<LibraryRecipe, 'id' | 'name' | 'provenance'>,
): string {
  if (recipe.provenance.origin === 'team_pack')
    return `${language === 'zh-cn' ? '团队' : 'Team'} v${recipe.provenance.version} · ${recipe.name}`
  return language === 'zh-cn' && recipe.provenance.origin === 'builtin'
    ? (titles[recipe.id] ?? recipe.name)
    : recipe.name
}
