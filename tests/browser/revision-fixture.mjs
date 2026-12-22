// Serialized with the isolated Word fixture. Never reads a local document.
export function revisionFixture(test, object, span) {
  const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const utc = 'http://schemas.microsoft.com/office/word/2023/wordml/word16du'
  const pkg = 'http://schemas.microsoft.com/office/2006/xmlPackage'
  const date = '2026-01-01T15:30:00Z'
  const author = 'Synthetic Reviewer'
  const run = text => '<w:r><w:t>' + text + '</w:t></w:r>'
  const emoji = '<w:rPr><w:rFonts w:ascii="Segoe UI Emoji" w:hAnsi="Segoe UI Emoji" w:cs="Segoe UI Emoji"/></w:rPr>'
  function addedRun(text) {
    return text === '🌙' ? '<w:r>' + emoji + '<w:t>' + text + '</w:t></w:r>' : run(text)
  }
  function wrap(markup) {
    const view = test.reads % 2 ? '<w:view w:val="normal"/>' : ''
    return (
      '<pkg:package xmlns:pkg="' +
      pkg +
      '" xmlns:w="' +
      main +
      '" xmlns:w16du="' +
      utc +
      '">' +
      '<pkg:part pkg:name="/word/document.xml"><pkg:xmlData><w:document><w:body><w:p>' +
      markup +
      '</w:p></w:body></w:document></pkg:xmlData></pkg:part>' +
      '<pkg:part pkg:name="/word/settings.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml">' +
      '<pkg:xmlData><w:settings>' +
      view +
      '</w:settings></pkg:xmlData></pkg:part></pkg:package>'
    )
  }
  let active
  const queued = []
  test.trackingMode = 'Off'
  test.modeWrites = []
  test.reviewWrites = []
  function revision(kind, text, from, to) {
    return object({
      type: kind,
      text,
      author: test.changedReviewer ? 'New author' : author,
      date: new Date(date),
      getRange: () => span(from, to),
      accept: () => queued.push(['accept', kind]),
      reject: () => queued.push(['reject', kind]),
    })
  }
  return {
    get items() {
      if (!active) return []
      const { added, deleted, start } = active
      const end = start + added.length
      return [
        ...(deleted ? [revision('Deleted', deleted, end, end)] : []),
        ...(added ? [revision('Added', added, start, end)] : []),
      ]
    },
    record({ start, end, text }) {
      if (test.trackingMode === 'Off') return
      if (!test.allowTracking || active) throw new Error('Unexpected tracked write')
      active = {
        before: test.text,
        added: text,
        deleted: test.text.slice(start, end),
        start,
        left: test.text.slice(0, start),
        right: test.text.slice(end),
      }
    },
    settle() {
      if (!queued.length) return
      if (!active || queued.length !== this.items.length || !queued.every(item => item[0] === queued[0][0]))
        throw new Error('Unexpected revision review')
      if (queued[0][0] === 'reject') test.text = active.before
      test.reviewWrites.push(...queued.splice(0))
      active = undefined
    },
    reviewed(version) {
      if (!active) return test.text
      if (version === 'Original') return active.before
      if (test.showMarkup) return active.left + active.added + active.deleted + active.right
      return test.text
    },
    xml() {
      if (!active) {
        if (!test.allowTracking && !test.emojiFont) return null
        const parts = test.text.split('🌙')
        return wrap(parts.map(run).join(addedRun('🌙')))
      }
      const { left, added, deleted, right } = active
      const meta = ' w:author="' + author + '" w:date="2026-01-01T08:30:00Z" w16du:dateUtc="' + date + '"'
      const ins = added ? '<w:ins w:id="0"' + meta + '>' + addedRun(added) + '</w:ins>' : ''
      const del = deleted
        ? '<w:del w:id="1"' + meta + '><w:r w:rsidDel="001AEFF3"><w:delText>' + deleted + '</w:delText></w:r></w:del>'
        : ''
      return wrap(run(left) + ins + del + run(right))
    },
  }
}
