import type { ContextScope, WordFeature } from '@word-gpt-plus/core'

import type { ApiFact, HostPlatform, OfficeReport } from './types.ts'
import { emptyNativeCapabilities } from './types.ts'

export const plannedWordApiMinimum = '1.3'

export function documentAccess(report: OfficeReport) {
  const available = (id: string) => report.apiFacts.some(fact => fact.id === id && fact.available)
  const supportedScopes: ContextScope['mode'][] = []
  if (available('C21') && report.nativeCapabilities.read) {
    supportedScopes.push('selection', 'document')
    if (available('C22')) supportedScopes.push('section')
    if (available('C10') && available('C22')) supportedScopes.push('header', 'footer')
    if (available('C16') && available('C23')) supportedScopes.push('footnote', 'endnote')
  }
  const planningAvailable =
    report.access === 'read_write' &&
    report.protection !== 'restricted' &&
    supportedScopes.length > 0 &&
    (report.nativeCapabilities.plainTextEdits || report.nativeCapabilities.formatting)
  const features: WordFeature[] = []
  if (available('C32') && (report.platform === 'windows' || report.platform === 'mac')) features.push('pages')
  if (available('C29')) features.push('properties')
  if (available('C30')) features.push('comments')
  if (available('C28')) features.push('cell')
  if (available('C25') && report.nativeCapabilities.richInsert) features.push('insertion')
  if (available('C26') && report.nativeCapabilities.formatting) features.push('organization')
  if (
    planningAvailable &&
    (report.platform === 'windows' || report.platform === 'mac') &&
    report.protection === 'none' &&
    report.nativeCapabilities.protectionInspection &&
    ['C11', 'C13', 'C14', 'C24'].every(available)
  )
    features.push('execution')
  return { supportedScopes, planningAvailable, features }
}
export const primitiveRegistry = [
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
    label: 'Guarded paragraph moves',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Paragraph.delete()', 'Range.insertParagraph()'],
  },
  {
    id: 'C26',
    label: 'Scoped organization',
    set: 'WordApi',
    minimum: '1.6',
    core: false,
    members: [
      'Paragraph.style',
      'Paragraph.leftIndent',
      'Paragraph.firstLineIndent',
      'Paragraph.getPreviousOrNullObject()',
      'ListItem.level',
      'List.id',
      'Style.type',
      'Table.styleBuiltIn',
      'Document.getStyles()',
      'StyleCollection.getByNameOrNullObject()',
    ],
  },
  {
    id: 'C25',
    label: 'Guarded new content boundaries',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: ['Paragraph.getPreviousOrNullObject()', 'Range.insertOoxml()', 'Range.insertParagraph()'],
  },
  {
    id: 'C24',
    label: 'Guarded text execution',
    set: 'WordApi',
    minimum: '1.6',
    core: false,
    members: ['Range.expandTo()', 'Range.delete()', 'Range.parentContentControlOrNullObject'],
  },
  {
    id: 'C21',
    label: 'Bounded structural reads',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Body.type',
      'Body.getRange()',
      'Body.parentBodyOrNullObject',
      'Paragraph.outlineLevel',
      'Paragraph.leftIndent',
      'Paragraph.firstLineIndent',
      'Paragraph.getNextOrNullObject()',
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
    label: 'Bounded section traversal',
    set: 'WordApi',
    minimum: '1.3',
    core: false,
    members: [
      'Document.sections',
      'Section.body',
      'SectionCollection.load()',
      'SectionCollection.items',
      'Section.getNextOrNullObject()',
      'SectionCollection.getFirstOrNullObject()',
    ],
  },
  {
    id: 'C23',
    label: 'Bounded note traversal',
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
    members: ['Document.body', 'Document.getSelection()', 'Body.paragraphs', 'Range.text'],
  },
  {
    id: 'C04',
    label: 'Exact ranges and navigation',
    set: 'WordApi',
    minimum: '1.3',
    core: true,
    members: [
      'Body.search()',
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
    core: true,
    members: [
      'Range.insertText()',
      'Range.insertParagraph()',
      'Range.insertBreak()',
      'Range.font',
      'Paragraph.styleBuiltIn',
    ],
  },
  {
    id: 'C06',
    label: 'Native lists',
    set: 'WordApi',
    minimum: '1.3',
    core: true,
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
    core: true,
    members: ['Body.insertTable()', 'Range.insertTable()', 'Table.rows', 'TableRow.cells'],
  },
  {
    id: 'C08',
    label: 'Rich content primitives',
    set: 'WordApi',
    minimum: '1.1',
    core: true,
    members: ['Range.insertHtml()', 'Range.insertOoxml()', 'Range.getHtml()', 'Range.getOoxml()'],
  },
  {
    id: 'C09',
    label: 'Inline images',
    set: 'WordApi',
    minimum: '1.2',
    core: true,
    members: ['Range.insertInlinePictureFromBase64()', 'Body.inlinePictures'],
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
    id: 'C13',
    label: 'Rich annotation inspection',
    set: 'WordApi',
    minimum: '1.4',
    core: false,
    members: ['Range.fields', 'Range.getComments()', 'Range.getBookmarks()', 'Range.getReviewedText()'],
  },
  {
    id: 'C14',
    label: 'Session-local paragraph IDs',
    set: 'WordApi',
    minimum: '1.6',
    core: false,
    members: ['Paragraph.uniqueLocalId', 'Document.getParagraphByUniqueLocalId()'],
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
      richInsert: ['C06', 'C07', 'C08', 'C09'].every(available),
      formatting: available('C05'),
      trackingMode: available('C11'),
      revisions: available('C12'),
      headersFooters: available('C10'),
      protectionInspection: available('C15') && platform !== 'web',
    },
    apiFacts,
    enabledDocumentTools: [],
  }
}
