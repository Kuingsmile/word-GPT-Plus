<template>
  <label class="model-link" :title="models.activeLabel" data-testid="chat-connection">
    <AppIcon name="bolt" :size="14" />
    <select
      :value="selected"
      :aria-label="ui('Switch model')"
      :disabled="busy || models.loading || switching"
      @change="change"
    >
      <option v-for="profile in repository.profiles" :key="profile.id" :value="profile.id">
        {{ profile.model }} · {{ endpointHost(profile.endpoint)
        }}{{ repository.profiles.length > 1 ? ' · ' + profile.label : '' }}
      </option>
      <option value="">{{ ui('Manage models…') }}</option>
    </select>
  </label>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import type { WorkspaceRepository } from './data/repository.ts'
import type { ModelSession } from './model-session.ts'
import { useUiLanguage } from './ui-language.ts'

const { repository, models } = defineProps<{ repository: WorkspaceRepository; models: ModelSession; busy: boolean }>()
const emit = defineEmits<{ manage: []; error: [error: unknown] }>()
const { ui } = useUiLanguage()
const selected = computed(() => repository.settings.selectedProfileId ?? '')
const switching = ref(false)
function endpointHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ui('Check endpoint')
  }
}
async function change(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement
  const id = select.value
  select.value = selected.value
  if (!id) return emit('manage')
  if (switching.value) return
  switching.value = true
  try {
    await models.select(id)
  } catch (error) {
    emit('error', error)
  } finally {
    switching.value = false
  }
}
</script>
