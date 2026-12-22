import { type LibraryRecipe, parseContract, pinRecipe, RecipeTaskSchema } from '@word-gpt-plus/core'

import type { WorkspaceRepository } from './data/repository.ts'

/** Overrides apply to the open chat only. Null explicitly skips a saved default, undefined follows Preferences. */
export class ChatTasks {
  private override: LibraryRecipe | null | undefined
  private readonly repository: WorkspaceRepository
  constructor(repository: WorkspaceRepository) {
    this.repository = repository
  }
  get current(): LibraryRecipe | null {
    if (this.override === undefined) return this.repository.selectedRecipe
    if (!this.override) return null
    const chosen = this.override
    return this.repository.recipes.some(
      recipe =>
        recipe.id === chosen.id &&
        recipe.revision === chosen.revision &&
        recipe.provenance.version === chosen.provenance.version,
    )
      ? chosen
      : null
  }
  reset(): void {
    this.override = undefined
  }
  clear(): void {
    this.override = null
  }
  pin(): LibraryRecipe | null {
    const recipe = this.current
    return recipe ? pinRecipe(recipe) : null
  }
  choose(id: string, values: string[]): LibraryRecipe {
    const recipe = this.repository.recipes.find(item => item.id === id)
    if (!recipe || values.length !== recipe.task.parameters.length) throw new Error('recipe_conflict')
    const task = parseContract(RecipeTaskSchema, {
      ...recipe.task,
      parameters: recipe.task.parameters.map((p, index) => ({ ...p, value: values[index] })),
    })
    const configured = { ...recipe, task }
    const preview = pinRecipe(configured)
    this.override = configured
    return preview
  }
}
