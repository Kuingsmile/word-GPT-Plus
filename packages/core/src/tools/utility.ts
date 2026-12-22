import { z } from 'zod'

import { toolResult } from '../agent-contracts.ts'
import { defineTool } from '../tool-registry.ts'

export const dateTime = defineTool({
  name: 'get_datetime',
  risk: 'utility',
  description: 'Current date and time in UTC and a local or IANA time zone.',
  inputSchema: z.strictObject({ timeZone: z.string().max(80).optional() }),
  execute({ timeZone }) {
    const now = new Date()
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'full', timeStyle: 'long' })
    return toolResult({
      utc: now.toISOString(),
      timeZone: formatter.resolvedOptions().timeZone,
      local: formatter.format(now),
    })
  },
})

/** Small arithmetic grammar. Only numbers, parentheses and the four basic operators are tokens. */
function calculate(expression: string): number {
  const tokens = expression.match(/(?:\d+(?:\.\d*)?|\.\d+)|[^\s]/gu) ?? []
  let index = 0
  function atom(): number {
    const token = tokens[index++]
    if (token === '(') {
      const value = sum()
      if (tokens[index++] !== ')') throw new Error('invalid_expression')
      return value
    }
    if (token === '-' || token === '+') return (token === '-' ? -1 : 1) * atom()
    if (!token || !Number.isFinite(Number(token))) throw new Error('invalid_expression')
    return Number(token)
  }
  function product() {
    let value = atom()
    while (tokens[index] === '*' || tokens[index] === '/')
      value = tokens[index++] === '*' ? value * atom() : value / atom()
    return value
  }
  function sum() {
    let value = product()
    while (tokens[index] === '+' || tokens[index] === '-')
      value = tokens[index++] === '+' ? value + product() : value - product()
    return value
  }
  const result = sum()
  if (index !== tokens.length || !Number.isFinite(result)) throw new Error('invalid_expression')
  return result
}

export const calculator = defineTool({
  name: 'calculate',
  risk: 'utility',
  description: 'Evaluate decimal arithmetic with +, -, *, / and parentheses.',
  inputSchema: z.strictObject({ expression: z.string().min(1).max(512) }),
  execute({ expression }) {
    return toolResult({ value: calculate(expression) })
  },
})
