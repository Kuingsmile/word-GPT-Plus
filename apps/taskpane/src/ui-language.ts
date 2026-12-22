import type { Settings } from '@word-gpt-plus/core'
import { computed, inject, type InjectionKey, type Ref, ref } from 'vue'

import { uiStatus, uiText, uiValue } from './locales/ui.ts'

export const uiLanguageKey: InjectionKey<Readonly<Ref<Settings['language']>>> = Symbol('ui-language')

export function useUiLanguage() {
  const language = inject(uiLanguageKey, ref<Settings['language']>('en'))
  const formatter = computed(() => new Intl.DateTimeFormat(language.value, { dateStyle: 'medium', timeStyle: 'short' }))
  return {
    language,
    dateTime: (iso: string) => formatter.value.format(new Date(iso)),
    ui: (source: string, ...values: (string | number)[]) => uiText(language.value, source, ...values),
    statusText: (message: string) => uiStatus(language.value, message),
    valueText: (value: string) => uiValue(language.value, value),
  }
}
