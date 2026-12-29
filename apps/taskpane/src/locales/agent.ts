const names: Record<string, string> = {
  read_document: 'Read Word text and structure',
  read_images: 'Read inline pictures',
  navigate_source: 'Navigate in Word',
  edit_text: 'Edit Word text',
  inspect_table: 'Inspect a table',
  read_properties: 'Read document properties',
  read_comments: 'Read comments',
  add_comment: 'Add a comment',
  find_replace: 'Find and replace',
  create_table: 'Create a table',
  edit_table: 'Edit a table',
  insert_content: 'Insert text or Markdown',
  organize: 'Organize headings, paragraphs and lists',
  replace_cell: 'Update a table cell',
  move_paragraph: 'Move a paragraph',
  get_datetime: 'Get date and time',
  calculate: 'Calculate expressions',
}

export function agentToolLabel(name: string): string {
  return Object.hasOwn(names, name) ? names[name]! : name.replaceAll('_', ' ')
}
