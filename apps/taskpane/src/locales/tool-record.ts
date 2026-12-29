import type { ActivityTarget, Settings } from '@word-gpt-plus/core'

import { agentToolLabel } from './agent.ts'
import { uiText, uiValue } from './ui.ts'

type Language = Settings['language']

/** A truncated request or result can still display its localized tool name and status. */
export function readToolObject(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const steps: Record<string, [string, string, string, string]> = {
  read_document: ['Reading document', '正在读取文档', 'Read document', '已读取文档'],
  read_images: ['Reading inline pictures', '正在读取行内图片', 'Read inline pictures', '已读取行内图片'],
  edit_text: ['Editing text', '正在编辑文本', 'Updated text', '已更新文本'],
  add_comment: ['Adding a comment', '正在添加批注', 'Added a comment', '已添加批注'],
  find_replace: ['Finding and replacing text', '正在查找和替换文本', 'Replaced text', '已替换文本'],
  create_table: ['Creating a table', '正在创建表格', 'Created a table', '已创建表格'],
  edit_table: ['Editing a table', '正在编辑表格', 'Updated table', '已更新表格'],
  add_rows: ['Adding rows', '正在添加行', 'Added rows', '已添加行'],
  add_columns: ['Adding columns', '正在添加列', 'Added columns', '已添加列'],
  remove_rows: ['Removing rows', '正在删除行', 'Removed rows', '已删除行'],
  remove_columns: ['Removing columns', '正在删除列', 'Removed columns', '已删除列'],
  update_cells: ['Updating cells', '正在更新单元格', 'Updated cells', '已更新单元格'],
  inspect_table: ['Reading table', '正在读取表格', 'Read table', '已读取表格'],
  replace_cell: ['Updating cell', '正在更新单元格', 'Updated cell', '已更新单元格'],
  move_paragraph: ['Moving paragraph', '正在移动段落', 'Moved paragraph', '已移动段落'],
  navigate_source: ['Locating in Word', '正在定位原文', 'Located in Word', '已定位原文'],
  read_properties: ['Reading properties', '正在读取文档属性', 'Read properties', '已读取文档属性'],
  read_comments: ['Reading comments', '正在读取批注', 'Read comments', '已读取批注'],
  insert_content: ['Inserting content', '正在插入内容', 'Inserted content', '已插入内容'],
  organize: ['Organizing document', '正在整理文档', 'Organized document', '已整理文档'],
  get_datetime: ['Checking date and time', '正在查询日期和时间', 'Checked date and time', '已查询日期和时间'],
  calculate: ['Calculating', '正在计算', 'Calculated result', '已计算结果'],
}

export function toolProgress(
  language: Language,
  name: string,
  state: string,
  targets: ActivityTarget[],
  args: Record<string, unknown>,
  result?: Record<string, unknown>,
) {
  const zh = language === 'zh-cn'
  if (name === 'read_images' && result?.code === 'vision_disabled')
    return uiText(language, 'Enable vision in Connection settings for a model that supports images.')
  const paragraph = targets.length === 1 && targets[0]?.paragraph
  if (state === 'completed' && result?.outcome === 'noop') return zh ? '无需更改' : 'No changes needed'
  if (state === 'completed' && paragraph && name === 'edit_text')
    return zh ? '已更新第 ' + paragraph + ' 段' : 'Updated paragraph ' + paragraph
  if (name === 'read_document' && (state === 'running' || state === 'completed')) {
    const scope = result?.scope ?? args.scope ?? (args.section ? 'section' : 'document')
    if (
      typeof scope === 'string' &&
      ['header', 'footer', 'footnote', 'endnote', 'selection', 'section'].includes(scope)
    ) {
      const number =
        scope === 'section' ? args.section : scope === 'footnote' || scope === 'endnote' ? args.note : undefined
      const prefix = state === 'running' ? (zh ? '正在读取' : 'Reading ') : zh ? '已读取' : 'Read '
      return prefix + uiValue(language, scope) + (typeof number === 'number' ? ' ' + number : '')
    }
  }
  const action =
    name === 'edit_table' &&
    typeof args.action === 'string' &&
    ['add_rows', 'add_columns', 'remove_rows', 'remove_columns', 'update_cells'].includes(args.action)
      ? args.action
      : name
  const step = Object.hasOwn(steps, action) && steps[action]
  if (step && state === 'running') return step[zh ? 1 : 0]
  if (step && state === 'completed') return step[zh ? 3 : 2]
  return uiText(language, agentToolLabel(name)) + ' · ' + uiValue(language, state)
}

const fields: Record<string, [string, string]> = {
  scope: ['Scope', '范围'],
  total: ['Total', '总数'],
  start: ['Start', '起始位置'],
  limit: ['Limit', '数量上限'],
  nextStart: ['Next start', '下一张序号'],
  heading: ['Heading', '标题'],
  headingLevel: ['Heading level', '标题级别'],
  page: ['Page', '页序'],
  keyword: ['Keyword', '关键词'],
  section: ['Section', '节'],
  note: ['Note', '注释'],
  variant: ['Variant', '类型'],
  table: ['Table', '表格'],
  officeCode: ['Word error', 'Word 错误'],
  matches: ['Matches', '匹配项'],
  row: ['Row', '行'],
  column: ['Column', '列'],
  rows: ['Table rows', '表格行数'],
  columns: ['Table columns', '表格列数'],
  action: ['Action', '操作'],
  index: ['Index', '位置'],
  matchCase: ['Match case', '区分大小写'],
  matchWholeWord: ['Whole words', '全字匹配'],
  findCharacters: ['Search length', '查找字符数'],
  replaceCharacters: ['Replacement length', '替换字符数'],
  cells: ['Cells', '单元格'],
  style: ['Style', '样式'],
  list: ['List', '列表'],
  level: ['Level', '级别'],
  leftIndent: ['Indent', '缩进'],
  firstLineIndent: ['First line indent', '首行缩进'],
  position: ['Position', '位置'],
  label: ['Source', '来源'],
  mode: ['Placement', '插入位置'],
  format: ['Format', '格式'],
  title: ['Title', '标题'],
  subject: ['Subject', '主题'],
  category: ['Category', '类别'],
  keywords: ['Keywords', '关键词'],
  timeZone: ['Time zone', '时区'],
  local: ['Local time', '当地时间'],
  utc: ['UTC', '协调世界时'],
  receiptId: ['Receipt', '回执'],
  version: ['Version', '版本'],
  status: ['Status', '状态'],
  outcome: ['Outcome', '结果'],
  code: ['Reason', '原因'],
  recovery: ['Next step', '下一步'],
}
const units: Record<string, [string, string]> = {
  count: ['change', '项修改'],
  images: ['image', '张图片'],
  blocks: ['block', '个内容块'],
  comments: ['comment', '条批注'],
  changes: ['change', '项修改'],
  operations: ['operation', '项操作'],
  targetIds: ['target', '个目标'],
  evidenceCharacters: ['character', '个字符'],
  characters: ['character', '个字符'],
  textCharacters: ['character', '个字符'],
}
const codes = new Set(['scope', 'status', 'outcome', 'code', 'mode', 'format', 'list', 'position', 'action'])

function fieldText(language: Language, key: string, value: unknown) {
  if (typeof value === 'boolean') return language === 'zh-cn' ? (value ? '是' : '否') : value ? 'Yes' : 'No'
  if (typeof value === 'string') {
    if (key === 'receiptId') return '#' + value.slice(-8)
    if (key === 'recovery') return uiText(language, value)
    return codes.has(key) ? uiValue(language, value) : value
  }
  if (Array.isArray(value)) return value.filter(item => typeof item !== 'object').join(', ')
  if (value && typeof value === 'object') return Object.keys(value).join(', ')
  return String(value)
}

/** Only localize known keys and application codes. Keep user and model text literal. */
export function describeTool(language: Language, data: Record<string, unknown>): string {
  const zh = language === 'zh-cn'
  const descriptions: string[] = []
  for (const [key, value] of Object.entries(data)) {
    if (
      value === null ||
      value === '' ||
      ['proposalId', 'targetId', 'planningCharacters', 'requiresFreshRead'].includes(key)
    )
      continue
    if ((key === 'count' && 'comments' in data) || (key === 'code' && value === 'ok')) continue
    if (key === 'pageBreak' && value === true) {
      descriptions.push(zh ? '段首分页' : 'Page break at start')
      continue
    }
    const unit = Object.hasOwn(units, key) ? units[key] : null
    const n = Array.isArray(value) ? value.length : value
    if (unit && typeof n === 'number') {
      descriptions.push(zh ? n + ' ' + unit[1] : n + ' ' + unit[0] + (n === 1 ? '' : 's'))
      continue
    }
    if ((key === 'value' || key === 'expression') && typeof value !== 'object') {
      descriptions.push(String(value))
      continue
    }
    const label = Object.hasOwn(fields, key)
      ? fields[key]![zh ? 1 : 0]
      : key.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ')
    const text = fieldText(language, key, value)
    if (text) descriptions.push(label + ' ' + text)
  }
  return descriptions.join(' · ')
}
