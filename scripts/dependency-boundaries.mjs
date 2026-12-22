import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseCircular } from 'dpdm'
import ts from 'typescript'
import { parse as parseComponent } from 'vue/compiler-sfc'

export const workspaceLayers = {
  'apps/taskpane': ['core', 'office', 'providers'],
  'packages/core': [],
  'packages/office': ['core'],
  'packages/providers': ['core'],
}
const builtins = new Set(builtinModules.map(name => name.replace(/^node:/, '')))
const providerSdk =
  /^(openai|@anthropic-ai\/sdk|@google\/genai|@azure\/openai|groq-sdk|ollama|@langchain\/[^/]+|langchain)(?:\/|$)/
const uiFramework = /^(vue|vue-router|vue-i18n|@vueuse\/[^/]+|@lucide\/[^/]+)(?:\/|$)/
const normalize = value => value.replaceAll('\\', '/')

function moduleKind(node) {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly ? null : 'StaticExport'
  const clause = node.importClause
  if (clause?.isTypeOnly) return null
  const bindings = clause?.namedBindings
  if (
    !clause?.name &&
    bindings &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length &&
    bindings.elements.every(item => item.isTypeOnly)
  )
    return null
  return 'StaticImport'
}

export function checkSourceBoundary(filename, content, root, dependencies = []) {
  const relative = normalize(path.relative(root, filename))
  const layer = Object.keys(workspaceLayers).find(prefix => relative.startsWith(`${prefix}/src/`))
  if (!layer) return []
  const errors = []
  if (filename.endsWith('.vue')) {
    const { descriptor, errors: parseErrors } = parseComponent(content, { filename })
    if (parseErrors.length) errors.push(`${relative}: could not parse Vue component`)
    const scripts = [descriptor.script, descriptor.scriptSetup].filter(Boolean)
    if (scripts.some(script => script.src)) errors.push(`${relative}: could not inspect external Vue script`)
    content = scripts.map(script => script.content).join('\n')
  }
  const ast = ts.createSourceFile(filename, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  function checkImport(specifier, kind) {
    if (/^(?:@langchain\/|langchain(?:\/|$))/.test(specifier))
      errors.push(`${relative}: retired graph runtime cannot enter application source`)
    if (/(?:^|\/)(?:tests|__tests__)(?:\/|$)/.test(specifier) || specifier.includes('/testing'))
      errors.push(`${relative}: test/development adapters cannot enter production source`)
    if (providerSdk.test(specifier) && layer !== 'packages/providers')
      errors.push(`${relative}: provider SDK belongs in packages/providers`)
    if (uiFramework.test(specifier) && layer !== 'apps/taskpane')
      errors.push(`${relative}: UI framework cannot enter domain/adapter code`)
    const importedPackage = specifier.match(/^@word-gpt-plus\/([^/]+)/)?.[1]
    if (importedPackage && !workspaceLayers[layer].includes(importedPackage)) {
      errors.push(`${relative}: forbidden workspace dependency ${specifier}`)
    }
    if (specifier.startsWith('node:') || builtins.has(specifier)) {
      errors.push(`${relative}: Node dependency cannot enter shared/browser code`)
    }
    if (specifier.startsWith('.')) {
      const target = normalize(path.relative(root, path.resolve(path.dirname(filename), specifier)))
      if (!target.startsWith(`${layer}/src/`)) errors.push(`${relative}: use declared workspace exports across layers`)
      if (kind && !target.endsWith('.css'))
        dependencies.push({ issuer: relative, request: specifier, kind, id: target })
    }
    if (layer === 'packages/core' && !specifier.startsWith('.') && !['zod', 'markdown-it'].includes(specifier)) {
      errors.push(`${relative}: core cannot import frameworks, hosts or SDKs`)
    }
  }
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      checkImport(node.moduleSpecifier.text, moduleKind(node))
    }
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(ast) === 'require')
    ) {
      const argument = node.arguments[0]
      if (!argument || !ts.isStringLiteral(argument))
        errors.push(`${relative}: dynamic module paths need an explicit boundary review`)
      else
        checkImport(argument.text, node.expression.kind === ts.SyntaxKind.ImportKeyword ? 'DynamicImport' : 'CommonJS')
    }
    if (ts.isIdentifier(node)) {
      const parent = node.parent
      const propertyName =
        (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) &&
        parent.name === node
      if (propertyName) return
      if (['process', 'Buffer', 'require'].includes(node.text)) errors.push(`${relative}: server global ${node.text}`)
      if (layer === 'packages/core' && ['Office', 'Word', 'window', 'document'].includes(node.text))
        errors.push(`${relative}: platform global ${node.text} in core`)
      if (layer === 'packages/providers' && ['Office', 'Word'].includes(node.text))
        errors.push(`${relative}: Office global in provider adapter`)
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return [...new Set(errors)]
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(fullPath)
    return /\.(ts|vue|js)$/.test(entry.name) ? [fullPath] : []
  })
}

// Inspect all modules, including lazy panels and adapter subpath exports. The allowed edges between
// packages form a DAG. Within each package, resolve dependencies using the same AST as boundary checks.
export function checkModules(root, files) {
  const errors = []
  const tree = Object.create(null)
  for (const [filename, source] of files) {
    const relative = normalize(path.relative(root, filename))
    const dependencies = []
    errors.push(...checkSourceBoundary(filename, source, root, dependencies))
    tree[relative] = dependencies
  }
  for (const dependencies of Object.values(tree)) {
    for (const dependency of dependencies) {
      if (tree[dependency.id]) continue
      const resolved = ['.ts', '.vue', '.js', '/index.ts']
        .map(suffix => dependency.id + suffix)
        .find(name => tree[name])
      if (resolved) dependency.id = resolved
      else errors.push(`${dependency.issuer}: unresolved local module ${dependency.request}`)
    }
  }
  for (const cycle of parseCircular(tree)) errors.push('Circular dependency: ' + [...cycle, cycle[0]].join(' -> '))
  return errors
}

export function checkWorkspaceBoundaries(root, stats = {}) {
  const errors = []
  const modules = new Map()
  for (const [layer, allowed] of Object.entries(workspaceLayers)) {
    const manifest = JSON.parse(readFileSync(path.join(root, layer, 'package.json'), 'utf8'))
    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      if (dependency.startsWith('@word-gpt-plus/') && !allowed.includes(dependency.split('/')[1])) {
        errors.push(`${layer}: forbidden manifest dependency ${dependency}`)
      }
    }
    for (const filename of sourceFiles(path.join(root, layer, 'src'))) {
      modules.set(filename, readFileSync(filename, 'utf8'))
    }
  }
  stats.modules = modules.size
  stats.components = [...modules.keys()].filter(filename => filename.endsWith('.vue')).length
  return [...errors, ...checkModules(root, modules)]
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const stats = {}
  const errors = checkWorkspaceBoundaries(root, stats)
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else
    console.log(
      `Boundaries and cycles passed for ${stats.modules} modules, including ${stats.components} Vue components.`,
    )
}
