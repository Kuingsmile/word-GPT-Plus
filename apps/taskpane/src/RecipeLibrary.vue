<template>
  <section class="panel recipe-library" aria-labelledby="recipe-title" data-testid="recipe-library">
    <div class="panel-head">
      <h3 id="recipe-title">{{ t.title }}</h3>
    </div>
    <p role="status" aria-live="polite" :class="status ? 'status-banner' : 'sr-only'" data-testid="recipe-status">
      {{ statusText(status) }}
    </p>
    <fieldset class="card-section" :disabled="busy || !['persistent', 'memory'].includes(mode)">
      <label
        >{{ t.recipe
        }}<select v-model="chosenId" :aria-label="t.recipe">
          <option v-for="item in library" :key="item.id" :value="item.id">
            {{ taskName(language, item) }} · r{{ item.revision }} · {{ valueText(item.provenance.origin) }}
          </option>
        </select></label
      >
      <template v-if="chosen">
        <details class="disclosure">
          <summary>{{ t.provenance }}</summary>
          <div class="provenance">
            <p data-testid="recipe-provenance">
              {{ valueText(chosen.provenance.origin) }} · {{ chosen.provenance.publisher }} · {{ t.revision }}
              {{ chosen.revision
              }}<span v-if="chosen.provenance.version"> · {{ t.version }} {{ chosen.provenance.version }}</span>
            </p>
            <p v-if="chosen.provenance.basedOn">
              {{ t.override }} {{ chosen.provenance.basedOn.id }} · r{{ chosen.provenance.basedOn.revision }} · v{{
                chosen.provenance.basedOn.version ?? '—'
              }}
            </p>
            <p>
              {{ t.workflow }}: {{ t.workflows[chosen.task.workflow] }} · {{ t.context }}:
              {{ t.contexts[chosen.task.context] }}
            </p>
          </div>
        </details>
        <details class="disclosure">
          <summary>{{ t.system }}</summary>
          <pre>{{ chosen.systemPrompt }}</pre>
          <pre>{{ chosen.userPrompt }}</pre>
        </details>
        <div class="button-row">
          <button type="button" class="btn-sm btn-primary" @click="choose(false)">{{ t.selected }}</button>
          <button type="button" class="btn-sm" @click="choose(true)">{{ t.default }}</button>
          <button type="button" class="btn-sm" @click="edit(chosen)">
            <AppIcon name="pencil" :size="14" />{{ t.edit }}
          </button>
          <button type="button" class="btn-sm" @click="exportTask">
            <AppIcon name="download" :size="14" />{{ t.export }}
          </button>
          <button
            v-if="data.recipes.some(r => r.id === chosen?.id)"
            type="button"
            class="btn-sm btn-danger"
            @click="deletion = { type: 'recipe', id: chosen.id, version: chosen.revision, name: chosen.name }"
          >
            <AppIcon name="trash" :size="14" />{{ t.delete }}
          </button>
        </div>
      </template>
      <div class="button-row">
        <button type="button" class="btn-sm" @click="edit()"><AppIcon name="plus" :size="14" />{{ t.create }}</button>
      </div>
      <fieldset v-if="editor" class="recipe-editor">
        <legend>{{ t.edit }}</legend>
        <p class="fine">{{ t.localCopy }}</p>
        <label>{{ t.name }}<input v-model="editor.name" maxlength="128" :aria-label="t.name" /></label>
        <label>{{ t.system }}<textarea v-model="editor.systemPrompt" maxlength="16384" :aria-label="t.system" /></label>
        <label>{{ t.prompt }}<textarea v-model="editor.userPrompt" maxlength="16384" :aria-label="t.prompt" /></label>
        <div class="field-grid">
          <label
            >{{ t.workflow
            }}<select v-model="editor.task.workflow" :aria-label="t.workflow">
              <option v-for="(label, value) in t.workflows" :key="value" :value="value">{{ label }}</option>
            </select></label
          >
          <label
            >{{ t.context
            }}<select v-model="editor.task.context" :aria-label="t.context">
              <option v-for="(label, value) in t.contexts" :key="value" :value="value">{{ label }}</option>
            </select></label
          >
        </div>
        <label v-if="editor.task.workflow === 'style'"
          >{{ t.styles }}<textarea v-model="styleJson" maxlength="16384" :aria-label="t.styles" />
        </label>
        <p class="fine">{{ t.templates }}</p>
        <fieldset v-for="(p, index) in editor.task.parameters" :key="index" class="parameter">
          <legend>{{ t.parameters }} {{ index + 1 }}</legend>
          <div class="field-grid">
            <label
              >{{ t.parameterId }}<input v-model="p.id" maxlength="24" :aria-label="`${t.parameterId} ${index + 1}`"
            /></label>
            <label
              >{{ t.parameterLabel
              }}<input v-model="p.label" maxlength="128" :aria-label="`${t.parameterLabel} ${index + 1}`"
            /></label>
            <label
              >{{ p.label || t.parameterValue
              }}<input v-model="p.value" maxlength="256" :aria-label="`${t.parameterValue} ${index + 1}`"
            /></label>
          </div>
          <div class="button-row">
            <button type="button" class="btn-sm" @click="editor.task.parameters.splice(index, 1)">
              {{ t.removeParameter }}
            </button>
          </div>
        </fieldset>
        <div class="button-row">
          <button
            type="button"
            class="btn-sm"
            :disabled="editor.task.parameters.length >= 8"
            @click="
              editor.task.parameters.push({
                id: `parameter_${editor.task.parameters.length + 1}`,
                label: '',
                value: '',
              })
            "
          >
            {{ t.addParameter }}
          </button>
        </div>
        <div class="button-row">
          <button type="button" class="btn-primary" :disabled="!editor.name.trim()" @click="save">{{ t.save }}</button
          ><button type="button" @click="editor = null">{{ t.cancel }}</button>
        </div>
      </fieldset>
      <details v-if="selfHosted" class="disclosure">
        <summary>{{ t.teamExport }}</summary>
        <p class="fine">{{ t.teamPublish }}</p>
        <div v-if="data.recipes.length" class="card-section">
          <label>{{ t.teamName }}<input v-model.trim="publisher" maxlength="128" /></label>
          <label>{{ t.version }}<input v-model.number="packVersion" type="number" min="1" max="1000000" /></label>
          <label v-for="item in data.recipes" :key="item.id">
            <input v-model="included" type="checkbox" :value="item.id" />{{ item.name }} · r{{ item.revision }}
          </label>
          <button
            type="button"
            :disabled="!publisher || !validVersion || !selectedTasks.length || selectedTasks.length > 24"
            @click="exportTeam"
          >
            {{ t.teamDownload }}
          </button>
        </div>
      </details>
      <div class="tool-section">
        <label
          >{{ t.packFile
          }}<input type="file" accept=".json,application/json" :aria-label="t.packFile" @change="importFile"
        /></label>
        <details class="disclosure fine-print">
          <summary>{{ t.aboutPacks }}</summary>
          <p>{{ t.privateCopy }}</p>
          <p>{{ t.pinned }}</p>
        </details>
      </div>
      <section v-if="candidate" class="recipe-editor" data-testid="pack-review">
        <h4>{{ t.incoming }}: {{ candidate.pack.name }} · v{{ candidate.pack.version }}</h4>
        <p class="fine">{{ t.manual }} · {{ candidate.pack.publisher }}</p>
        <p>
          {{ t.current }}: {{ candidate.expectedVersion ?? '—' }} · {{ t.additions }}: {{ additions }} ·
          {{ t.removals }}: {{ removals }}
        </p>
        <details v-for="item in candidate.pack.recipes" :key="item.id" class="disclosure">
          <summary>{{ item.name }} · r{{ item.revision }}</summary>
          <pre>{{ item.systemPrompt }}</pre>
          <pre>{{ item.userPrompt }}</pre>
          <pre>{{ JSON.stringify(item.task, null, 2) }}</pre>
        </details>
        <label><input v-model="trusted" type="checkbox" />{{ t.trust }}</label>
        <div class="button-row">
          <button type="button" class="btn-primary" :disabled="!trusted" @click="install">
            {{ candidate.expectedVersion ? t.update : t.install }}
          </button>
        </div>
      </section>
      <div v-if="data.recipePacks.length" class="card-section">
        <h4>{{ t.installed }}</h4>
        <ul class="result-list">
          <li v-for="p in data.recipePacks" :key="p.id">
            <span>{{ p.pack.name }} · v{{ p.pack.version }}</span>
            <span class="button-row">
              <button type="button" class="btn-sm" @click="download(p.pack)">{{ t.exportPack }}</button>
              <button
                type="button"
                class="btn-sm btn-danger"
                @click="deletion = { type: 'pack', id: p.id, version: p.pack.version, name: p.pack.name }"
              >
                {{ t.removePack }}
              </button>
            </span>
          </li>
        </ul>
      </div>
      <div v-if="deletion" class="notice notice-warning" role="group" :aria-label="t.deleteReview">
        <AppIcon name="warning" :size="16" />
        <div class="notice-body">
          <p>{{ t.deleteReview }}: {{ deletion.name }} · v{{ deletion.version }}</p>
          <div class="button-row">
            <button type="button" class="btn-sm btn-danger" @click="remove">{{ t.confirmDelete }}</button
            ><button type="button" class="btn-sm" @click="deletion = null">{{ t.cancel }}</button>
          </div>
        </div>
      </div>
    </fieldset>
  </section>
</template>

<script setup lang="ts">
import {
  decodeRecipePack,
  encodeRecipePack,
  type LibraryRecipe,
  recipeAsPack,
  type RecipePack,
  recipePackByteLimit,
  type StoredRecipe,
  teamRecipePack,
} from '@word-gpt-plus/core'
import { computed, onUnmounted, ref, shallowRef, toRaw } from 'vue'

import AppIcon from './AppIcon.vue'
import type { WorkspaceRepository } from './data/repository.ts'
import { downloadText } from './downloads.ts'
import { recipeMessages } from './locales/recipes.ts'
import { taskName } from './locales/tasks.ts'
import { supportsTeamPrompts } from './team-prompts.ts'
import { useUiLanguage } from './ui-language.ts'

const { language, statusText, valueText } = useUiLanguage()

const props = defineProps<{ repository: WorkspaceRepository }>()
const data = shallowRef(props.repository.data),
  mode = ref(props.repository.mode)
const library = shallowRef(props.repository.recipes)
const t = computed(() => recipeMessages(language.value))
const selfHosted = supportsTeamPrompts(location)
const publisher = ref('')
const packVersion = ref(1)
const validVersion = computed(
  () => Number.isInteger(packVersion.value) && packVersion.value >= 1 && packVersion.value <= 1000000,
)
const included = ref<string[]>([])
const selectedTasks = computed(() => data.value.recipes.filter(item => included.value.includes(item.id)))
const chosenId = ref('builtin_draft')
const chosen = computed(() => library.value.find(r => r.id === chosenId.value))
const editor = ref<StoredRecipe | null>(null),
  expectedRevision = ref<number | null>(null),
  styleJson = ref('')
const status = ref(''),
  busy = ref(false),
  trusted = ref(false)
const candidate = shallowRef<{ pack: RecipePack; expectedVersion: number | null } | null>(null)
const deletion = ref<{ type: 'recipe' | 'pack'; id: string; version: number; name: string } | null>(null)
const unsubscribe = props.repository.subscribe(() => {
  data.value = props.repository.data
  library.value = props.repository.recipes
  mode.value = props.repository.mode
})
onUnmounted(unsubscribe)
async function act(work: () => Promise<void>, success: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await work()
    status.value = success
  } catch (error) {
    status.value =
      error instanceof Error && ['recipe_conflict', 'recipe_version_conflict'].includes(error.message)
        ? t.value.conflict
        : t.value.failure
  } finally {
    busy.value = false
  }
}
function edit(recipe?: LibraryRecipe): void {
  const saved = data.value.recipes.find(r => r.id === recipe?.id)
  expectedRevision.value = saved?.revision ?? null
  editor.value = saved
    ? { ...structuredClone(saved), revision: saved.revision + 1 }
    : {
        schemaVersion: 1,
        kind: 'stored_recipe',
        id: `recipe_${crypto.randomUUID().replaceAll('-', '')}`,
        revision: 1,
        name: recipe?.name ?? '',
        systemPrompt: recipe?.systemPrompt ?? '',
        userPrompt: recipe?.userPrompt ?? '',
        origin: 'user',
        sourceId: recipe?.id ?? '',
        task: structuredClone(recipe?.task ?? { workflow: 'ask', context: 'text_or_document', parameters: [] }),
        ...(recipe
          ? { basedOn: { id: recipe.id, revision: recipe.revision, version: recipe.provenance.version } }
          : {}),
      }
  styleJson.value = editor.value.task.style ? JSON.stringify(editor.value.task.style, null, 2) : ''
  deletion.value = null
}
function save(): Promise<void> {
  return act(async () => {
    if (!editor.value) return
    const value = structuredClone(toRaw(editor.value))
    if (value.task.workflow === 'style') value.task.style = JSON.parse(styleJson.value)
    else delete value.task.style
    await props.repository.saveRecipe(value, expectedRevision.value)
    chosenId.value = value.id
    editor.value = null
  }, t.value.saved)
}
function choose(asDefault: boolean): Promise<void> {
  return act(async () => {
    if (!chosen.value) return
    await props.repository.patchPreferences({
      selectedRecipeId: chosen.value.id,
      ...(asDefault ? { defaultRecipeId: chosen.value.id } : {}),
    })
  }, t.value.saved)
}
function download(pack: RecipePack, fileName = `${pack.id}-v${pack.version}.json`): void {
  downloadText(encodeRecipePack(pack), fileName)
  status.value = t.value.exported
}
function exportTeam(): void {
  try {
    download(teamRecipePack(selectedTasks.value, publisher.value, packVersion.value), 'team-prompts.json')
  } catch {
    status.value = t.value.teamExportFailed
  }
}
function exportTask(): void {
  try {
    if (chosen.value) download(recipeAsPack(chosen.value))
  } catch {
    status.value = t.value.failure
  }
}
async function importFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0]
  if (!file) return
  await act(async () => {
    candidate.value = null
    trusted.value = false
    if (file.size > recipePackByteLimit) throw new Error('recipe_pack_size')
    const pack = decodeRecipePack(await file.text())
    const old = props.repository.data.recipePacks.find(p => p.pack.id === pack.id)
    candidate.value = { pack, expectedVersion: old?.pack.version ?? null }
  }, t.value.manual)
  input.value = ''
}
function install(): Promise<void> {
  return act(async () => {
    if (!candidate.value || !trusted.value) throw new Error('review_required')
    const { pack, expectedVersion } = candidate.value
    await props.repository.installRecipePack(pack, expectedVersion)
    candidate.value = null
    trusted.value = false
  }, t.value.installedMessage)
}
const oldPack = computed(() =>
  candidate.value ? data.value.recipePacks.find(p => p.pack.id === candidate.value!.pack.id)?.pack : null,
)
const additions = computed(
  () =>
    candidate.value?.pack.recipes
      .filter(r => !oldPack.value?.recipes.some(p => p.id === r.id))
      .map(r => r.name)
      .join(', ') || '—',
)
const removals = computed(
  () =>
    oldPack.value?.recipes
      .filter(r => !candidate.value?.pack.recipes.some(p => p.id === r.id))
      .map(r => r.name)
      .join(', ') || '—',
)
function remove(): Promise<void> {
  return act(async () => {
    const target = deletion.value
    if (!target) return
    if (target.type === 'recipe') await props.repository.deleteRecipe(target.id, target.version)
    else await props.repository.removeRecipePack(target.id, target.version)
    deletion.value = null
  }, t.value.removed)
}
</script>
