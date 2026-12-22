import { z } from 'zod'

import {
  AgentFailure,
  type AgentPermissions,
  type AgentToolReply,
  type ToolContext,
  type ToolRisk,
} from './agent-contracts.ts'
import type { ModelJsonSchema, ToolDefinition } from './provider-io.ts'
import { cloneJson, decodeContract, IdSchema } from './validation.ts'

/** One declaration drives the provider contract, local argument parser, controls and dispatch. */
export interface AgentTool<S extends z.ZodObject = z.ZodObject> {
  name: string
  description: string
  instructions?: string
  inputSchema: S
  risk: ToolRisk
  requires?: readonly string[]
  capability?: string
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
  get tools(): readonly AgentTool[] {
    return [...this.entries.values()]
  }
  get(name: string): AgentTool {
    const tool = this.entries.get(name)
    if (!tool) throw new AgentFailure('agent_invalid_call')
    return tool
  }
  enabled(tool: AgentTool, policy: AgentPermissions): boolean {
    if (tool.capability && !policy.capabilities?.includes(tool.capability)) return false
    if (tool.risk !== 'utility' && !policy.documentRead) return false
    if (tool.risk === 'write_preview' && !policy.writeProposal) return false
    if (
      tool.risk === 'write_direct' &&
      (!policy.writeProposal ||
        !policy.reviewedExecution ||
        !policy.tools.some(name => this.entries.get(name)?.risk === 'write_preview'))
    )
      return false
    return (tool.requires ?? []).every(name => policy.tools.includes(name) && this.entries.has(name))
  }
  allowed(policy: AgentPermissions): AgentTool[] {
    // Prune transitively if a prerequisite is missing on this host or has been disabled.
    let candidates = this.tools.filter(t => policy.tools.includes(t.name))
    for (;;) {
      const active = { ...policy, tools: candidates.map(t => t.name) }
      const allowed = candidates.filter(t => this.enabled(t, active))
      if (allowed.length === candidates.length) return allowed
      candidates = allowed
    }
  }
  definitions(policy: AgentPermissions): ToolDefinition[] {
    return this.allowed(policy).map(tool => {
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
