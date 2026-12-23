import { revisionFixture } from './revision-fixture.mjs'

// Installed only in an isolated browser test, through its intercepted Office.js request.
// Simulate a single plain paragraph. Writes require an explicit test opt-in and run only on sync().
// Unexpected host calls are recorded even when production code handles the failure.
function installWordFixture(protectionType, platform, createRevisions) {
  const events = new Set()
  const test = (globalThis.wordTest = {
    text: 'Ship on Monday.',
    reads: 0,
    navigations: 0,
    unexpected: [],
    writes: [],
    tracked: 0,
    writable: false,
    failAfterWrite: false,
    notify() {
      for (const notify of events) notify()
    },
  })
  globalThis.Office = {
    onReady: async () => ({ host: 'Word', platform }),
    DocumentMode: { ReadWrite: 'readWrite', ReadOnly: 'readOnly' },
    AsyncResultStatus: { Succeeded: 'succeeded' },
    EventType: { DocumentSelectionChanged: 'selectionChanged' },
    context: {
      requirements: { isSetSupported: () => true },
      document: {
        mode: 'readWrite',
        url: 'https://example.test/document.docx',
        addHandlerAsync(event, listener, done) {
          events.add(listener)
          done({ status: 'succeeded' })
        },
        removeHandlerAsync(event, { handler }, done) {
          events.delete(handler)
          done({ status: 'succeeded' })
        },
      },
    },
  }
  const object = (props = {}) =>
    new Proxy(
      {
        isNullObject: false,
        load(properties) {
          if (String(properties).includes('text')) test.reads++
          return this
        },
        ...props,
      },
      {
        has: () => true,
        get(target, key) {
          if (key === 'then') return undefined
          if (Reflect.has(target, key)) return Reflect.get(target, key)
          return () => {
            test.unexpected.push(String(key))
            throw new Error('Unimplemented Word API ' + String(key))
          }
        },
      },
    )
  const absent = object({ isNullObject: true })
  const pageCollection = ordinal =>
    object({
      items: (test.pages?.[ordinal] ?? [1]).map(index => ({ index })),
    })
  const paragraph = object({
    uniqueLocalId: 'paragraph-one',
    style: 'Normal',
    styleBuiltIn: 'Normal',
    leftIndent: 0,
    firstLineIndent: 0,
    outlineLevel: 10,
    tableNestingLevel: 0,
    listItemOrNullObject: absent,
    listOrNullObject: absent,
    getPreviousOrNullObject: () => absent,
    getNextOrNullObject: () => absent,
    getRange: () => range,
  })
  const paragraphs = object({
    getFirstOrNullObject: () => paragraph,
    getLastOrNullObject: () => paragraph,
    items: [paragraph],
  })
  const body = object({ type: 'MainDoc', paragraphs, getRange: () => range })
  test.setSelectionStory = type => {
    body.type = type
  }
  const writes = []
  // A picture occupies a native position even on hosts that omit it from Range.text.
  const visible = value => value.replaceAll('\uFFFC', test.pictureMarker ?? '')
  function pictures(start, end) {
    const items = []
    for (let i = start; i < end; i++)
      if (test.text[i] === '\uFFFC') items.push(object({ getRange: kind => span(i, i + 1).getRange(kind) }))
    return object({ items: test.missingPictures ? [] : items })
  }
  function find(needle, start, end) {
    const items = []
    if (needle)
      for (
        let index = test.text.indexOf(needle, start);
        index !== -1 && index + needle.length <= end;
        index = test.text.indexOf(needle, index + needle.length)
      )
        items.push(span(index, index + needle.length))
    return object({ items })
  }
  function pictureXml(content = test.text) {
    const runs = content.split('\uFFFC').map((text, i) => {
      const picture = i
        ? `<w:r><w:rPr><w:noProof/></w:rPr><w:drawing><wp:inline>
        <wp:docPr id="${i}" descr="private-alt"/><a:graphic>
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic><pic:blipFill><a:blip r:embed="rId${i}"/></pic:blipFill></pic:pic>
        </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
        : ''
      return (
        picture +
        (text ? '<w:r><w:t>' + text.replaceAll('\r', '</w:t></w:r></w:p><w:p><w:r><w:t>') + '</w:t></w:r>' : '')
      )
    })
    const xml = `<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"
      xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <pkg:part pkg:name="/word/document.xml"><pkg:xmlData><w:document><w:body><w:p>${runs.join('')}</w:p></w:body></w:document></pkg:xmlData></pkg:part>
      <pkg:part pkg:name="/word/media/private.png"><pkg:binaryData>${test.pictureData ?? 'AQIDBA=='}</pkg:binaryData></pkg:part>
    </pkg:package>`
    return test.floating ? xml.replaceAll('wp:inline', 'wp:anchor') : xml
  }
  function span(start, end) {
    const target = object({
      start,
      end,
      search: needle => find(needle, start, end),
      inlinePictures: pictures(start, end),
      getRange(kind) {
        if (kind === 'Start') return span(start, start)
        if (kind === 'End') return span(end, end)
        return target
      },
      expandTo(other) {
        return span(Math.min(start, other.start), Math.max(end, other.end))
      },
      compareLocationWith: other => ({
        value:
          other.start === start && other.end === end
            ? 'Equal'
            : start < other.start || end > other.end
              ? 'Outside'
              : 'Inside',
      }),
      select() {
        if (!test.allowTracking) throw new Error('Unexpected revision navigation')
        test.navigations++
      },
      insertBreak(type, where) {
        if (!test.writable || type !== 'Page' || where !== 'Before' || start !== end || start !== 0)
          throw new Error('Unexpected break')
        writes.push({ start, end, text: '\f' })
      },
      insertText(text, mode) {
        if (!test.writable || !['Start', 'Replace'].includes(mode)) {
          test.unexpected.push('insertText')
          throw new Error('Unexpected test write')
        }
        writes.push({ start, end: mode === 'Start' ? start : end, text })
      },
      delete() {
        target.insertText('', 'Replace')
      },
    })
    Object.defineProperty(target, 'text', { get: () => visible(test.text.slice(start, end)) })
    return target
  }
  const revisions = createRevisions(test, object, span)
  // Model the defaults emitted by desktop Word. A content-only range can omit
  // formatting stored on its last paragraph mark. No test fixtures from user documents.
  function readRich(xml, includeMark) {
    let normalized = xml
      .replace('</w:body>', '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440"/></w:sectPr></w:body>')
      .replace('<w:outlineLvl w:val="0"/>', '')
      .replace(
        '<w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>',
        '<w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="' +
          (test.corrupt === 'heading' ? '1' : '0') +
          '"/></w:pPr>',
      )
      .replaceAll('<w:numPr>', '<w:widowControl/><w:numPr>')
      .replaceAll(
        '</w:numPr>',
        '</w:numPr><w:spacing w:after="160" w:line="278" w:lineRule="auto"/><w:jc w:val="left"/>',
      )
      .replace(
        '<w:tblLayout w:type="fixed"/>',
        '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="10" w:type="dxa"/><w:right w:w="10" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>',
      )
      .replaceAll(
        '<w:tr>',
        '<w:tr><w:tblPrEx><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPrEx>',
      )
    if (test.image) {
      normalized = normalized
        .replace('<w:drawing>', '<w:rPr><w:noProof/></w:rPr><w:drawing>')
        .replace('<wp:docPr', '<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr')
        .replace('<a:graphic>', '<wp:cNvGraphicFramePr/><a:graphic>')
      if (test.corrupt === 'image') normalized = normalized.replace('mNk+A8AAQUB', 'mNk+A8AAQUP')
      if (!includeMark)
        normalized = normalized.replace(/<w:r><w:rPr><w:noProof\/><\/w:rPr><w:drawing>.*?<\/w:drawing><\/w:r>/, '')
    }
    if (test.endTable) {
      const trailing = test.corrupt === 'trailing' ? '<w:r><w:t>Unexpected</w:t></w:r>' : ''
      normalized = normalized.replace(
        '</w:tbl><w:sectPr>',
        '</w:tbl><w:p w:rsidR="00C1FA12">' + trailing + '</w:p><w:sectPr>',
      )
    }
    if (test.corrupt === 'text') normalized = normalized.replace('Team report', 'Changed report')
    if (test.corrupt === 'table') normalized = normalized.replace('<w:gridCol w:w="4680"/>', '<w:gridCol w:w="12"/>')
    if (test.corrupt === 'list') normalized = normalized.replace('<w:jc w:val="left"/>', '<w:jc w:val="right"/>')
    if (!includeMark && test.omitLastStyle) {
      const last = normalized.lastIndexOf('<w:pPr>', normalized.indexOf('</w:body>'))
      return normalized.slice(0, last) + normalized.slice(normalized.indexOf('</w:pPr>', last) + '</w:pPr>'.length)
    }
    return normalized
  }
  const range = object({
    insertOoxml(xml, mode) {
      if (!test.writable || !test.rich || mode !== 'Replace') {
        test.unexpected.push('insertOoxml')
        throw new Error('Unexpected test insertion')
      }
      writes.push({ start: 0, end: test.text.length, text: 'Inserted draft', xml })
      return range
    },
    expandTo(other) {
      if (!test.insertedXml || other.end !== test.text.length || other.start !== other.end)
        throw new Error('Unexpected expansion')
      test.readMark = true
      return object({ getOoxml: () => ({ value: readRich(test.insertedXml, true) }) })
    },
    getRange(kind) {
      if (kind === 'Start') return span(0, 0)
      if (kind === 'End') return span(test.text.length, test.text.length)
      return range
    },
    search: needle => find(needle, 0, test.text.length),
    parentContentControlOrNullObject: absent,
    getBookmarks: () => ({ value: [] }),
    getComments: () => object({ items: test.toolComments ?? (test.comments ? [{ id: 'external-comment' }] : []) }),
    getTrackedChanges: () => object({ items: revisions.items }),
    getReviewedText: version => ({ value: revisions.reviewed(version) }),
    parentBody: body,
    paragraphs,
    getOoxml: () => {
      test.reads++
      const reviewed = revisions.xml()
      if (reviewed) return { value: reviewed }
      if (test.insertedXml) return { value: readRich(test.insertedXml, false) }
      if (test.text.includes('\uFFFC') && !test.omitPictureMarkup) return { value: pictureXml() }
      if (test.text.startsWith('\f'))
        return {
          value:
            '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
            '<w:pPr><w:pStyle w:val="' +
            paragraph.styleBuiltIn +
            '"/></w:pPr><w:r><w:br w:type="page"/></w:r><w:r><w:t>' +
            test.text.slice(1) +
            '</w:t></w:r></w:p>',
        }
      if (test.volatileIds)
        return {
          value:
            '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" w:rsidP="' +
            test.reads.toString(16).padStart(8, '0') +
            '"><w:r><w:t>' +
            test.text +
            '</w:t></w:r></w:p>',
        }
      return {
        value:
          '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:r><w:t>' +
          visible(test.text) +
          '</w:t></w:r></w:p>',
      }
    },
    track() {
      test.tracked++
      return this
    },
    untrack() {
      test.tracked--
      return this
    },
    compareLocationWith: other => ({
      value: other.start === 0 && other.end === 0 && test.text.length ? 'ContainsStart' : 'Equal',
    }),
    select(mode) {
      test.navigations++
      test.navigationMode = mode
      if (mode === 'Start' || mode === 'End') test.moved = true
      if (test.notifyOnSelect) test.notify()
    },
  })
  Object.defineProperty(range, 'text', { get: () => visible(test.text) })
  Object.defineProperty(range, 'pages', { get: () => pageCollection(0) })
  Object.defineProperty(range, 'inlinePictures', { get: () => pictures(0, test.text.length) })
  test.setPictureSelection = () => test.setParagraphs('First\r\uFFFC\rLast')
  test.setParagraphs = text => {
    test.text = text
    const lists = new Map()
    test.listCalls = []
    paragraphs.items = test.text.split('\r').map((_, i) => {
      const content = () => test.text.split('\r')[i]
      const start = () =>
        test.text
          .split('\r')
          .slice(0, i)
          .reduce((n, value) => n + value.length + 1, 0)
      const end = () => start() + content().length
      const item = object({ ...paragraph, uniqueLocalId: 'p' + i, getRange: () => part })
      item.getPreviousOrNullObject = () => paragraphs.items[i - 1] ?? absent
      item.getNextOrNullObject = () => paragraphs.items[i + 1] ?? absent
      function attach(id, level) {
        const list = lists.get(id)
        if (!test.writable || !list || !item.listOrNullObject.isNullObject) throw new Error('Unexpected list')
        test.listCalls.push([i, id, level])
        item.listOrNullObject = list
        item.listItemOrNullObject = object({ level, listString: String(++list.size) + '.' })
        return list
      }
      item.startNewList = () => {
        const id = 10 + i
        const list = object({
          id,
          size: 0,
          levelTypes: [],
          setLevelNumbering: level => {
            list.levelTypes[level] = 'Number'
          },
          setLevelBullet: level => {
            list.levelTypes[level] = 'Bullet'
          },
        })
        lists.set(id, list)
        return attach(id, 0)
      }
      item.attachToList = attach
      Object.defineProperty(item, 'listItem', { get: () => item.listItemOrNullObject })
      const part = object({
        ordinal: i,
        paragraphs: object({ getFirstOrNullObject: () => item }),
        getRange: kind => (kind === 'Whole' ? part : span(start(), end()).getRange(kind)),
        getOoxml: () => {
          if (text.includes('\uFFFC')) return { value: pictureXml(content()) }
          const numbering = item.listItemOrNullObject.isNullObject
            ? ''
            : '<w:pPr><w:numPr><w:ilvl w:val="' +
              item.listItem.level +
              '"/><w:numId w:val="' +
              item.listOrNullObject.id +
              '"/></w:numPr></w:pPr>'
          return {
            value:
              '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
              numbering +
              '<w:r><w:t>' +
              content() +
              '</w:t></w:r></w:p>',
          }
        },
        compareLocationWith: other => ({
          value: other === range ? 'Inside' : other === part ? 'Equal' : i < other.ordinal ? 'Before' : 'After',
        }),
        parentContentControlOrNullObject: absent,
        getBookmarks: range.getBookmarks,
        getComments: range.getComments,
        getTrackedChanges: range.getTrackedChanges,
        track: range.track,
        untrack: range.untrack,
      })
      Object.defineProperty(part, 'text', { get: () => visible(content()) })
      Object.defineProperty(part, 'pages', { get: () => pageCollection(i) })
      Object.defineProperty(part, 'inlinePictures', { get: () => pictures(start(), end()) })
      return item
    })
    paragraphs.getFirstOrNullObject = () => paragraphs.items[0]
    paragraphs.getLastOrNullObject = () => paragraphs.items.at(-1)
  }
  test.setCell = () => {
    paragraph.tableNestingLevel = 1
    paragraph.parentTableCell = object({ rowIndex: 0, cellIndex: 1, body })
    const tableRange = object({
      getOoxml: () => ({
        value:
          '<w:tbl xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          '<w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr>' +
          '<w:tc><w:p><w:r><w:t>' +
          (test.otherCell ?? 'Adjacent') +
          '</w:t></w:r></w:p></w:tc>' +
          '<w:tc><w:p><w:r><w:t>' +
          test.text +
          '</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
      }),
    })
    paragraph.parentTable = object({ getRange: () => tableRange })
  }
  test.style = () => paragraph.styleBuiltIn
  test.setListItem = (level, label) => {
    paragraph.leftIndent = 36 * (level + 1)
    paragraph.firstLineIndent = -18
    paragraph.listItemOrNullObject = object({ level, listString: label })
    paragraph.listOrNullObject = object({ id: 42, levelTypes: Array(9).fill('Number') })
  }
  test.setOutline = (count, overrides = {}) => {
    const all = Array.from({ length: count }, (_, index) => {
      const text = overrides[index] ?? (index % 48 === 0 ? 'Section ' + (index / 48 + 1) : 'Paragraph ' + (index + 1))
      const paragraph = object({
        text,
        leftIndent: 0,
        firstLineIndent: 0,
        outlineLevel: index % 48 === 0 ? 1 : 10,
        tableNestingLevel: 0,
        listItemOrNullObject: absent,
        listOrNullObject: absent,
        getRange: () => part,
      })
      const part = object({
        text,
        ordinal: index,
        expandTo(other) {
          const end = other.ordinal
          return object({
            start: index,
            end,
            compareLocationWith: target => ({
              value: target === range ? 'Inside' : target.start === index && target.end === end ? 'Equal' : 'After',
            }),
            track: part.track,
            untrack: part.untrack,
            select() {
              test.navigations++
              test.selectedParagraphs = [index, end]
            },
          })
        },
        select(mode) {
          test.navigations++
          test.navigationMode = mode
          test.selectedParagraphs = [index, index]
        },
        paragraphs: object({ getFirstOrNullObject: () => paragraph }),
        getOoxml: () => ({
          value:
            '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:r><w:t>' +
            text +
            '</w:t></w:r></w:p>',
        }),
        compareLocationWith: other => ({ value: other === part ? 'Equal' : other === range ? 'Inside' : 'After' }),
        track() {
          test.tracked++
          return this
        },
        untrack() {
          test.tracked--
          return this
        },
      })
      Object.defineProperty(part, 'pages', { get: () => pageCollection(index) })
      return paragraph
    })
    paragraphs.load = options => {
      const first = options.$skip ?? 0
      paragraphs.items = all.slice(first, first + options.$top)
    }
  }
  const pauseWord = async () => {
    test.pauseWrite = null
    await new Promise(resolve => {
      test.resumeWrite = resolve
    })
    test.resumeWrite = null
  }
  const context = object({
    document: object({
      properties: object({
        title: 'Shipment schedule',
        subject: 'Schedule',
        category: 'Operations',
        keywords: 'shipping',
        author: 'Private Author',
      }),
      body,
      sections: object({ items: [object({ body })] }),
      protectionType,
      load(properties) {
        if (properties === 'protectionType,changeTrackingMode' && test.pauseWrite === 'before') test.waitOnSync = true
        if (properties === 'changeTrackingMode,protectionType' && test.writes.length) {
          if (test.externalMode) test.trackingMode = 'TrackMineOnly'
          if (test.protectedAfterWrite) this.protectionType = 'AllowOnlyReading'
        }
        return this
      },
      getParagraphByUniqueLocalId: id => paragraphs.items.find(item => item.uniqueLocalId === id) ?? absent,
      getSelection: () => (test.moved ? object({ compareLocationWith: () => ({ value: 'After' }) }) : range),
    }),
    async sync() {
      if (test.waitOnSync) {
        test.waitOnSync = false
        await pauseWord()
      }
      revisions.settle()
      for (const change of writes.splice(0)) {
        revisions.record(change)
        test.writes.push(change)
        if (change.xml) test.insertedXml = change.xml
        test.text = test.text.slice(0, change.start) + change.text + test.text.slice(change.end)
        if (test.changePicture === 'bytes') test.pictureData = 'BQYHCA=='
        if (test.changePicture === 'position') test.text = '\uFFFC' + test.text.replace('\uFFFC', '')
        if (test.pauseWrite === 'after') await pauseWord()
        if (test.failAfterWrite) throw new Error('Simulated sync rejection after dispatch')
      }
    },
  })
  Object.defineProperty(context.document, 'changeTrackingMode', {
    get: () => test.trackingMode,
    set(value) {
      if (!test.allowTracking) throw new Error('Unexpected mode change')
      test.modeWrites.push(value)
      test.trackingMode = value
    },
  })
  globalThis.Word = new Proxy(
    { run: async (...args) => args.at(-1)(context) },
    {
      get: (target, key) => Reflect.get(target, key) ?? { prototype: object() },
    },
  )
}
export function wordFixture(protectionType = 'NoProtection', platform = 'PC') {
  return (
    '(' +
    installWordFixture.toString() +
    ')(' +
    JSON.stringify(protectionType) +
    ',' +
    JSON.stringify(platform) +
    ',' +
    revisionFixture.toString() +
    ')'
  )
}
