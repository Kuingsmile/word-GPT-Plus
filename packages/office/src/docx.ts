import { type ContentFormat, type RichContent } from '@word-gpt-plus/core'
import { zipSync } from 'fflate'

import { newContentParts, type StandaloneLayout, w } from './word-parts.ts'

const standardFont =
  '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"/>'
const headings = [36, 30, 26, 24, 24, 24]
  .map((size, index) => {
    const level = index + 1
    return `<w:style w:type="paragraph" w:styleId="Heading${level}">
    <w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${index}"/></w:pPr>
    <w:rPr>${standardFont}<w:b/><w:color w:val="000000"/><w:sz w:val="${size}"/></w:rPr>
  </w:style>`
  })
  .join('')

const paragraphStyle = (id: string, props: string, run: string) =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${id}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr>${props}</w:pPr><w:rPr>${run}</w:rPr></w:style>`

const styles = `<w:styles xmlns:w="${w}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/><w:qFormat/>
    <w:pPr><w:widowControl/><w:spacing w:before="0" w:after="120" w:line="264" w:lineRule="auto"/></w:pPr>
    <w:rPr>${standardFont}<w:color w:val="000000"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>
  </w:style>
  ${headings}
  ${paragraphStyle('Quote', '<w:ind w:right="360"/>', '<w:i/>')}
  ${paragraphStyle('Code', '<w:spacing w:after="120" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="21"/>')}
  ${paragraphStyle('ColumnHeader', '<w:keepNext/><w:spacing w:after="0"/>', '<w:b/>')}
  ${paragraphStyle('TableText', '<w:spacing w:after="0"/>', '')}
  <w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="154CA0"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`

const layout: StandaloneLayout = {
  styles,
  section:
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>',
  tableBorders:
    '<w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map(side => `<w:${side} w:val="single" w:sz="4" w:color="D9D9D9"/>`)
      .join('') +
    '</w:tblBorders>',
  cellMargins:
    '<w:tblCellMar>' +
    ['top', 'left', 'bottom', 'right'].map(side => `<w:${side} w:w="100" w:type="dxa"/>`).join('') +
    '</w:tblCellMar>',
  headerProperties: '<w:shd w:val="clear" w:fill="E8EDF3"/>',
  cellParagraph: (header, numeric) =>
    `<w:pStyle w:val="${header ? 'ColumnHeader' : 'TableText'}"/>${numeric ? '<w:jc w:val="right"/>' : ''}`,
}

type Block = RichContent['blocks'][number]
function isEmpty(block: Block): boolean {
  return (
    block.type === 'paragraph' && !block.list && block.style === 'Normal' && block.runs.every(run => run.text === '')
  )
}
function formatBlock(block: Block): Block {
  if (block.type !== 'table') return block
  const weights = block.widths.map((_, i) => {
    let widest = 6
    for (const row of block.rows) {
      let width = 0
      for (const run of row[i]!) {
        for (const char of run.text) {
          width += char.codePointAt(0)! > 255 ? 2 : 1
          if (width >= 32) return 32
        }
      }
      widest = Math.max(widest, width)
    }
    return widest
  })
  const total = weights.reduce((a, b) => a + b, 0)
  const min = Math.min(960, Math.floor(4680 / weights.length))
  const remaining = 9360 - min * weights.length
  const widths = weights.map(weight => min + Math.floor((remaining * weight) / total))
  widths[0]! += 9360 - widths.reduce((a, b) => a + b, 0)
  return { ...block, widths }
}
/** Build a macro-free document from validated new content only. No Word session, archive or credentials. */
export function buildDocx(content: RichContent, format: ContentFormat = 'plain'): Uint8Array<ArrayBuffer> {
  const files: Record<string, Uint8Array> = {}
  const overrides: string[] = []
  const encoder = new TextEncoder()
  // Markdown separates blocks with a blank line. Word uses paragraph spacing for the same gap.
  // Preserve extra blank lines, explicit whitespace and every line in literal text.
  const blocks =
    format === 'plain'
      ? content.blocks
      : content.blocks
          .filter((block, i, all) => !i || i === all.length - 1 || !isEmpty(block) || isEmpty(all[i - 1]!))
          .map(formatBlock)
  for (const part of newContentParts({ ...content, blocks }, layout)) {
    const path = part.name.slice(1)
    if (!path.endsWith('.rels')) overrides.push(`<Override PartName="${part.name}" ContentType="${part.type}"/>`)
    files[path] = 'xml' in part ? encoder.encode(part.xml) : Uint8Array.from(atob(part.base64), c => c.charCodeAt(0))
  }
  files['[Content_Types].xml'] = encoder.encode(
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`,
  )
  return Uint8Array.from(zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) }))
}
