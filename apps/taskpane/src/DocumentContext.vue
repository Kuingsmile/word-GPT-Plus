<template>
  <div class="context-head">
    <label class="scope-control">
      <AppIcon name="document" :size="15" />
      <select
        ref="scopeSelect"
        v-model="scopeMode"
        class="chip-select"
        :aria-label="ui('Context scope')"
        :title="ui('Context scope')"
        :disabled="busy"
      >
        <option value="none">{{ ui(scopeMode === 'none' ? 'Add context' : 'Conversation only') }}</option>
        <option
          v-for="(label, scope) in scopeLabels"
          :key="scope"
          :value="scope"
          :disabled="!documentScopes.includes(scope)"
        >
          {{ ui(label) }}
        </option>
      </select>
    </label>
    <button
      v-if="scopeMode !== 'none' && !agent"
      type="button"
      class="btn-sm context-preview-button"
      :disabled="busy || !available"
      @click="preview"
    >
      {{ ui(previewing ? 'Reading…' : controller.context.previewed ? 'Refresh' : 'Preview') }}
    </button>
    <button
      v-if="scopeMode !== 'none'"
      type="button"
      class="icon-button icon-button-sm"
      :aria-label="ui('Remove document context')"
      :title="ui('Remove document context')"
      :disabled="busy"
      @click="removeContext"
    >
      <AppIcon name="close" :size="15" />
    </button>
  </div>

  <template v-if="scopeMode !== 'none'">
    <p v-if="!documentScopes.includes(scopeMode)" class="fine">
      {{ ui('Open this pane in Word to use document context.') }}
    </p>
    <template v-else>
      <details v-if="scopeMode !== 'selection'" class="disclosure fine-print" :open="scopeMode !== 'document'">
        <summary>
          {{ ui('Range options') }}<template v-if="!complete"> · {{ ui('Window {0}', scopeWindow) }}</template> ·
          {{ rangeLabel }}
        </summary>
        <fieldset class="context-fields" :disabled="busy">
          <legend class="sr-only">{{ ui('Document context') }}</legend>
          <label v-if="['section', 'header', 'footer'].includes(scopeMode)"
            >{{ ui('Section number')
            }}<input v-model.number="scopeSection" type="number" min="1" max="128" :aria-label="ui('Section number')"
          /></label>
          <label v-if="['header', 'footer'].includes(scopeMode)"
            >{{ ui('Header/footer variant')
            }}<select v-model="scopeVariant" :aria-label="ui('Header/footer variant')">
              <option value="primary">{{ ui('Primary') }}</option>
              <option value="first">{{ ui('First page') }}</option>
              <option value="even">{{ ui('Even pages') }}</option>
            </select></label
          >
          <label v-if="['footnote', 'endnote'].includes(scopeMode)"
            >{{ ui('Note number')
            }}<input v-model.number="scopeNote" type="number" min="1" max="128" :aria-label="ui('Note number')"
          /></label>
          <label v-if="!complete"
            >{{ ui('Outline window')
            }}<input
              v-model.number="scopeWindow"
              type="number"
              min="1"
              :max="contextLimits.windows"
              :aria-label="ui('Outline window')"
          /></label>
          <label class="context-strategy">
            {{ ui('Excerpt range') }}
            <select v-model="range" :aria-label="ui('Excerpt range')">
              <option value="relevant">{{ ui('Match headings') }}</option>
              <option value="overview">{{ ui('Sample across window') }}</option>
              <option v-if="fullAvailable" value="complete">{{ ui('All paragraph text') }}</option>
              <option v-for="index in chunks" :key="index" :value="String(index)">{{ paragraphLabel(index) }}</option>
            </select>
          </label>
        </fieldset>

        <p v-if="!complete">
          {{
            ui(
              'Each window covers up to {0} paragraphs. A request considers up to {1} blocks.',
              contextLimits.scan,
              contextLimits.blocks,
            )
          }}
        </p>
      </details>
      <p v-if="strategy === 'overview' && scopeMode !== 'selection' && !controller.context.previewed" class="fine">
        {{ ui('Samples up to {0} paragraphs across this window. Preview to check coverage.', contextLimits.blocks) }}
      </p>
      <button
        v-if="fullAvailable && strategy === 'overview'"
        type="button"
        class="btn-sm"
        :disabled="busy || !available"
        @click="previewAll"
      >
        {{ ui('Preview all paragraphs') }}
      </button>
      <p v-if="complete && !controller.context.previewed" class="fine">
        {{
          ui(
            'Preview all paragraphs locally before sharing. Up to {0} paragraphs or {1} KiB, less for smaller models.',
            contextLimits.fullParagraphs,
            contextLimits.fullBytes / 1024,
          )
        }}
      </p>
      <p v-if="!available" class="fine" role="alert">{{ ui('Choose a valid range before sharing.') }}</p>
      <p v-else-if="problem" class="fine" role="alert">{{ ui(problem) }}</p>
      <p v-if="controller.transport" class="fine">
        {{
          ui(
            agent
              ? 'The model can request excerpts, comments and document properties through enabled tools.'
              : complete
                ? 'Send shares all previewed paragraphs with the selected model.'
                : 'Send shares excerpts from this range with the selected model.',
          )
        }}
      </p>
      <p v-else class="fine">{{ ui('Connect a model to share excerpts.') }}</p>
      <details v-if="snapshot && !controller.context.previewed" class="disclosure fine-print">
        <summary>
          {{
            snapshot.scope.strategy === 'complete'
              ? ui('All {0} paragraphs · text only', snapshot.scanned)
              : ui(
                  snapshot.blocks.length === 1 ? 'Last read · 1 block' : 'Last read · {0} blocks',
                  snapshot.blocks.length,
                )
          }}
        </summary>
        <p>
          {{
            ui(
              'Scanned {0} paragraphs and read {1} blocks in {2} Office requests.',
              snapshot.scanned,
              snapshot.blocks.length,
              snapshot.batches,
            )
          }}
        </p>
        <p v-if="snapshot.hasMore">
          {{ ui('More content is unread. Choose another outline window to read later paragraphs.') }}
        </p>
        <ol v-if="snapshot.outline.length" :aria-label="ui('Captured outline and read limits')">
          <li v-for="entry in snapshot.outline" :key="entry.ordinal">
            {{ entry.title }} {{ ui('· heading') }} {{ entry.level }}
          </li>
        </ol>
      </details>
    </template>
  </template>
</template>

<script setup lang="ts">
import {
  ContextFailure,
  contextLimits,
  type ContextScope,
  ContextScopeSchema,
  defaultContextScope,
} from '@word-gpt-plus/core'
import { computed, nextTick, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller, query, agent, allowComplete } = defineProps<{
  controller: ConversationController
  busy: boolean
  query: string
  agent: boolean
  allowComplete: boolean
}>()
const scopeMode = defineModel<'none' | ContextScope['mode']>({ required: true })
const strategy = defineModel<NonNullable<ContextScope['strategy']>>('strategy', { required: true })
const fullAvailable = computed(() => allowComplete && ['document', 'section'].includes(scopeMode.value))
const complete = computed(() => strategy.value === 'complete')
watch(
  fullAvailable,
  available => {
    if (!available && complete.value) strategy.value = 'relevant'
  },
  { flush: 'sync' },
)
const { ui } = useUiLanguage()
const documentScopes = computed(() => controller.context.scopes)
const scopeSelect = ref<HTMLSelectElement>()
const previewing = ref(false)
const problem = ref('')
const snapshot = computed(() => controller.context.snapshot)
const available = computed(
  () =>
    !!controller.context.scope &&
    controller.context.scope.mode === scopeMode.value &&
    documentScopes.value.includes(controller.context.scope.mode),
)
const scopeLabels: Record<ContextScope['mode'], string> = {
  selection: 'Selected text',
  section: 'Section body',
  document: 'Document body',
  header: 'Section header',
  footer: 'Section footer',
  footnote: 'One footnote · WordApi 1.5',
  endnote: 'One endnote · WordApi 1.5',
}

const scopeSection = ref(1),
  scopeNote = ref(1),
  scopeWindow = ref(1)
const scopeChunk = ref(1)
const chunks = contextLimits.scan / contextLimits.blocks
const range = computed({
  get: () => (strategy.value === 'sequential' ? String(scopeChunk.value) : strategy.value),
  set: (choice: string) => {
    if (choice === 'relevant' || choice === 'overview' || choice === 'complete') {
      if (choice === 'complete') scopeWindow.value = 1
      strategy.value = choice
      scopeChunk.value = 1
    } else {
      strategy.value = 'sequential'
      scopeChunk.value = Number(choice)
    }
  },
})
function paragraphLabel(index: number): string {
  const start = (scopeWindow.value - 1) * contextLimits.scan + (index - 1) * contextLimits.blocks
  return ui('Paragraphs {0}–{1}', start + 1, start + contextLimits.blocks)
}
const rangeLabel = computed(() =>
  complete.value
    ? ui('All paragraph text')
    : strategy.value === 'sequential'
      ? paragraphLabel(scopeChunk.value)
      : ui(strategy.value === 'overview' ? 'Sample across window' : 'Match headings'),
)
async function previewAll(): Promise<void> {
  range.value = 'complete'
  await nextTick()
  await preview()
}
async function readGroup(group: number): Promise<void> {
  scopeWindow.value = Math.floor(group / chunks) + 1
  scopeChunk.value = (group % chunks) + 1
  strategy.value = 'sequential'
  await nextTick()
  await preview()
}
defineExpose({ readGroup })
const scopeVariant = ref<ContextScope['variant']>('primary')

watch(
  scopeMode,
  () => {
    scopeSection.value = scopeWindow.value = scopeChunk.value = scopeNote.value = 1
    scopeVariant.value = 'primary'
  },
  { flush: 'sync' },
)
watch([scopeMode, scopeSection, scopeNote, scopeWindow, scopeChunk, scopeVariant, strategy], () => {
  problem.value = ''
  const parsed = ContextScopeSchema.safeParse({
    ...defaultContextScope(),
    mode: scopeMode.value,
    section: scopeSection.value - 1,
    note: scopeNote.value - 1,
    window: scopeWindow.value - 1,
    chunk: scopeChunk.value - 1,
    variant: scopeVariant.value,
    ...(scopeMode.value === 'selection' ? {} : { strategy: strategy.value }),
  })
  controller.context.setScope(parsed.success ? parsed.data : null)
})
async function removeContext(): Promise<void> {
  scopeMode.value = 'none'
  await nextTick()
  scopeSelect.value?.focus()
}
async function preview(): Promise<void> {
  if (previewing.value) return
  previewing.value = true
  problem.value = ''
  try {
    await controller.context.previewContext(query)
  } catch (error) {
    if (error instanceof ContextFailure && error.code === 'cancelled') return
    problem.value =
      error instanceof ContextFailure && error.code === 'full_text_limit'
        ? 'The full text does not fit this request. Choose a section, use excerpts or start a new chat.'
        : error instanceof ContextFailure && error.code === 'context_empty'
          ? 'No text in this range. Select text in Word or choose another range.'
          : 'Could not read this range. Check the selection in Word and try again.'
  } finally {
    previewing.value = false
  }
}
</script>
