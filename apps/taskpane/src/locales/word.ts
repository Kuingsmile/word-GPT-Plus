import type { ContextFailure, ExecutionCode, InsertionMode, Settings } from '@word-gpt-plus/core'

export const positions: Record<InsertionMode, string> = {
  replace: 'Replace selection',
  append: 'Append to selection',
  new_line: 'New line',
  before: 'Before paragraph',
  after: 'After paragraph',
  start: 'Document start',
  end: 'Document end',
}
export const insertLabels: Record<InsertionMode, string> = {
  replace: 'Insert (replace selection)',
  append: 'Insert after selection',
  new_line: 'Insert on new line',
  before: 'Insert before paragraph',
  after: 'Insert after paragraph',
  start: 'Insert at start',
  end: 'Insert at end',
}

const messages: Record<ExecutionCode | ContextFailure['code'], [string, string]> = {
  ok: ['Applied in Word. Use Ctrl+Z to undo.', '已在 Word 中应用。按 Ctrl+Z 可撤销。'],
  unchanged: ['No changes needed.', '无需更改。'],
  cancelled: ['Stopped.', '已停止。'],
  permission_denied: ['Word denied access. Check the document permissions.', 'Word 拒绝访问。请检查文档权限。'],
  stale_target: ['Word could not find the target. Read the text again.', 'Word 找不到目标，请重新读取文本。'],
  ambiguous_target: ['The text occurs more than once. Specify the position.', '文本出现多次，请指定位置。'],
  overlapping_edits: ['These text changes overlap.', '这些文本更改存在重叠。'],
  protected_content: ['Word protects this content from changes.', 'Word 已保护此内容，无法更改。'],
  unsupported: ['Word does not support this operation here.', 'Word 在此处不支持此操作。'],
  sync_failed: [
    'Word could not sync the change. Check the document before trying again.',
    'Word 无法同步更改，请先检查文档再重试。',
  ],
  host_error: ['Word could not complete the operation.', 'Word 无法完成操作。'],
  busy: ['Word is busy. Try again in a moment.', 'Word 正忙，请稍后重试。'],
  invalid_content: ['Word cannot insert this formatting. Try plain text.', 'Word 无法插入这种格式，请改用纯文本。'],
  invalid_request: ['Check the text, format and target in Word.', '请检查 Word 中的文本、格式和目标。'],
  context_unavailable: ['Word could not read this part of the document.', 'Word 无法读取这部分文档。'],
  context_empty: ['No text found.', '未找到文本。'],
  pages_unavailable: ['Word cannot provide page numbers here.', 'Word 在此处无法提供页码。'],
  context_stale: ['The Word session has closed.', 'Word 会话已关闭。'],
}
export function wordError(language: Settings['language'], code: keyof typeof messages, officeCode?: string) {
  return messages[code][language === 'zh-cn' ? 1 : 0] + (officeCode ? ' (' + officeCode + ')' : '')
}
