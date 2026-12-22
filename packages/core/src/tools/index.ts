import { ToolRegistry } from '../tool-registry.ts'
import { executeApproved, insertContent, organize, proposeEdits, replaceCell } from './editing.ts'
import { inspectTable, navigateSource, readComments, readDocument, readProperties } from './reading.ts'
import { calculator, dateTime } from './utility.ts'

export const agentTools = new ToolRegistry([
  readDocument,
  navigateSource,
  inspectTable,
  readProperties,
  readComments,
  proposeEdits,
  insertContent,
  organize,
  replaceCell,
  executeApproved,
  dateTime,
  calculator,
])
