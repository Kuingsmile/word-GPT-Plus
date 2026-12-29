import { ToolRegistry } from '../tool-registry.ts'
import { editText, insertContent, moveParagraph, organize, replaceCell } from './editing.ts'
import { inspectTable, navigateSource, readComments, readDocument, readProperties } from './reading.ts'
import { calculator, dateTime } from './utility.ts'

export const agentTools = new ToolRegistry([
  readDocument,
  navigateSource,
  inspectTable,
  readProperties,
  readComments,
  editText,
  insertContent,
  organize,
  replaceCell,
  moveParagraph,
  dateTime,
  calculator,
])
