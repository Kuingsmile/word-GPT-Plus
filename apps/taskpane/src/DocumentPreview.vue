<template>
  <section ref="card" class="card document-preview" :aria-label="ui('Local preview')" tabindex="-1">
    <header class="card-header">
      <span class="card-icon"><AppIcon name="document" :size="16" /></span>
      <h3 class="card-title">{{ ui('Local preview') }}</h3>
      <p class="card-status">
        {{
          complete
            ? ui('All {0} paragraphs · text only', scanned)
            : ui(snapshot.blocks.length === 1 ? '1 excerpt' : '{0} excerpts', snapshot.blocks.length)
        }}
      </p>
    </header>
    <div v-if="canBrowse" class="excerpt-navigation">
      <p class="fine">
        {{ ui('Read {0} of {1} blocks in this window.', snapshot.blocks.length, snapshot.scanned) }}
        {{ snapshot.hasMore ? ui('More content follows.') : '' }}
      </p>
      <div class="button-row">
        <template v-if="scope.strategy === 'sequential'">
          <button type="button" class="btn-sm" :disabled="busy || group === 0" @click="emit('read', group - 1)">
            {{ ui('Previous') }}
          </button>
          <button type="button" class="btn-sm" :disabled="busy || !hasNextGroup" @click="emit('read', group + 1)">
            {{ ui('Next excerpts') }}
          </button>
        </template>
        <button v-else type="button" class="btn-sm" :disabled="busy" @click="emit('read', scope.window * chunks)">
          {{ ui('Read in order') }}
        </button>
        <select
          v-if="snapshot.outline.length"
          class="chip-select"
          :disabled="busy"
          :aria-label="ui('Jump to heading')"
          @change="jumpHeading"
        >
          <option disabled selected value="">{{ ui('Jump to heading') }}</option>
          <option v-for="entry in snapshot.outline" :key="entry.ordinal" :value="entry.ordinal">
            {{ entry.title }}
          </option>
        </select>
      </div>
    </div>
    <p v-if="complete" class="fine">
      {{
        ui('This preview includes paragraph text only. It excludes formatting, objects, headers, footers and notes.')
      }}
    </p>
    <p v-else class="fine">
      {{ ui('Only excerpts that fit the request will be shared with their structure and headings.') }}
    </p>
    <article v-for="(block, index) in snapshot.blocks" :key="block.id" :data-ordinal="block.ordinal" tabindex="-1">
      <p v-if="scope.mode !== 'selection'" class="excerpt-path">
        <span v-if="complete">[S{{ index + 1 }}]</span>
        <span v-else>¶{{ block.ordinal + 1 }}</span>
        <span v-if="block.path.length && block.path.at(-1) !== block.text">{{ block.path.join(' / ') }}</span>
      </p>
      <p v-if="block.pages || block.list || block.leftIndent || block.firstLineIndent" class="fine">
        {{ rangeDetails(language, block) }}
      </p>
      <p class="excerpt" :class="{ 'excerpt-heading': block.heading }">
        <template v-if="block.textSpans">
          <template v-for="(span, i) in block.textSpans" :key="i">
            <span v-if="i" class="badge">{{ ui('Picture {0}', i) }}</span
            >{{ block.text.slice(span.start, span.end) }}
          </template>
        </template>
        <template v-else>{{ block.text }}</template>
      </p>
      <p v-if="block.objects.length" class="fine">{{ block.objects.map(valueText).join(' · ') }}</p>
    </article>
    <div v-if="canBrowse && scope.strategy === 'sequential'" class="button-row">
      <button type="button" class="btn-sm" :disabled="busy || group === 0" @click="emit('read', group - 1)">
        {{ ui('Previous group') }}
      </button>
      <button type="button" class="btn-sm" :disabled="busy || !hasNextGroup" @click="emit('read', group + 1)">
        {{ ui('Read next group') }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { contextLimits, type StructuralSnapshot } from '@word-gpt-plus/core'
import { onMounted, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import { rangeDetails } from './locales/range.ts'
import { useUiLanguage } from './ui-language.ts'

const props = defineProps<{ snapshot: StructuralSnapshot; busy: boolean; ordinal: number | undefined }>()
const emit = defineEmits<{ read: [group: number, ordinal?: number] }>()
const { language, ui, valueText } = useUiLanguage()
// Each preview is keyed by its immutable, live snapshot.
const { scope, scanned, hasMore } = props.snapshot
const complete = scope.strategy === 'complete'
const chunks = contextLimits.scan / contextLimits.blocks
const group = scope.window * chunks + scope.chunk
const canBrowse =
  !complete && scope.mode !== 'selection' && (scanned > contextLimits.blocks || hasMore || scope.window > 0)
const hasNextGroup =
  (scope.chunk + 1) * contextLimits.blocks < scanned || (hasMore && scope.window < contextLimits.windows - 1)
const card = ref<HTMLElement>()
function jumpHeading(event: Event): void {
  const ordinal = (event.target as HTMLSelectElement).value
  if (ordinal !== '') emit('read', Math.floor(Number(ordinal) / contextLimits.blocks), Number(ordinal))
}
onMounted(() => {
  const target = card.value?.querySelector<HTMLElement>('[data-ordinal="' + props.ordinal + '"]') ?? card.value
  target?.scrollIntoView({ block: 'start' })
  target?.focus({ preventScroll: true })
})
</script>
