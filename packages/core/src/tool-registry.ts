import { z } from 'zod'

import { AgentFailure, type AgentToolReply, type ToolContext, type ToolKind } from './agent-contracts.ts'
import type { ModelJsonSchema, ToolDefinition } from './provider-io.ts'
import { cloneJson, decodeContract, IdSchema } from './validation.ts'

/** One declaration drives the provider contract, local argument parser, controls and dispatch. */
export interface AgentTool<S extends z.ZodObject = z.ZodObject> {
  name: string
  description: string
  inputSchema: S
  kind: ToolKind
  execute(args: z.output<S>, ctx: ToolContext): AgentToolReply | Promise<AgentToolReply>
}

export function defineTool<S extends z.ZodObject>(tool: AgentTool<S>): AgentTool<S> {
  return tool
}

// Project only the portable subset shared by all adapters. Keep refinements on the local Zod schema.
function portable(schema: z.core.JSONSchema.JSONSchema | boolean): ModelJsonSchema {
  if (typeof schema === 'boolean') throw new Error('unsupported_tool_schema')
  const { type, description, properties, items, required } = schema
  if (!type || Array.isArray(type) || schema.$ref || schema.anyOf || schema.oneOf)
    throw new Error('unsupported_tool_schema')
  const result: ModelJsonSchema = { type }
  if (description) result.description = description
  if (schema.enum) result.enum = schema.enum as ModelJsonSchema['enum']
  if (type === 'object') {
    result.properties = Object.fromEntries(
      Object.entries(properties ?? {}).map(([key, value]) => [key, portable(value)]),
    )
    result.additionalProperties = false
    if (required?.length) result.required = required
  }
  if (type === 'array') {
    if (!items || Array.isArray(items)) throw new Error('unsupported_tool_schema')
    result.items = portable(items)
  }
  return result
}

export class ToolRegistry {
  private readonly entries = new Map<string, AgentTool>()
  private readonly schemas = new Map<string, ToolDefinition>()
  constructor(tools: readonly AgentTool[] = []) {
    for (const tool of tools) this.register(tool)
  }
  register<S extends z.ZodObject>(tool: AgentTool<S>): this {
    if (!IdSchema.safeParse(tool.name).success || this.entries.has(tool.name)) throw new Error('invalid_tool_name')
    this.entries.set(tool.name, tool)
    return this
  }
  available(connected: boolean): readonly AgentTool[] {
    return [...this.entries.values()].filter(tool => connected || tool.kind === 'utility')
  }
  get(name: string): AgentTool {
    const tool = this.entries.get(name)
    if (!tool) throw new AgentFailure('agent_invalid_call')
    return tool
  }
  definitions(connected: boolean): ToolDefinition[] {
    return this.available(connected).map(tool => {
      let definition = this.schemas.get(tool.name)
      if (!definition) {
        const inputSchema = portable(z.toJSONSchema(tool.inputSchema, { io: 'input', target: 'draft-7' }))
        definition = { name: tool.name, description: tool.description, inputSchema }
        this.schemas.set(tool.name, definition)
      }
      return cloneJson(definition)
    })
  }
  parse(tool: AgentTool, argumentsJson: string) {
    try {
      return decodeContract(tool.inputSchema, argumentsJson)
    } catch {
      throw new AgentFailure('agent_invalid_call')
    }
  }
}
