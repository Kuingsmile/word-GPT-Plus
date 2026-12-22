const names: Record<string, string> = {
  read_document: 'Read the chosen scope',
  navigate_source: 'Navigate live sources',
  propose_edits: 'Create edit previews',
  inspect_table: 'Inspect the selected table cell',
  read_properties: 'Read document properties',
  read_comments: 'Read comments in range',
  insert_content: 'Insert text or Markdown',
  organize: 'Organize headings, paragraphs and lists',
  replace_cell: 'Update a table cell',
  execute_approved: 'Apply edit plans',
  get_datetime: 'Get date and time',
  calculate: 'Calculate expressions',
}

export function agentToolLabel(name: string): string {
  return Object.hasOwn(names, name) ? names[name]! : name.replaceAll('_', ' ')
}

export const agentRecovery: Record<string, string> = {
  agent_steps: 'The agent reached its step limit. Start a smaller task or adjust the limit in Preferences.',
  agent_timeout: 'The agent reached its time limit. Check the document and edit history before starting another task.',
  agent_context: 'The agent ran out of space for evidence. Select a shorter passage or start a new chat.',
  agent_output: 'The agent returned too much text. Ask for a smaller change.',
  agent_loop: 'Repeated tool failures stopped the agent. Check the selected range before trying again.',
  agent_invalid_call: 'The model requested an invalid action. Review the tool permissions and start a new task.',
  agent_stale: 'The document or permissions changed. Review the current selection and start a new task.',
}
