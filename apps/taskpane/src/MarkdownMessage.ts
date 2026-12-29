import { type InsertionMode, safeContentUrl, type Settings, type WordEdit } from '@word-gpt-plus/core'
import { parseMessageMarkdown } from '@word-gpt-plus/core/markdown'
import { defineComponent, h, type PropType, type VNodeChild } from 'vue'

import AppIcon from './AppIcon.vue'
import { insertLabels, positions } from './locales/word.ts'
import { useUiLanguage } from './ui-language.ts'

type Token = ReturnType<typeof parseMessageMarkdown>[number]
type Children = VNodeChild[]
const elements = new Set([
  'p',
  'strong',
  'em',
  's',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'th',
  'td',
  'tr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
])
interface Actions {
  insertBlock: (token: Token) => VNodeChild
  citations: readonly string[]
  cite: (label: string) => void
  copy: (source: string) => void
  copyLabel: string
}

/** Construct Vue nodes from an allowlist. Untrusted markup, attributes and image URLs never reach the DOM. */
function renderTokens(tokens: Token[], actions: Actions): Children {
  const result: Children = []
  const parents: Children[] = []
  let children = result
  let inLink = false
  for (const token of tokens) {
    const { type, content } = token
    if (type === 'inline') {
      children.push(...renderTokens(token.children ?? [], actions))
    } else if (type === 'text') {
      if (!actions.citations.length || inLink) children.push(content)
      else {
        for (const part of content.split(/(\[S[1-9]\d*\])/g)) {
          const label = part.slice(1, -1)
          if (part.startsWith('[') && part.endsWith(']') && actions.citations.includes(label)) {
            children.push(
              h('button', { type: 'button', class: 'inline-source', onClick: () => actions.cite(label) }, part),
            )
          } else children.push(part)
        }
      }
    } else if (type === 'code_inline') children.push(h('code', content))
    else if (type === 'fence' || type === 'code_block') {
      const language = token.info.trim().split(/\s+/)[0]?.slice(0, 32)
      children.push(
        h('div', { class: 'code-block' }, [
          h('div', { class: 'code-heading' }, [
            h('span', language),
            actions.insertBlock(token),
            h('button', { type: 'button', class: 'copy-code', onClick: () => actions.copy(content) }, [
              h(AppIcon, { name: 'copy', size: 14 }),
              actions.copyLabel,
            ]),
          ]),
          h('pre', { tabindex: 0 }, h('code', content)),
        ]),
      )
    } else if (type === 'image') children.push(content)
    else if (type === 'hardbreak' || type === 'softbreak') children.push(h('br'))
    else if (type === 'hr') children.push(h('hr'))
    else if (token.nesting === -1) {
      if (type === 'link_close') inLink = false
      children = parents.pop() ?? result
    } else if (token.nesting === 1) {
      const nested: Children = []
      let tag = elements.has(token.tag) ? token.tag : 'span'
      const attributes: Record<string, string | number> = {}
      if (type === 'link_open') {
        inLink = true
        const href = token.attrGet('href')
        if (typeof href === 'string' && safeContentUrl(href)) {
          tag = 'a'
          Object.assign(attributes, { href, title: href, target: '_blank', rel: 'noopener noreferrer nofollow' })
        }
      }
      if (tag === 'ol') {
        const start = Number(token.attrGet('start'))
        if (Number.isSafeInteger(start) && start > 0) attributes.start = start
      }
      if (/^h[1-6]$/.test(tag)) tag = 'h' + Math.min(6, Number(tag[1]) + 2)
      const node = h(tag, attributes, nested)
      if (tag === 'table')
        children.push(
          h('div', { class: 'table-block' }, [
            actions.insertBlock(token),
            h('div', { class: 'message-table', tabindex: 0 }, node),
          ]),
        )
      else children.push(node)
      parents.push(children)
      children = nested
    }
  }
  return result
}

export default defineComponent({
  name: 'MarkdownMessage',
  props: {
    text: { type: String, required: true },
    citations: { type: Array as PropType<readonly string[]>, required: true },
    placement: String as PropType<Settings['insertionMode']>,
    busy: Boolean,
  },
  emits: {
    cite: (_label: string) => true,
    copy: (_text: string) => true,
    insert: (_edit: Extract<WordEdit, { kind: 'insert_content' }>) => true,
  },
  setup(props, { emit }) {
    const { ui } = useUiLanguage()
    return () => {
      try {
        const tokens = parseMessageMarkdown(props.text)
        let lines: string[] | undefined
        return h(
          'div',
          { class: 'markdown' },
          renderTokens(tokens, {
            insertBlock: token => {
              const mode = props.placement
              if (!mode || token.level !== 0 || !token.map) return null
              // Use parser line boundaries to preserve fences, indentation, escaped
              // pipes, inline formatting and the table separator row.
              const source = (lines ??= props.text.split(/\r\n?|\n/)).slice(...token.map).join('\n')
              const insert = (mode: InsertionMode) =>
                emit('insert', { kind: 'insert_content', mode, text: source, format: 'markdown' })
              const label = ui(token.type === 'table_open' ? 'Insert table into Word' : 'Insert code into Word')
              if (mode === 'none')
                return h(
                  'select',
                  {
                    class: 'block-placement',
                    'aria-label': label,
                    disabled: props.busy,
                    onChange: (e: Event) => {
                      const element = e.target as HTMLSelectElement
                      insert(element.value as InsertionMode)
                      element.value = ''
                    },
                  },
                  [
                    h('option', { value: '', disabled: true, selected: true }, ui('Insert into Word')),
                    ...Object.entries(positions).map(([value, title]) => h('option', { value }, ui(title))),
                  ],
                )
              return h(
                'button',
                {
                  type: 'button',
                  class: 'copy-code insert-block',
                  disabled: props.busy,
                  'aria-label': label,
                  title: ui(insertLabels[mode]),
                  onClick: () => insert(mode),
                },
                [h(AppIcon, { name: 'insertPrompt', size: 14 }), ui('Insert into Word')],
              )
            },
            citations: props.citations,
            cite: label => emit('cite', label),
            copy: text => emit('copy', text),
            copyLabel: ui('Copy code'),
          }),
        )
      } catch {
        // Text is still selectable if formatting fails.
      }
      return h('p', { class: 'message-plain' }, props.text)
    }
  },
})
