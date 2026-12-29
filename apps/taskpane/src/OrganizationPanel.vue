<template>
  <section class="tool-panel organization-panel" data-testid="organization-panel">
    <p class="fine">{{ t.local }}</p>
    <div class="button-row">
      <button
        type="button"
        class="btn-sm btn-primary"
        :disabled="busy || !available"
        @click="act(() => controller.edits.readOutline())"
      >
        {{ t.read }}
      </button>
    </div>
    <details class="disclosure">
      <summary>{{ t.cell }}</summary>
      <p class="fine">{{ t.cellHint }}</p>
      <label>{{ t.cellText }}<input v-model="cellText" :aria-label="t.cellText" /></label>
      <button
        type="button"
        class="btn-sm"
        :disabled="busy || !available"
        @click="act(() => controller.edits.organize({ cellText }))"
      >
        {{ t.applyCell }}
      </button>
    </details>
    <template v-if="snapshot">
      <p class="fine">{{ uiValue(language, snapshot.scope) }} · {{ snapshot.blocks.length }}</p>
      <nav class="tool-section" :aria-label="t.outline">
        <h4>{{ t.outline }}</h4>
        <ol class="outline-list">
          <li v-for="heading in snapshot.blocks.filter(block => block.heading)" :key="heading.ordinal">
            <button type="button" :disabled="busy" @click="act(() => controller.edits.navigate(heading.targetId))">
              H{{ heading.heading }} · {{ heading.text }} · ¶{{ heading.ordinal + 1 }}
            </button>
          </li>
        </ol>
      </nav>
      <fieldset class="tool-section" :disabled="busy">
        <label
          >{{ t.target
          }}<select v-model="target" :aria-label="t.target">
            <option value="">—</option>
            <option v-for="item in snapshot.blocks" :key="item.targetId" :value="item.targetId">
              ¶{{ item.ordinal + 1 }} · {{ item.text.slice(0, 80) }}
            </option>
          </select></label
        >
        <p v-if="details" class="fine">{{ details }}</p>
        <div v-if="moveDestinations.length" class="tool-section">
          <label>
            {{ t.moveAfter }}
            <select v-model="destination" :aria-label="t.moveAfter">
              <option value="">—</option>
              <option v-for="item in moveDestinations" :key="item.targetId" :value="item.targetId">
                ¶{{ item.ordinal + 1 }} · {{ item.text.slice(0, 80) }}
              </option>
            </select>
          </label>
          <button
            type="button"
            class="btn-sm"
            :disabled="!moveDestinations.some(item => item.targetId === destination)"
            @click="
              act(() =>
                controller.edits.organize({
                  moveAfter: { sourceId: target, destinationId: destination },
                }),
              )
            "
          >
            {{ t.move }}
          </button>
        </div>
        <fieldset class="card-section">
          <div class="field-grid">
            <label
              >{{ t.style
              }}<select v-model="style" :aria-label="t.style">
                <option
                  v-for="name in [
                    'Normal',
                    'NoSpacing',
                    'Title',
                    'Subtitle',
                    'Heading1',
                    'Heading2',
                    'Heading3',
                    'Heading4',
                    'Heading5',
                    'Heading6',
                    'Heading7',
                    'Heading8',
                    'Heading9',
                    'Caption',
                    'ListParagraph',
                    'Header',
                    'Footer',
                  ]"
                  :key="name"
                  :value="name"
                >
                  {{ uiText(language, name) }}
                </option>
              </select></label
            >
            <label>{{ t.custom }}<input v-model="custom" :aria-label="t.custom" /></label>
          </div>
          <div class="button-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.type !== 'paragraph'"
              @click="paragraph({}, true)"
            >
              {{ t.apply }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.type !== 'paragraph'"
              @click="paragraph({ pageBreak: true }, true)"
            >
              {{ t.break }}
            </button>
          </div>
          <div class="field-grid">
            <label>{{ t.indent }}<input v-model.number="indent" type="number" :aria-label="t.indent" /></label>
            <label
              >{{ t.level }}<input v-model.number="level" type="number" min="0" max="8" :aria-label="t.level"
            /></label>
          </div>
          <div class="button-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.type !== 'paragraph'"
              @click="paragraph({ leftIndent: indent })"
            >
              {{ t.applyIndent }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="!selected?.list"
              @click="paragraph({ list: { type: 'existing', level } })"
            >
              {{ t.list }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.type !== 'paragraph'"
              @click="paragraph({ list: { type: 'bullet', level } })"
            >
              {{ t.bullet }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.type !== 'paragraph'"
              @click="paragraph({ list: { type: 'number', level } })"
            >
              {{ t.number }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.type !== 'table'"
              @click="
                act(() =>
                  controller.edits.organize({
                    targetIds: [target],
                    format: { kind: 'table', style: 'TableGrid' },
                  }),
                )
              "
            >
              {{ t.table }}
            </button>
          </div>
          <label
            >{{ t.recipe
            }}<select v-model="recipe" :aria-label="t.recipe">
              <option v-for="item in styleRecipes" :key="item.id" :value="item.id">
                {{ uiText(language, item.name) }}
              </option>
            </select></label
          >
          <div class="button-row">
            <button type="button" class="btn-sm" @click="applyRecipe">{{ t.applyRecipe }}</button>
          </div>
          <details class="disclosure">
            <summary>{{ t.json }}</summary>
            <textarea v-model="recipeJson" :aria-label="t.json" />
            <div class="button-row">
              <button
                type="button"
                class="btn-sm"
                @click="
                  act(async () => {
                    await controller.edits.organize({ recipe: JSON.parse(recipeJson) })
                  })
                "
              >
                {{ t.applyJson }}
              </button>
            </div>
          </details>
        </fieldset>
      </fieldset>
    </template>
  </section>
</template>

<script setup lang="ts">
import { type Settings, type StructuralSnapshot, styleRecipes } from '@word-gpt-plus/core'
import { computed, ref } from 'vue'

import type { ConversationController } from './conversation-controller.ts'
import { rangeDetails } from './locales/range.ts'
import { uiText, uiValue } from './locales/ui.ts'

const props = defineProps<{
  controller: ConversationController
  snapshot: StructuralSnapshot | null
  busy: boolean
  available: boolean
  language: Settings['language']
}>()
const target = ref(''),
  style = ref('Heading1'),
  custom = ref(''),
  indent = ref(36),
  level = ref(0)
const recipe = ref('style_report'),
  recipeJson = ref('')
const destination = ref('')
const cellText = ref('')
const t = computed(() =>
  props.language === 'zh-cn'
    ? {
        read: '读取文档大纲',
        local: `在 Word 中直接应用更改。可按 ${props.controller.edits.undoShortcut} 撤销。`,
        target: '段落或表格',
        style: '内置样式',
        custom: '自定义或本地化样式名称',
        apply: '应用样式',
        break: '在段首插入分页符并应用样式',
        indent: '左缩进（磅）',
        applyIndent: '应用缩进',
        level: '列表级别（0–8）',
        list: '设置列表级别',
        bullet: '应用项目符号',
        number: '应用编号',
        recipe: '样式方案',
        applyRecipe: '将方案应用到文档',
        json: '自定义样式方案 JSON',
        applyJson: '应用自定义方案',
        outline: '大纲',
        table: '应用表格样式',
        moveAfter: '移动到此段落之后',
        move: '移动段落',
        cell: '编辑表格单元格',
        cellText: '所选单元格的新文本',
        applyCell: '更新单元格',
        cellHint: '在 Word 中将光标放在目标单元格内。',
      }
    : {
        read: 'Read document outline',
        local: `Changes apply directly in Word. Use ${props.controller.edits.undoShortcut} to undo.`,
        target: 'Paragraph or table',
        style: 'Built-in style',
        custom: 'Custom or localized style name',
        apply: 'Apply style',
        break: 'Insert page break and apply style',
        indent: 'Left indent in points',
        applyIndent: 'Apply indent',
        level: 'List level (0–8)',
        list: 'Set list level',
        bullet: 'Apply bullets',
        number: 'Apply numbering',
        recipe: 'Style recipe',
        applyRecipe: 'Apply recipe to document',
        json: 'Custom style recipe JSON',
        applyJson: 'Apply custom recipe',
        outline: 'Outline',
        table: 'Apply table style',
        moveAfter: 'Move after this paragraph',
        move: 'Move paragraph',
        cell: 'Edit a table cell',
        cellText: 'New text for the selected cell',
        applyCell: 'Update cell',
        cellHint: 'Place the cursor in the cell in Word.',
      },
)
const selected = computed(() => props.snapshot?.blocks.find(v => v.targetId === target.value))
const details = computed(() => (selected.value ? rangeDetails(props.language, selected.value) : ''))
const moveDestinations = computed(() =>
  selected.value?.type === 'paragraph'
    ? (props.snapshot?.blocks.filter(item => item !== selected.value && item.type === 'paragraph') ?? [])
    : [],
)
async function act(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    props.controller.error(error)
  }
}
function paragraph(extra: object = {}, styled = false): void {
  const mapping = custom.value.trim()
    ? { kind: 'custom', name: custom.value.trim() }
    : { kind: 'builtin', name: style.value }
  void act(() =>
    props.controller.edits.organize({
      targetIds: [target.value],
      format: { kind: 'paragraph', ...(styled ? { style: mapping } : {}), ...extra },
    }),
  )
}
function applyRecipe(): void {
  void act(() => props.controller.edits.organize({ recipe: styleRecipes.find(r => r.id === recipe.value) }))
}
</script>
