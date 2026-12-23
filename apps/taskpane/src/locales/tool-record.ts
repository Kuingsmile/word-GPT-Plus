import type { Settings } from '@word-gpt-plus/core'

import { reviewMessages } from './review.ts'
import { uiText, uiValue } from './ui.ts'

type Language = Settings['language']

const fields: Record<string, [string, string]> = {
  scope: ['Scope', '范围'],
  heading: ['Heading', '标题'],
  headingLevel: ['Heading level', '标题级别'],
  page: ['Page', '页序'],
  keyword: ['Keyword', '关键词'],
  section: ['Section', '节'],
  window: ['Window', '窗口'],
  chunk: ['Chunk', '分组'],
  chunkSize: ['Group size', '每组段数'],
  nextWindow: ['Next window', '下一窗口'],
  nextChunk: ['Next chunk', '下一分组'],
  matches: ['Matches', '匹配项'],
  row: ['Row', '行'],
  column: ['Column', '列'],
  rows: ['Table rows', '表格行数'],
  columns: ['Table columns', '表格列数'],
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
  planningUnavailable: ['Preview unavailable', '无法预览'],
  code: ['Reason', '原因'],
  recovery: ['Next step', '下一步'],
}
const units: Record<string, [string, string]> = {
  blocks: ['block', '个内容块'],
  comments: ['comment', '条批注'],
  changes: ['change', '项修改'],
  operations: ['operation', '项操作'],
  targetIds: ['target', '个目标'],
  evidenceCharacters: ['character', '个字符'],
  characters: ['character', '个字符'],
  textCharacters: ['character', '个字符'],
}
const codes = new Set([
  'scope',
  'status',
  'outcome',
  'code',
  'planningUnavailable',
  'mode',
  'format',
  'list',
  'position',
])

function fieldText(language: Language, key: string, value: unknown) {
  if (typeof value === 'string') {
    if (key === 'receiptId') return '#' + value.slice(-8)
    if (key === 'recovery') return uiText(language, value)
    if (key === 'code') {
      const messages = reviewMessages(language).codes
      if (Object.hasOwn(messages, value)) return messages[value as keyof typeof messages]
    }
    return codes.has(key) ? uiValue(language, value) : value
  }
  if (Array.isArray(value)) return value.filter(item => typeof item !== 'object').join(', ')
  if (value && typeof value === 'object') return Object.keys(value).join(', ')
  return String(value)
}

/** Only localize known keys and application codes. Keep user and model text literal. */
export function describeTool(language: Language, json: string): string {
  const zh = language === 'zh-cn'
  const data = JSON.parse(json) as Record<string, unknown>
  const valueText = (value: string) => uiValue(language, value)
  const labels = reviewMessages(language)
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
      descriptions.push(labels.pageBreakAtStart)
      continue
    }
    if (key === 'hasMore') {
      if (value && !('nextWindow' in data || 'nextChunk' in data))
        descriptions.push(zh ? '还有更多内容' : 'More available')
      continue
    }
    if (key === 'coverage' && Array.isArray(value)) {
      descriptions.push(...value.filter(v => typeof v === 'string').map(valueText))
      continue
    }
    if (key === 'edits' && typeof value === 'object') {
      const ops = labels.operations
      for (const [name, n] of Object.entries(value)) {
        if (Object.hasOwn(ops, name) && typeof n === 'number')
          descriptions.push(ops[name as keyof typeof ops] + ' × ' + n)
      }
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
