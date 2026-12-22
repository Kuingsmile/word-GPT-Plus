<template>
  <div class="new-content-preview" data-testid="new-content-preview">
    <p>{{ t.formattedPreview }}</p>
    <template v-for="(block, index) in content.blocks" :key="index">
      <div
        v-if="block.type === 'paragraph'"
        class="preview-paragraph"
        :data-style="block.style"
        :data-list="block.list?.ordered ? 'numbered' : block.list ? 'bulleted' : undefined"
        :data-level="block.list?.level"
        :style="block.list ? { paddingInlineStart: Math.min(24, block.list.level * 12) + 'px' } : undefined"
      >
        <template v-if="block.list">
          <span class="sr-only"
            >{{ block.list.ordered ? t.numbered : t.bulleted }} · {{ t.level }} {{ block.list.level + 1 }}</span
          >
          <span class="content-marker">{{ preview.markers.get(index) }}</span>
        </template>
        <p
          class="content-paragraph"
          :role="block.style.startsWith('Heading') ? 'heading' : undefined"
          :aria-level="block.style.startsWith('Heading') ? Number(block.style.at(-1)) : undefined"
        >
          <PreviewRuns :runs="block.runs" :links="preview.links" />
        </p>
      </div>
      <img
        v-else-if="block.type === 'image' && block.image.kind === 'base64_image'"
        :src="'data:' + block.image.mime + ';base64,' + block.image.data"
        :alt="block.alt"
      />
      <div v-else-if="block.type === 'table'" class="preview-table" tabindex="0">
        <table :style="{ minWidth: block.widths.length * 4.5 + 'em' }">
          <colgroup>
            <col v-for="(width, i) in block.widths" :key="i" :style="{ width: (100 * width) / 9360 + '%' }" />
          </colgroup>
          <tbody>
            <tr v-for="(row, n) in block.rows" :key="n">
              <component
                :is="n === 0 ? 'th' : 'td'"
                v-for="(cell, c) in row"
                :key="c"
                :scope="n === 0 ? 'col' : undefined"
              >
                <PreviewRuns :runs="cell" :links="preview.links" />
              </component>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <div v-if="preview.links.size" class="preview-links">
      <strong>{{ t.linkDestinations }}</strong>
      <p v-for="[url, id] in preview.links" :key="url">
        [{{ id }}] <bdi dir="ltr">{{ url }}</bdi>
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { RichContent, RichRun, Settings } from '@word-gpt-plus/core'
import { computed } from 'vue'

import { reviewMessages } from './locales/review.ts'
import PreviewRuns from './PreviewRuns.vue'

const props = defineProps<{ content: RichContent; language: Settings['language'] }>()
const t = computed(() => reviewMessages(props.language))
const preview = computed(() => {
  const links = new Map<string, number>()
  const markers = new Map<number, string>()
  const counters = new Map<number, number>()
  const inspect = (runs: RichRun[]) => {
    for (const run of runs) if (run.link && !links.has(run.link)) links.set(run.link, links.size + 1)
  }
  props.content.blocks.forEach((block, index) => {
    if (block.type === 'table') {
      for (const row of block.rows) for (const cell of row) inspect(cell)
    } else if (block.type === 'paragraph') {
      inspect(block.runs)
      const { list } = block
      if (!list) return
      const current = counters.get(list.id) ?? list.start
      markers.set(index, list.ordered ? current + '.' : '•')
      counters.set(list.id, current + 1)
    }
  })
  return { links, markers }
})
</script>
