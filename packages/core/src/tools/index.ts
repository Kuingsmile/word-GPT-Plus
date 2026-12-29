import { ToolRegistry } from '../tool-registry.ts'
import {
  addComment,
  createTable,
  editTable,
  editText,
  findReplace,
  insertContent,
  moveParagraph,
  organize,
  replaceCell,
} from './editing.ts'
import { inspectTable, navigateSource, readComments, readDocument, readProperties } from './reading.ts'
import { calculator, dateTime } from './utility.ts'

export const agentTools = new ToolRegistry([
  readDocument,
  navigateSource,
  inspectTable,
  readProperties,
  readComments,
  addComment,
  findReplace,
  createTable,
  editTable,
  editText,
  insertContent,
  organize,
  replaceCell,
  moveParagraph,
  dateTime,
  calculator,
])
