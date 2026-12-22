import {
  DraftDocumentSchema,
  imageBytesForBase64Api,
  imageDimensions,
  type RichContent,
  RichContentSchema,
  type RichRun,
  safeContentUrl,
} from '@word-gpt-plus/core'

export const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const rel = 'http://schemas.openxmlformats.org/package/2006/relationships'
export const pkg = 'http://schemas.microsoft.com/office/2006/xmlPackage'
export const wp = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
export const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
export const pic = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
export type WordPart = { name: string; type: string } & ({ xml: string } | { base64: string })
export interface StandaloneLayout {
  styles: string
  section: string
  tableBorders: string
  cellMargins: string
  headerProperties: string
  cellParagraph: (header: boolean, numeric: boolean) => string
}
const xmlPart = (name: string, type: string, xml: string): WordPart => ({ name, type, xml })
const relationship = (id: string, type: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${r}/${type}" Target="${escape(target)}"${external ? ' TargetMode="External"' : ''}/>`

/** Only validated NEW content is serialized. Existing Word XML is never an input. */
export function newContentParts(input: RichContent, layout?: StandaloneLayout): WordPart[] {
  const content = (layout ? DraftDocumentSchema : RichContentSchema).parse(input),
    links = new Map<string, string>()
  const images: { id: string; target: string; mime: string; data: string }[] = []
  const runXml = (run: RichRun) => {
    const properties = (['code', 'bold', 'italic', 'strike'] as const)
      .filter(mark => run.marks.includes(mark))
      .map(mark =>
        mark === 'bold'
          ? '<w:b/>'
          : mark === 'italic'
            ? '<w:i/>'
            : mark === 'strike'
              ? '<w:strike/>'
              : '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>',
      )
      .join('')
    const value = run.text
      .split(/(\t|\n)/)
      .map(s => (s === '\t' ? '<w:tab/>' : s === '\n' ? '<w:br/>' : `<w:t xml:space="preserve">${escape(s)}</w:t>`))
      .join('')
    const linkStyle = run.link && layout ? '<w:rStyle w:val="Hyperlink"/>' : ''
    const xml = `<w:r><w:rPr>${linkStyle}${properties}</w:rPr>${value}</w:r>`
    if (!run.link) return xml
    if (!safeContentUrl(run.link)) throw new Error('Invalid new-content link')
    if (!links.has(run.link)) links.set(run.link, `link${links.size + 1}`)
    return `<w:hyperlink r:id="${links.get(run.link)}">${xml}</w:hyperlink>`
  }
  const paragraph = (runs: RichRun[], properties = '') =>
    `<w:p><w:pPr>${properties}</w:pPr>${runs.map(runXml).join('')}</w:p>`
  const lists = new Map<number, NonNullable<Extract<RichContent['blocks'][number], { type: 'paragraph' }>['list']>>()
  const body = content.blocks
    .map((block, index) => {
      if (block.type === 'image') {
        if (block.image.kind !== 'base64_image') throw new Error('Remote images cannot enter Word')
        const data = imageBytesForBase64Api(block.image),
          size = imageDimensions(block.image)
        const id = `image${images.length + 1}`,
          index = images.length + 1
        const target = `media/new-${id}.${block.image.mime === 'image/png' ? 'png' : 'jpg'}`
        images.push({ id, target, mime: block.image.mime, data })
        const scale = Math.min(1, 600 / size.width, 600 / size.height),
          cx = Math.round(size.width * scale * 9525),
          cy = Math.round(size.height * scale * 9525)
        return `<w:p><w:r><w:drawing><wp:inline xmlns:wp="${wp}" xmlns:a="${a}" xmlns:pic="${pic}"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${index}" name="New image ${index}" descr="${escape(block.alt)}"/><a:graphic><a:graphicData uri="${pic}"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="New image ${index}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
      }
      if (block.type === 'table') {
        const columns = block.widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')
        const numeric = block.widths.map(
          (_, c) =>
            !!layout &&
            block.rows.slice(1).every(row =>
              /^[+−-]?[$€£¥]?[\d,.]+%?$/.test(
                row[c]!.map(run => run.text)
                  .join('')
                  .trim(),
              ),
            ),
        )
        const rows = block.rows
          .map((row, i) => {
            const header = i === 0
            const cells = row
              .map((cell, c) => {
                const properties = header ? (layout?.headerProperties ?? '') : ''
                return `<w:tc><w:tcPr><w:tcW w:w="${block.widths[c]}" w:type="dxa"/>${properties}</w:tcPr>${paragraph(cell, layout?.cellParagraph(header, !!numeric[c]))}</w:tc>`
              })
              .join('')
            return `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`
          })
          .join('')
        return `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/>${layout?.tableBorders ?? ''}<w:tblLayout w:type="fixed"/>${layout?.cellMargins ?? ''}</w:tblPr><w:tblGrid>${columns}</w:tblGrid>${rows}</w:tbl>`
      }
      if (block.list) lists.set(block.list.id, block.list)
      const heading = block.style.startsWith('Heading') ? Number(block.style.slice(7)) - 1 : null
      const afterTable =
        layout && content.blocks[index - 1]?.type === 'table' && heading === null ? '<w:spacing w:before="120"/>' : ''
      return paragraph(
        block.runs,
        `<w:pStyle w:val="${block.style}"/>${block.list ? `<w:numPr><w:ilvl w:val="${block.list.level}"/><w:numId w:val="${block.list.id}"/></w:numPr>` : ''}${afterTable}${block.style === 'Quote' ? '<w:ind w:left="720"/>' : ''}${heading === null ? '' : `<w:outlineLvl w:val="${heading}"/>`}`,
      )
    })
    .join('')
  // CT_Numbering is a sequence: ALL abstract definitions precede ALL instances (Open XML SDK schema).
  const numbering = `<w:numbering xmlns:w="${w}">${[...lists].map(([id, list]) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${Array.from({ length: 9 }, (_, level) => `<w:lvl w:ilvl="${level}"><w:start w:val="${list.start}"/><w:numFmt w:val="${list.ordered ? 'decimal' : 'bullet'}"/><w:lvlText w:val="${list.ordered ? `%${level + 1}.` : '•'}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="${720 * (level + 1)}"/></w:tabs><w:ind w:left="${720 * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>`).join('')}${[...lists.keys()].map(id => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`).join('')}</w:numbering>`
  // Word recognizes built-in heading names with a space. "Heading1" as a name creates a custom style.
  const styleName = (id: string) => id.replace(/^Heading(\d)$/, 'heading $1')
  const styles = `<w:styles xmlns:w="${w}">${['Normal', 'Quote', 'Code', ...Array.from({ length: 6 }, (_, i) => `Heading${i + 1}`)].map(style => `<w:style w:type="paragraph" w:styleId="${style}"><w:name w:val="${styleName(style)}"/>${style !== 'Normal' ? '<w:basedOn w:val="Normal"/>' : ''}</w:style>`).join('')}</w:styles>`
  const documentRelationships = `<Relationships xmlns="${rel}">${relationship('numbering', 'numbering', 'numbering.xml')}${relationship('styles', 'styles', 'styles.xml')}${[...links].map(([url, id]) => relationship(id, 'hyperlink', url, true)).join('')}${images.map(image => relationship(image.id, 'image', image.target)).join('')}</Relationships>`
  const rels = 'application/vnd.openxmlformats-package.relationships+xml'
  const contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
  return [
    xmlPart(
      '/_rels/.rels',
      rels,
      `<Relationships xmlns="${rel}">${relationship('document', 'officeDocument', 'word/document.xml')}</Relationships>`,
    ),
    xmlPart(
      '/word/document.xml',
      contentType + 'document.main+xml',
      `<w:document xmlns:w="${w}" xmlns:r="${r}"><w:body>${body}${layout?.section ?? ''}</w:body></w:document>`,
    ),
    xmlPart('/word/_rels/document.xml.rels', rels, documentRelationships),
    xmlPart('/word/numbering.xml', contentType + 'numbering+xml', numbering),
    xmlPart('/word/styles.xml', contentType + 'styles+xml', layout?.styles ?? styles),
    ...images.map(image => ({ name: '/word/' + image.target, type: image.mime, base64: image.data })),
  ]
}
