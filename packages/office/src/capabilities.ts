import type { ApiFact, HostPlatform, OfficeReport } from './types.ts'
import { emptyNativeCapabilities } from './types.ts'

export const plannedWordApiMinimum = '1.3'

export function supportsPageNumbers(report: OfficeReport): boolean {
  return report.apiFacts.some(fact => fact.id === 'C32' && fact.available)
}
export const primitiveRegistry = [
  {
    id: 'C35',
    label: 'Read inline pictures',
    set: 'WordApi',
    minimum: '1.2',
    core: false,
    members: ['Range.inlinePictures', 'Body.inlinePictures', 'InlinePicture.getBase64ImageSrc()'],
  },
  { id: 'C33', label: 'Add comments', set: 'WordApi', minimum: '1.4', core: false, members: ['Range.insertComment()'] },
  {
    id: 'C34',
    label: 'Table structure',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Range.insertTable()',
      'Table.addRows()',
      'Table.addColumns()',
      'Table.deleteRows()',
      'Table.deleteColumns()',
    ],
  },
  {
    id: 'C32',
    label: 'Physical page numbers',
    set: 'WordApiDesktop',
    minimum: '1.2',
    core: false,
    members: ['Range.pages', 'PageCollection.load()', 'PageCollection.items', 'Page.index'],
  },
  {
    id: 'C31',
    label: 'Inline picture boundaries',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Range.inlinePictures', 'InlinePicture.getRange()'],
  },
  {
    id: 'C29',
    label: 'Document properties',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Document.properties'],
  },
  { id: 'C30', label: 'Range comments', set: 'WordApi', minimum: '1.4', core: false, members: ['Range.getComments()'] },
  {
    id: 'C28',
    label: 'Exact table cell',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Paragraph.parentTableCell', 'TableCell.body', 'TableCell.rowIndex', 'TableCell.cellIndex'],
  },
  {
    id: 'C27',
    label: 'Paragraph moves',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Paragraph.delete()', 'Range.insertParagraph()'],
  },
  {
    id: 'C26',
    label: 'Paragraph and table styles',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Paragraph.style',
      'Paragraph.styleBuiltIn',
      'Paragraph.leftIndent',
      'Paragraph.firstLineIndent',
      'ListItem.level',
      'List.id',
      'Table.styleBuiltIn',
    ],
  },
  {
    id: 'C24',
    label: 'Text editing',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Range.expandTo()', 'Range.delete()', 'Range.insertText()'],
  },
  {
    id: 'C21',
    label: 'Structural reads',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Body.type',
      'Body.getRange()',
      'Paragraph.outlineLevel',
      'Paragraph.leftIndent',
      'Paragraph.firstLineIndent',
      'Paragraph.listItemOrNullObject',
      'Paragraph.listOrNullObject',
      'Paragraph.tableNestingLevel',
      'Paragraph.parentTable',
      'List.levelTypes',
      'ListItem.level',
      'ListItem.listString',
      'Table.getRange()',
      'Range.parentBody',
      'Range.paragraphs',
      'Range.track()',
      'Range.untrack()',
    ],
  },
  {
    id: 'C22',
    label: 'Section traversal',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Document.sections', 'Section.body', 'SectionCollection.load()', 'SectionCollection.items'],
  },
  {
    id: 'C23',
    label: 'Note traversal',
    set: 'WordApi',
    minimum: '1.5',
    core: false,
    members: ['NoteItem.type', 'NoteItemCollection.load()', 'NoteItemCollection.items'],
  },
  {
    id: 'C03',
    label: 'Body and selection',
    set: 'WordApi',
    minimum: '1.1',
    core: true,
    members: ['Document.body', 'Document.getSelection()', 'Body.getRange()', 'Range.text', 'Range.load()'],
  },
  {
    id: 'C04',
    label: 'Exact ranges and navigation',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Range.search()',
      'Range.getRange()',
      'Paragraph.getRange()',
      'Range.compareLocationWith()',
      'Range.select()',
    ],
  },
  {
    id: 'C05',
    label: 'Text and styles',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Range.insertText()', 'Range.insertParagraph()', 'Range.insertBreak()', 'Paragraph.styleBuiltIn'],
  },
  {
    id: 'C06',
    label: 'Native lists',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Paragraph.startNewList()',
      'Paragraph.attachToList()',
      'Paragraph.listItem',
      'List.setLevelBullet()',
      'List.setLevelNumbering()',
    ],
  },
  {
    id: 'C07',
    label: 'Simple tables',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Body.tables', 'Table.values', 'Table.getCell()'],
  },
  {
    id: 'C08',
    label: 'Rich content primitives',
    set: 'WordApi',
    minimum: '1.1',
    core: false,
    members: ['Range.insertOoxml()', 'Range.getOoxml()'],
  },
  {
    id: 'C10',
    label: 'Header and footer scopes',
    set: 'WordApi',
    minimum: '1.1',
    core: false,
    members: ['Document.sections', 'Section.getHeader()', 'Section.getFooter()'],
  },
  {
    id: 'C11',
    label: 'Tracking mode',
    set: 'WordApi',
    minimum: '1.4',
    core: false,
    members: ['Document.changeTrackingMode'],
  },
  {
    id: 'C12',
    label: 'Revision processing',
    set: 'WordApi',
    minimum: '1.6',
    core: false,
    members: [
      'Body.getTrackedChanges()',
      'Range.getTrackedChanges()',
      'Paragraph.getTrackedChanges()',
      'TrackedChange.accept()',
      'TrackedChange.reject()',
      'TrackedChange.getRange()',
      'TrackedChange.author',
      'TrackedChange.date',
      'TrackedChange.text',
      'TrackedChange.type',
    ],
  },
  {
    id: 'C15',
    label: 'Desktop protection inspection',
    set: 'WordApiDesktop',
    minimum: '1.4',
    core: false,
    members: ['Document.protectionType'],
  },
  {
    id: 'C16',
    label: 'Notes',
    set: 'WordApi',
    minimum: '1.5',
    core: false,
    members: ['Body.footnotes', 'Body.endnotes', 'NoteItem.body', 'NoteItem.reference'],
  },
  {
    id: 'C18',
    label: 'Batch lifecycle',
    set: 'WordApi',
    minimum: '1.1',
    core: true,
    members: ['Document.load()', 'RequestContext.sync()'],
  },
] as const
export type RequirementProbe = (set: 'WordApi' | 'WordApiDesktop', minimum: string) => boolean
export function platformFrom(value: unknown): HostPlatform {
  return value === 'PC' ? 'windows' : value === 'Mac' ? 'mac' : value === 'OfficeOnline' ? 'web' : 'unknown'
}
export function inspectApiFacts(supports: RequirementProbe, members: Readonly<Record<string, boolean>>): ApiFact[] {
  return primitiveRegistry.map(group => {
    let supported = false
    try {
      supported = supports(group.set, group.minimum) === true
    } catch {
      /* Unknown support never grants capability. */
    }
    const missingMembers = group.members.filter(member => members[member] !== true)
    return {
      ...group,
      missingMembers,
      available: supported && missingMembers.length === 0,
      reason: !supported ? 'requirement_missing' : missingMembers.length ? 'member_missing' : 'available',
    }
  })
}
export function createOfficeReport(
  platform: HostPlatform,
  supports: RequirementProbe,
  members: Readonly<Record<string, boolean>>,
  mode: 'read_only' | 'read_write' | 'unknown',
  protectionValue: unknown,
): OfficeReport {
  const apiFacts = inspectApiFacts(
      (set, minimum) => !(set === 'WordApiDesktop' && platform === 'web') && supports(set, minimum),
      members,
    ),
    available = (id: string) => apiFacts.find(fact => fact.id === id)?.available === true
  let baseline = false
  try {
    baseline = supports('WordApi', plannedWordApiMinimum) === true
  } catch {
    /* fail closed */
  }
  const protection = !available('C15')
    ? 'not_checked'
    : protectionValue === 'NoProtection'
      ? 'none'
      : typeof protectionValue === 'string' &&
          ['AllowOnlyRevisions', 'AllowOnlyComments', 'AllowOnlyFormFields', 'AllowOnlyReading'].includes(
            protectionValue,
          )
        ? 'restricted'
        : 'unknown'
  return {
    schemaVersion: 1,
    kind: 'office_diagnostics',
    source: 'production',
    host: 'Word',
    platform,
    coreReady: platform !== 'unknown' && baseline && apiFacts.filter(fact => fact.core).every(fact => fact.available),
    access: mode === 'read_only' ? 'read_only' : protection === 'restricted' ? 'protected' : mode,
    protection,
    nativeCapabilities: {
      ...emptyNativeCapabilities(),
      read: available('C03'),
      plainTextEdits: available('C04') && available('C05'),
      richInsert: available('C08'),
      formatting: available('C05'),
      trackingMode: available('C11'),
      revisions: available('C12'),
      headersFooters: available('C10'),
      protectionInspection: available('C15') && platform !== 'web',
    },
    apiFacts,
  }
}
