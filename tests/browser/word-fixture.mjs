// Loaded only through the browser suite's intercepted Office.js request. Writes settle on sync.
function installWordFixture(protectionType, platform, trackingAvailable) {
  const test = (globalThis.wordTest = {
    reads: 0,
    selectionReads: 0,
    imageReads: [],
    writes: [],
    unexpected: [],
    tracked: 0,
    navigations: [],
    listCalls: [],
    selection: null,
    writable: false,
    trackingMode: 'Off',
    trackingModes: [],
    writeModes: [],
    insertedComments: [],
    insertedTables: [],
    tableChanges: [],
    comments: [],
    syncs: 0,
    xmlReads: 0,
  })
  const events = new Set()
  test.notify = () => {
    for (const listener of events) listener()
  }
  globalThis.Office = {
    onReady: async () => ({ host: 'Word', platform }),
    DocumentMode: { ReadWrite: 'readWrite', ReadOnly: 'readOnly' },
    AsyncResultStatus: { Succeeded: 'succeeded' },
    EventType: { DocumentSelectionChanged: 'selectionChanged' },
    context: {
      requirements: { isSetSupported: (set, minimum) => trackingAvailable || set !== 'WordApi' || minimum !== '1.4' },
      document: {
        mode: 'readWrite',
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
  function object(props = {}) {
    return new Proxy(
      {
        isNullObject: false,
        load(fields) {
          if (String(fields).includes('text')) test.reads++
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
            throw new Error('Unexpected Word method ' + String(key))
          }
        },
      },
    )
  }
  const absent = object({ isNullObject: true })
  const collection = items => object({ items, getFirstOrNullObject: () => items[0] ?? absent })
  const pending = []
  function queue(story, start, end, text, operation, xml) {
    if (!test.writable) {
      test.unexpected.push(operation)
      throw new Error('Unexpected Word write')
    }
    pending.push({ story, start, end, text, operation, xml })
  }
  const visible = text => text.replaceAll('\uFFFC', test.pictureMarker ?? '')
  function richText(xml) {
    const parsed = new globalThis.DOMParser().parseFromString(xml, 'application/xml')
    return [...parsed.getElementsByTagNameNS('*', 'p')].map(p => p.textContent).join('\r')
  }
  function range(story, start, end, paragraphs, ordinal = 0) {
    const result = object({
      start,
      end,
      paragraphs,
      parentBody: story.body,
      pages: collection((test.pages?.[ordinal] ?? [1]).map(index => ({ index }))),
      getRange(which) {
        if (which === 'Start') return range(story, start, start, paragraphs)
        if (which === 'End') return range(story, end, end, paragraphs)
        return result
      },
      expandTo(other) {
        return range(story, Math.min(start, other.start), Math.max(end, other.end), paragraphs)
      },
      compareLocationWith(other) {
        return {
          value:
            other.start === start && other.end === end
              ? 'Equal'
              : start >= other.start && end <= other.end
                ? 'Inside'
                : 'Outside',
        }
      },
      search(needle) {
        const matches = []
        const value = needle.replaceAll('^^', '^').replaceAll('^p', '\r').replaceAll('^t', '\t')
        if (value)
          for (
            let i = story.text.indexOf(value, start);
            i >= 0 && i + value.length <= end;
            i = story.text.indexOf(value, i + value.length)
          )
            matches.push(range(story, i, i + value.length, paragraphs))
        return collection(matches)
      },
      track() {
        test.tracked++
        return result
      },
      untrack() {
        test.tracked--
        return result
      },
      select(mode) {
        test.navigations.push({ story: story.name, start, end, mode })
        if (story.name === 'body') test.selection = [mode === 'End' ? end : start, mode === 'Start' ? start : end]
        test.notify()
      },
      getComments: () => collection(test.comments),
      insertComment(text) {
        queue(story, start, end, text, 'comment')
      },
      insertTable(rows, columns, position, values) {
        queue(story, start, end, { rows, columns, position, values }, 'table')
      },
      getOoxml() {
        test.xmlReads++
        return {
          value:
            '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:r><w:t>' +
            result.text +
            '</w:t></w:r></w:p>',
        }
      },
      insertText(text, mode) {
        queue(story, start, mode === 'Start' ? start : end, text, 'inline-' + mode)
      },
      insertOoxml(xml, mode) {
        queue(story, start, mode === 'Start' ? start : end, richText(xml), 'xml-' + mode, xml)
      },
      insertParagraph(text, mode) {
        return newParagraph(story, text, mode, start, end)
      },
      insertBreak(type, where) {
        queue(story, start, start, '\f', type + '-' + where)
      },
      delete() {
        queue(story, start, end, '', 'delete')
      },
    })
    Object.defineProperty(result, 'text', { get: () => visible(story.text.slice(start, end)) })
    Object.defineProperty(result, 'inlinePictures', {
      get() {
        const pictures = []
        for (let i = story.text.indexOf('\uFFFC', start); i >= 0 && i < end; i = story.text.indexOf('\uFFFC', i + 1))
          pictures.push(
            object({
              getRange: kind => range(story, i, i + 1, paragraphs).getRange(kind),
              width: 128,
              height: 96,
              altTextTitle: 'Diagram ' + i,
              altTextDescription: 'A confidential diagram',
              getBase64ImageSrc() {
                test.imageReads.push({ story: story.name, offset: i })
                return {
                  value:
                    test.pictureData ??
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
                }
              },
            }),
          )
        return collection(pictures)
      },
    })
    return result
  }
  function newParagraph(story, text, mode, start, end) {
    const before = mode === 'Before' || mode === 'Start'
    const position = before ? start : end
    const wrap = value => (before ? value + '\r' : '\r' + value)
    queue(story, position, position, wrap(text), 'paragraph-' + mode)
    const change = pending.at(-1)
    return object({
      getRange: () =>
        object({
          insertOoxml(xml) {
            change.xml = xml
            change.text = wrap(richText(xml))
          },
        }),
    })
  }
  const stories = {}
  function makeStory(name, value) {
    const story = { text: value, name }
    stories[name] = story
    const body = (story.body = object({
      type: name,
      getRange: () => range(story, 0, story.text.length, body.paragraphs),
      insertParagraph: (text, mode) => newParagraph(story, text, mode, 0, story.text.length),
    }))
    Object.defineProperty(body, 'inlinePictures', { get: () => body.getRange().inlinePictures })
    story.reset = value => {
      story.text = value
      const lists = new Map()
      let offset = 0
      const items = value.split('\r').map((line, i) => {
        const start = offset,
          end = start + line.length
        offset = end + 1
        const p = object({
          style: 'Normal',
          styleBuiltIn: 'Normal',
          leftIndent: 0,
          firstLineIndent: 0,
          outlineLevel: 10,
          tableNestingLevel: 0,
          listItemOrNullObject: absent,
          listOrNullObject: absent,
          getRange: () => range(story, start, end, collection([p]), i),
          delete() {
            queue(story, start, end + (end < story.text.length ? 1 : 0), '', 'delete-paragraph')
          },
          attachToList(id, level) {
            test.listCalls.push([i, id, level])
            p.listOrNullObject = lists.get(id)
            p.listItemOrNullObject = object({ level, listString: i + 1 + '.' })
            return p.listOrNullObject
          },
          startNewList() {
            const id = i + 1
            const levelTypes = []
            lists.set(
              id,
              object({
                id,
                levelTypes,
                setLevelNumbering: l => (levelTypes[l] = 'Number'),
                setLevelBullet: l => (levelTypes[l] = 'Bullet'),
              }),
            )
            return p.attachToList(id, 0)
          },
        })
        Object.defineProperty(p, 'listItem', { get: () => p.listItemOrNullObject })
        return p
      })
      body.paragraphs = collection(items)
    }
    story.reset(value)
    return story
  }
  const main = makeStory('body', 'Ship on Monday.')
  const body = main.body
  Object.defineProperty(test, 'text', {
    get: () => main.text,
    set: value => {
      main.reset(value)
    },
  })
  test.story = name => stories[name]?.text
  test.paragraph = i => body.paragraphs.items[i]
  test.setOutline = count => {
    main.reset(
      Array.from({ length: count }, (_, i) => (i % 48 === 0 ? 'Section ' + (i / 48 + 1) : 'Paragraph ' + (i + 1))).join(
        '\r',
      ),
    )
    body.paragraphs.items.forEach((p, i) => {
      if (i % 48 === 0) {
        p.outlineLevel = 1
        p.styleBuiltIn = 'Heading1'
      }
    })
  }
  const other = makeStory('otherCell', 'Adjacent')
  const cells = [other, main].map((story, cellIndex) => object({ rowIndex: 0, cellIndex, body: story.body }))
  const table = object({
    styleBuiltIn: 'TableGrid',
    addRows: (position, count) => queue(main, 0, 0, { position, count }, 'add-rows'),
    getCell: (row, col) => cells[col],
    getRange: () => body.getRange(),
  })
  Object.defineProperty(table, 'values', { get: () => [[other.text, main.text]] })
  body.tables = collection([table])
  test.setCell = () => {
    const p = body.paragraphs.items[0]
    p.tableNestingLevel = 1
    p.parentTableCell = cells[1]
    p.parentTable = table
  }
  body.footnotes = collection([{ body: makeStory('footnote', 'Source one').body }])
  body.endnotes = collection([{ body: makeStory('endnote', 'Notes at end').body }])
  const header = makeStory('header', 'Company header')
  const footer = makeStory('footer', 'Footer content')
  const sections = collection([
    { body, getHeader: () => header.body, getFooter: () => footer.body },
    { body: makeStory('section2', 'Part two').body },
  ])
  const document = object({
    properties: object({
      title: 'Shipment schedule',
      subject: 'Schedule',
      category: 'Operations',
      keywords: 'shipping',
      author: 'Extra Author',
    }),
    body,
    sections,
    protectionType,
    getSelection() {
      const [from, to] = test.selection ?? [0, main.text.length]
      const selection = range(main, from, to, body.paragraphs)
      selection.load = fields => {
        if (String(fields).includes('text')) test.selectionReads++
        return selection
      }
      return selection
    },
  })
  Object.defineProperty(document, 'changeTrackingMode', {
    get: () => test.trackingMode,
    set(mode) {
      test.trackingModes.push(mode)
      test.trackingMode = mode
    },
  })
  const context = object({
    document,
    async sync() {
      test.syncs++
      if (test.failRead && test.reads && !pending.length)
        throw Object.assign(new Error('Failed read'), { code: test.failRead })
      for (const change of pending.splice(0)) {
        const { story, start, end, text, xml, operation } = change
        test.writeModes.push(test.trackingMode)
        if (operation === 'comment') {
          test.insertedComments.push({ start, end, text })
          continue
        }
        if (operation === 'table') {
          test.insertedTables.push({ start, end, ...text })
          continue
        }
        if (operation === 'add-rows') {
          test.tableChanges.push({ operation, ...text })
          continue
        }
        test.writes.push({ start, end, text, operation, story: story.name })
        if (xml) test.insertedXml = xml
        story.text = story.text.slice(0, start) + text + story.text.slice(end)
        if (test.pauseWrite) {
          test.pauseWrite = false
          await new Promise(resolve => {
            test.resumeWrite = resolve
          })
        }
        if (test.failAfterWrite) throw Object.assign(new Error('Simulated sync failure'), { code: 'GeneralException' })
      }
    },
  })
  globalThis.Word = new Proxy(
    { run: async (...args) => args.at(-1)(context) },
    { get: (target, key) => Reflect.get(target, key) ?? { prototype: object() } },
  )
}
export function wordFixture(protectionType = 'NoProtection', platform = 'PC', trackingAvailable = true) {
  return (
    '(' + installWordFixture.toString() + ')(...' + JSON.stringify([protectionType, platform, trackingAvailable]) + ')'
  )
}
