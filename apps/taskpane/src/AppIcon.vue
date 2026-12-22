<template>
  <svg
    class="app-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    :fill="filled ? 'currentColor' : 'none'"
    stroke="currentColor"
    :stroke-width="name === 'wordmark' ? 2.4 : 1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path v-for="d in paths[name]" :key="d" :d="d" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'

// Decorative inline icons only. Every control that uses one carries its own translated accessible name.
const paths = {
  arrowDown: ['M12 5v14', 'M19 12l-7 7-7-7'],
  arrowUp: ['M12 19V5', 'M5 12l7-7 7 7'],
  back: ['M20 12H4', 'm11 5-7 7 7 7'],
  book: ['M4 19.5V5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5', 'M4 18.5A2.5 2.5 0 0 1 6.5 16H20'],
  bolt: ['M13 2 4 14h7l-1 8 9-12h-7z'],
  branch: [
    'M6 3v12',
    'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M18 9a9 9 0 0 1-9 9',
  ],
  chat: ['M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3 21l1.9-5.4A8.5 8.5 0 1 1 21 11.5z'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  chevronDown: ['M6 9l6 6 6-6'],
  chevronRight: ['M9 6l6 6-6 6'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  compose: ['M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6', 'M17.6 3.4a2 2 0 0 1 3 3L12 15l-4 1 1-4z'],
  copy: [
    'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z',
    'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  ],
  document: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 13h6', 'M9 17h4'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
  globe: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18'],
  history: ['M3 12a9 9 0 1 0 2.6-6.4L3 8', 'M3 3v5h5', 'M12 7v5l3 2'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  search: ['M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z', 'm15.5 15.5 5 5'],
  translate: [
    'M3 5h12',
    'M9 3v2',
    'M13 5c-1 6-5 10-10 12',
    'M5 9c1.4 2.6 3.6 4.8 6 6',
    'm12 21 4.5-11L21 21',
    'M13.5 18h6',
  ],
  summarize: ['M4 5h16', 'M4 10h11', 'M4 15h7', 'M4 20h5', 'M18 13l1.2 3 3 1.2-3 1.1-1.2 3-1.2-3-3-1.1 3-1.2z'],
  arrowDiagonal: ['M6 18 18 6', 'M6 6h12v12'],
  penLine: ['m17 3 4 4-12 12-5 1 1-5z', 'm14 6 4 4', 'M13 21h8'],
  insertPrompt: ['M19 5v7a3 3 0 0 1-3 3H5', 'm10 10-5 5 5 5'],
  pencil: ['M4 20h4L19 9l-4-4L4 16z', 'M14 6l4 4'],
  plug: ['M9 2v5', 'M15 2v5', 'M6 7h12v4a6 6 0 0 1-12 0z', 'M12 17v5'],
  plus: ['M12 5v14', 'M5 12h14'],
  retry: ['M21 12a9 9 0 1 1-2.6-6.4L21 8', 'M21 3v5h-5'],
  shield: ['M12 3l8 3v6c0 5-3.4 8.1-8 9-4.6-.9-8-4-8-9V6z', 'M9 12l2 2 4-4'],
  sliders: [
    'M4 6h9',
    'M19 6h1',
    'M4 12h3',
    'M13 12h7',
    'M4 18h11',
    'M16 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M10 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  ],
  sparkles: [
    'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z',
    'M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9z',
  ],
  stop: ['M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z'],
  styles: ['M4 7V5h16v2', 'M12 5v14', 'M9 19h6'],
  trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12', 'M9 7V4h6v3'],
  undo: ['M9 14 4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-3'],
  warning: ['M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z', 'M12 9v4', 'M12 17h.01'],
  wordmark: ['M5 7.5l2.6 9L12 9l4.4 7.5 2.6-9'],
} as const
export type IconName = keyof typeof paths

const { name, size = 18 } = defineProps<{ name: IconName; size?: number }>()
const filled = computed(() => name === 'stop')
</script>
