import { type DiagnosticDriver, ProductionOfficeAdapter } from './adapter.ts'
import { primitiveRegistry } from './capabilities.ts'
import { OfficeFailure } from './errors.ts'
import { loadOfficeScript } from './script-loader.ts'
import type { HostPlatform, OfficeEnvironment } from './types.ts'

function available(): boolean {
  return typeof Office !== 'undefined' && typeof Office.onReady === 'function'
}
function memberPresent(owner: unknown, name: string, method: boolean): boolean {
  try {
    return (
      typeof owner === 'object' &&
      owner !== null &&
      name in owner &&
      (!method || typeof Reflect.get(owner, name) === 'function')
    )
  } catch {
    return false
  }
}
/** Actual Office driver: only capability reflection and optional protection metadata are loaded. */
export function createDiagnosticDriver(platform: HostPlatform): DiagnosticDriver {
  const supports: DiagnosticDriver['supports'] = (set, version) => {
    if (!available() || typeof Office.context?.requirements?.isSetSupported !== 'function') return false
    return Office.context.requirements.isSetSupported(set, version) === true
  }
  return {
    supports,
    async inspect() {
      if (!available()) throw new OfficeFailure('script_missing')
      if (!supports('WordApi', '1.3')) return { members: {}, mode: 'unknown', protection: undefined }
      if (typeof Word === 'undefined' || typeof Word.run !== 'function') throw new OfficeFailure('unsupported_api')
      return await Word.run(async context => {
        const hostDocument = context.document,
          body = hostDocument.body
        const owners: Record<string, unknown> = {
          Document: hostDocument,
          RequestContext: context,
          Body: body,
          Range: hostDocument.getSelection(),
          Page: Word.Page?.prototype,
          PageCollection: Word.PageCollection?.prototype,
          InlinePicture: Word.InlinePicture?.prototype,
          Paragraph: body.paragraphs.getFirstOrNullObject(),
          List: Word.List?.prototype,
          ListItem: Word.ListItem?.prototype,
          StyleCollection: Word.StyleCollection?.prototype,
          Style: Word.Style?.prototype,
          Table: Word.Table?.prototype,
          TableRow: Word.TableRow?.prototype,
          TableCell: Word.TableCell?.prototype,
          Section: Word.Section?.prototype,
          SectionCollection: Word.SectionCollection?.prototype,
          TrackedChange: Word.TrackedChange?.prototype,
          NoteItem: Word.NoteItem?.prototype,
          NoteItemCollection: Word.NoteItemCollection?.prototype,
        }
        const members: Record<string, boolean> = {}
        for (const group of primitiveRegistry)
          for (const member of group.members) {
            const [className, memberName] = member.split('.')
            members[member] = memberPresent(
              owners[className ?? ''],
              (memberName ?? '').replace('()', ''),
              member.endsWith('()'),
            )
          }
        const inspectProtection =
          platform !== 'web' &&
          platform !== 'unknown' &&
          supports('WordApiDesktop', '1.4') &&
          members['Document.protectionType'] === true
        if (inspectProtection) hostDocument.load('protectionType')
        // Validate the read-only object paths. No text, URL, title, selection content or user IDs.
        await context.sync()
        const mode = Office.context.document.mode
        return {
          members,
          mode:
            mode === Office.DocumentMode.ReadOnly
              ? 'read_only'
              : mode === Office.DocumentMode.ReadWrite
                ? 'read_write'
                : 'unknown',
          protection: inspectProtection ? hostDocument.protectionType : undefined,
        }
      })
    },
  }
}
export function createProductionEnvironment(doc: Document): OfficeEnvironment {
  const adapters = new Set<ProductionOfficeAdapter>()
  return {
    loadScript: signal => loadOfficeScript(doc, available, signal),
    async onReady() {
      if (!available()) throw new OfficeFailure('script_missing')
      return await Office.onReady()
    },
    createAdapter(platform) {
      const adapter = new ProductionOfficeAdapter(createDiagnosticDriver(platform), platform)
      adapters.add(adapter)
      return adapter
    },
    dispose() {
      for (const adapter of adapters) adapter.dispose()
      adapters.clear()
    },
  }
}
