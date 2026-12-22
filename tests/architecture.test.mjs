import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'

import { checkModules } from '../scripts/dependency-boundaries.mjs'

const root = process.cwd()
function check(files) {
  return checkModules(
    root,
    Object.entries(files).map(([filename, source]) => [path.resolve(root, 'apps/taskpane/src', filename), source]),
  )
}
test('Dependency checks include lazy Vue components, re-exports and modules unreachable from main', () => {
  const errors = check({
    'main.ts': 'export const app = true',
    'panel.vue': `<template><main /></template><script setup lang="ts">import { open } from './state.ts'</script>`,
    'state.ts': "export { open } from './loader.ts'",
    'loader.ts': "export const open=()=>import('./panel.vue')",
  })
  assert.equal(errors.length, 1)
  assert.match(errors[0], /Circular dependency:.*panel\.vue.*state\.ts.*loader\.ts.*panel\.vue/)
})
test('Type-only edges are excluded from runtime cycles and still checked against package boundaries', () => {
  const panel = `<script setup lang="ts">import {state} from './state.ts'</script>`
  for (const source of ["import type View from './panel.vue'", "import { type View } from './panel.vue'"]) {
    assert.deepEqual(check({ 'panel.vue': panel, 'state.ts': source }), [])
  }
  assert.match(
    check({ 'pane.vue': `<script setup lang="ts">import type Client from 'openai'</script>` })[0],
    /SDK belongs/,
  )
  assert.match(
    check({ 'pane.vue': `<script setup lang="ts">const load=()=>import('./missing.ts')</script>` })[0],
    /unresolved local module/,
  )
})
