<template>
  <section class="tool-panel organization-panel" data-testid="organization-panel">
    <p class="fine">{{ t.local }}</p>
    <div class="button-row">
      <button
        type="button"
        class="btn-sm btn-primary"
        :disabled="busy || !available"
        @click="act(() => controller.organization.readOrganization())"
      >
        {{ t.read }}
      </button>
    </div>
    <details class="disclosure">
      <summary>{{ t.cell }}</summary>
      <p class="fine">{{ t.cellHint }}</p>
      <label
        >{{ t.cellText }}<input v-model="cellText" :maxlength="proposalLimits.text" :aria-label="t.cellText"
      /></label>
      <button type="button" class="btn-sm" :disabled="busy || !available" @click="previewCell">
        {{ t.cellPreview }}
      </button>
      <p v-if="cellUnavailable" class="fine" role="status" data-testid="cell-unavailable">{{ t.unsupported }}</p>
    </details>
    <template v-if="snapshot">
      <p class="fine">{{ uiValue(language, snapshot.evidence.scope.mode) }} · {{ snapshot.targets.length }}</p>
      <p v-if="snapshot.evidence.hasMore || snapshot.evidence.coverage.includes('bounded_window')" class="fine">
        {{ t.local }}
      </p>
      <nav class="tool-section" :aria-label="t.outline">
        <h4>{{ t.outline }}</h4>
        <ol class="outline-list">
          <li v-for="heading in snapshot.evidence.outline" :key="heading.ordinal">
            <button
              type="button"
              :disabled="busy"
              @click="act(() => controller.organization.navigateHeading(heading.ordinal))"
            >
              H{{ heading.level }} · {{ heading.title }} · ¶{{ heading.ordinal + 1 }}
            </button>
          </li>
        </ol>
      </nav>
      <fieldset class="tool-section" :disabled="busy">
        <label
          >{{ t.target
          }}<select v-model="target" :aria-label="t.target">
            <option value="">—</option>
            <option v-for="item in snapshot.targets" :key="item.reference.id" :value="item.reference.id">
              ¶{{ item.ordinal + 1 }} · {{ item.reference.expectedText.slice(0, 80)
              }}{{ item.organization ? '' : ' · ' + t.unsupported }}
            </option>
          </select></label
        >
        <p v-if="details" class="fine">{{ details }}</p>
        <div v-if="moveDestinations.length" class="tool-section">
          <label>
            {{ t.moveAfter }}
            <select v-model="destination" :aria-label="t.moveAfter">
              <option value="">—</option>
              <option v-for="item in moveDestinations" :key="item.reference.id" :value="item.reference.id">
                ¶{{ item.ordinal + 1 }} · {{ item.reference.expectedText.slice(0, 80) }}
              </option>
            </select>
          </label>
          <button
            type="button"
            class="btn-sm"
            :disabled="!moveDestinations.some(item => item.reference.id === destination)"
            @click="
              act(() =>
                controller.organization.prepareOrganization({
                  moveAfter: { sourceId: target, destinationId: destination },
                }),
              )
            "
          >
            {{ t.movePreview }}
          </button>
        </div>
        <template v-if="snapshot.evidence.story === 'header' || snapshot.evidence.story === 'footer'">
          <label
            >{{ t.storyText
            }}<textarea v-model="storyText" :aria-label="t.storyText" :maxlength="proposalLimits.text" />
          </label>
          <div class="button-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.contentSupport !== 'plain_text'"
              @click="
                act(() => controller.organization.prepareOrganization({ storyTargetId: target, text: storyText }))
              "
            >
              {{ t.storyPreview }}
            </button>
          </div>
        </template>
        <fieldset class="card-section" :disabled="!bodyScope">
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
            <label>{{ t.custom }}<input v-model="custom" maxlength="128" :aria-label="t.custom" /></label>
          </div>
          <div class="button-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.organization?.kind !== 'paragraph'"
              @click="paragraph({}, true)"
            >
              {{ t.apply }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.organization?.kind !== 'paragraph'"
              @click="paragraph({ pageBreak: true }, true)"
            >
              {{ t.break }}
            </button>
          </div>
          <div class="field-grid">
            <label
              >{{ t.indent }}<input v-model.number="indent" type="number" min="0" max="720" :aria-label="t.indent"
            /></label>
            <label
              >{{ t.level }}<input v-model.number="level" type="number" min="0" max="8" :aria-label="t.level"
            /></label>
          </div>
          <div class="button-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.organization?.kind !== 'paragraph'"
              @click="paragraph({ leftIndent: indent })"
            >
              {{ t.indentPreview }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="!selected?.organization?.list"
              @click="paragraph({ list: { type: 'existing', level } })"
            >
              {{ t.list }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.organization?.kind !== 'paragraph'"
              @click="paragraph({ list: { type: 'bullet', level } })"
            >
              {{ t.bullet }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.organization?.kind !== 'paragraph'"
              @click="paragraph({ list: { type: 'number', level } })"
            >
              {{ t.number }}
            </button>
            <button
              type="button"
              class="btn-sm"
              :disabled="selected?.organization?.kind !== 'table'"
              @click="
                act(() =>
                  controller.organization.prepareOrganization({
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
            <button type="button" class="btn-sm" @click="previewRecipe">{{ t.recipePreview }}</button>
          </div>
          <details class="disclosure">
            <summary>{{ t.json }}</summary>
            <textarea v-model="recipeJson" :aria-label="t.json" maxlength="32768" />
            <div class="button-row">
              <button
                type="button"
                class="btn-sm"
                @click="
                  act(async () => {
                    await controller.organization.prepareOrganization({ recipe: JSON.parse(recipeJson) })
                  })
                "
              >
                {{ t.jsonPreview }}
              </button>
            </div>
          </details>
        </fieldset>
      </fieldset>
    </template>
    <details class="disclosure fine-print">
      <summary>{{ t.about }}</summary>
      <p>{{ t.pages }}</p>
      <p>{{ t.limits }}</p>
    </details>
  </section>
</template>

<script setup lang="ts">
import { type PlanningSnapshot, proposalLimits, type Settings, styleRecipes } from '@word-gpt-plus/core'
import { computed, ref } from 'vue'

import type { ConversationController } from './conversation-controller.ts'
import { rangeDetails } from './locales/range.ts'
import { uiText, uiValue } from './locales/ui.ts'

const props = defineProps<{
  controller: ConversationController
  snapshot: PlanningSnapshot | null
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
const storyText = ref('')
const destination = ref('')
const cellText = ref('')
const cellUnavailable = ref(false)
const bodyScope = computed(() => props.snapshot?.evidence.story === 'body')
const t = computed(() =>
  props.language === 'zh-cn'
    ? {
        title: '文档组织与样式',
        read: '读取当前范围和大纲',
        local: '仅在本地读取所选上下文范围；默认读取正文窗口。预览仅涵盖列出的段落和表格。未读取的区域不会被更改。',
        pages: '支持分页的 Word 会显示从 1 开始的实际页序。重新排版后，页序可能改变。',
        target: '精确目标',
        style: '内置样式',
        custom: '自定义或本地化样式名称',
        apply: '预览样式',
        break: '预览在段落开头插入分页符并应用样式',
        indent: '左缩进（磅）',
        indentPreview: '预览缩进',
        level: '列表级别（0–8）',
        list: '预览现有列表级别',
        bullet: '预览项目符号列表',
        number: '预览编号列表',
        recipe: '样式方案',
        recipePreview: '预览范围内的样式方案',
        json: '自定义样式方案 JSON',
        jsonPreview: '验证并预览方案',
        limits:
          '混合格式、节分隔符、保护和带批注的目标将被拒绝。结构操作要求关闭修订；恢复使用 Word 撤销或保存的副本。多节页眉/页脚保持只读。',
        outline: '大纲',
        unsupported: '不支持此目标',
        table: '预览表格样式',
        storyText: '页眉/页脚替换文本',
        storyPreview: '预览精确的页眉/页脚文本编辑',
        moveAfter: '移动到此段落之后',
        movePreview: '预览移动段落',
        cell: '编辑表格单元格',
        cellText: '所选单元格的新文本',
        cellPreview: '预览单元格编辑',
        cellHint: '请在 Word 中将光标放在未合并表格的一个纯文本单元格内。',
        about: '组织功能的限制',
      }
    : {
        title: 'Organization and styles',
        read: 'Read current scope and outline',
        local:
          'Read locally in the chosen context scope; default to a body window. Preview covers only the listed paragraphs and tables. Unread regions are unchanged.',
        pages:
          'When Word provides page information, pages count from the start of the document. The layout can change after edits.',
        target: 'Exact target',
        style: 'Built-in style',
        custom: 'Custom or localized style name',
        apply: 'Preview style',
        break: 'Preview page break at paragraph start and style',
        indent: 'Left indent in points',
        indentPreview: 'Preview indent',
        level: 'List level (0–8)',
        list: 'Preview existing list level',
        bullet: 'Preview bulleted list',
        number: 'Preview numbered list',
        recipe: 'Style recipe',
        recipePreview: 'Preview recipe for this scope',
        json: 'Custom style recipe JSON',
        jsonPreview: 'Validate and preview recipe',
        limits:
          'Mixed formatting, section breaks, protected and annotated targets refuse. Structural actions require tracking Off; recovery uses Word Undo or a saved copy. Multi-section headers/footers remain read-only.',
        outline: 'Outline',
        unsupported: 'Unsupported target',
        table: 'Preview table style',
        storyText: 'Header/footer replacement text',
        storyPreview: 'Preview exact header/footer text edit',
        moveAfter: 'Move after this paragraph',
        movePreview: 'Preview paragraph move',
        cell: 'Edit a table cell',
        cellText: 'New text for the selected cell',
        cellPreview: 'Preview cell edit',
        cellHint: 'In Word, place the cursor in one plain text cell of an unmerged table.',
        about: 'Organization limits',
      },
)
const selected = computed(() => props.snapshot?.targets.find(v => v.reference.id === target.value))
const details = computed(() => {
  const block = props.snapshot?.evidence.blocks.find(b => b.id === selected.value?.reference.blockId)
  return block ? rangeDetails(props.language, block) : ''
})
const moveDestinations = computed(() => {
  const source = selected.value
  const snapshot = props.snapshot
  if (
    !source ||
    !snapshot ||
    !bodyScope.value ||
    !['document', 'section'].includes(snapshot.evidence.scope.mode) ||
    !source.wholeParagraph ||
    source.contentSupport !== 'plain_text' ||
    !source.reference.expectedText ||
    !['Normal', 'NoSpacing', null].includes(source.style) ||
    snapshot.evidence.blocks.find(block => block.id === source.reference.blockId)?.heading !== 0
  )
    return []
  return snapshot.targets.filter(
    item =>
      item !== source &&
      item.wholeParagraph &&
      item.contentSupport === 'plain_text' &&
      item.reference.expectedText &&
      item.path[0] === source.path[0],
  )
})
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
    props.controller.organization.prepareOrganization({
      targetIds: [target.value],
      format: { kind: 'paragraph', ...(styled ? { style: mapping } : {}), ...extra },
    }),
  )
}
function previewRecipe(): void {
  void act(() =>
    props.controller.organization.prepareOrganization({ recipe: styleRecipes.find(r => r.id === recipe.value) }),
  )
}
async function previewCell(): Promise<void> {
  cellUnavailable.value = false
  try {
    await props.controller.organization.prepareOrganization({ cellText: cellText.value })
  } catch {
    cellUnavailable.value = true
  }
}
</script>
