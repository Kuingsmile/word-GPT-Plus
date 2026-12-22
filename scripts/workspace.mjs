import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { checkStartupAssets } from './bundle-budget.mjs'
import { artifactPath, getScratchRoot, repositoryRoot, scratchPath, taskpaneOutput } from './scratch.mjs'

const args = process.argv.slice(2)
const action = args.shift()
const scratchIndex = args.indexOf('--scratch')
if (scratchIndex !== -1) {
  process.env.WORD_GPT_SCRATCH = args[scratchIndex + 1]
  args.splice(scratchIndex, 2)
}
if (args.length) throw new Error('Unknown workspace arguments. Use --scratch <absolute task folder>.')
if (process.env.WORD_GPT_SCRATCH) {
  const root = getScratchRoot()
  Object.assign(process.env, {
    TEMP: root,
    TMP: root,
    TMPDIR: root,
    XDG_CACHE_HOME: scratchPath('cache'),
    COREPACK_HOME: scratchPath('corepack'),
    npm_config_cache: scratchPath('npm-cache'),
    npm_config_store_dir: scratchPath('pnpm-store'),
    npm_config_cache_dir: scratchPath('pnpm-cache'),
    npm_config_state_dir: scratchPath('pnpm-state'),
  })
}

const require = createRequire(import.meta.url)
const children = new Set()
let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopping = true
    process.exitCode = signal === 'SIGINT' ? 130 : 143
    for (const child of children) child.kill(signal)
  })
}

async function run(command, commandArgs, options = {}) {
  if (stopping) throw new Error('Workspace verification was interrupted; remaining checks were not run.')
  const child = spawn(command, commandArgs, { cwd: repositoryRoot, stdio: 'inherit', env: process.env, ...options })
  children.add(child)
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) =>
        code === 0 && !stopping
          ? resolve()
          : reject(
              new Error(`Command ${signal ? 'interrupted' : 'failed'} (${signal ?? code}): ${commandArgs.join(' ')}`),
            ),
      )
    })
  } finally {
    children.delete(child)
  }
}

async function cli(packageName, binary, cliArgs) {
  const manifestPath = require.resolve(`${packageName}/package.json`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const relative = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin[binary]
  if (!relative) throw new Error(`Missing local binary ${binary}`)
  await run(process.execPath, [path.resolve(path.dirname(manifestPath), relative), ...cliArgs])
}

const vite = (config, extra) => cli('vite', 'vite', [...extra, '--config', config, '--configLoader', 'runner'])

async function build() {
  await vite('vite.config.js', ['build'])
  checkStartupAssets(taskpaneOutput())
}

async function test() {
  const files = readdirSync(path.join(repositoryRoot, 'tests'))
    .filter(name => name.endsWith('.test.mjs'))
    .sort()
    .map(name => 'tests/' + name)
  if (!files.length) throw new Error('No tests found.')
  await run(process.execPath, ['--experimental-transform-types', '--test', '--test-timeout=30000', ...files])
}

async function check() {
  await cli('prettier', 'prettier', ['--check', '.'])
  await cli('eslint', 'eslint', ['.', '--max-warnings', '0'])
  await cli('stylelint', 'stylelint', ['apps/taskpane/src/**/*.{vue,css}', '--max-warnings', '0'])
  await typecheck()
  await run(process.execPath, ['scripts/dependency-boundaries.mjs'])
  await test()
}

async function typecheck() {
  await cli('vue-tsc', 'vue-tsc', ['--noEmit', '-p', 'apps/taskpane/tsconfig.json'])
  for (const project of ['packages/core', 'packages/office', 'packages/providers', 'config']) {
    const config = project === 'config' ? 'config/tsconfig.tools.json' : `${project}/tsconfig.json`
    await cli('typescript', 'tsc', ['--noEmit', '-p', config])
  }
}

function files(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap(entry => {
      const relative = path.posix.join(prefix, entry.name)
      return entry.isDirectory() ? files(path.join(directory, entry.name), relative) : [relative]
    })
    .sort()
}

function packageBuild() {
  const source = taskpaneOutput()
  const items = new Map([
    ['LICENSE', path.join(repositoryRoot, 'LICENSE')],
    ...files(source).map(file => ['taskpane/' + file, path.join(source, file)]),
  ])
  const manifest = {
    schemaVersion: 1,
    version: JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')).version,
    entries: { taskpane: 'taskpane/index.html' },
    files: [...items].map(([file, fullPath]) => {
      const bytes = readFileSync(fullPath)
      return { path: file, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
    }),
  }
  const inventory = JSON.stringify(manifest, null, 2) + '\n'
  // Never merge a new tree with stale chunks from another build or delete a prior package.
  let destination = artifactPath('packages', 'foundation')
  if (existsSync(destination)) {
    const name = 'foundation-' + createHash('sha256').update(inventory).digest('hex').slice(0, 16)
    if (!matchesPackage(destination, manifest, inventory)) destination = artifactPath('packages', name)
    if (existsSync(destination)) {
      if (!matchesPackage(destination, manifest, inventory))
        throw new Error('Existing package has unexpected contents.')
      console.log(`Foundation package verified: ${destination}`)
      return
    }
  }
  mkdirSync(destination, { recursive: true })
  for (const [file, fullPath] of items) cpSync(fullPath, path.join(destination, file))
  writeFileSync(path.join(destination, 'package-manifest.json'), inventory, { flag: 'wx' })
  console.log(`Foundation package prepared: ${destination}`)
}
function matchesPackage(directory, manifest, inventory) {
  const file = path.join(directory, 'package-manifest.json')
  if (
    !existsSync(file) ||
    readFileSync(file, 'utf8') !== inventory ||
    files(directory).length !== manifest.files.length + 1
  )
    return false
  return manifest.files.every(entry => {
    const target = path.join(directory, entry.path)
    return existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') === entry.sha256
  })
}

async function cleanVerify() {
  const staging = scratchPath('clean-workspace')
  if (existsSync(staging))
    throw new Error('Clean-install staging already exists. Choose a fresh scratch folder for a new run.')
  mkdirSync(staging)
  const directories = [
    'apps',
    'packages',
    'scripts',
    'config',
    'deployment',
    'release/instant-use',
    'release/self-hosted',
    'public',
    'tests',
    '.github',
    '.husky',
    '.vscode',
  ]
  for (const directory of directories)
    cpSync(path.join(repositoryRoot, directory), path.join(staging, directory), {
      recursive: true,
      filter: source => path.basename(source) !== 'node_modules',
    })
  const rootFiles = readdirSync(repositoryRoot, { withFileTypes: true }).filter(
    entry =>
      entry.isFile() &&
      /\.(json|yaml|js|mjs|cjs|ts|html)$|^\.(prettier|stylelint|gitignore|node-version|nvmrc)|^(LICENSE|Dockerfile|README.*\.md)$/.test(
        entry.name,
      ),
  )
  for (const entry of rootFiles) cpSync(path.join(repositoryRoot, entry.name), path.join(staging, entry.name))
  const pnpmEntry = process.env.npm_execpath
  if (!pnpmEntry || !existsSync(pnpmEntry))
    throw new Error('Run clean verification through pnpm verify:clean so its pinned executable is known.')
  const env = { ...process.env, HUSKY: '0', WORD_GPT_SCRATCH: scratchPath('clean-artifacts') }
  const command = pnpmEntry.endsWith('.exe') ? pnpmEntry : process.execPath
  const prefix = pnpmEntry.endsWith('.exe') ? [] : [pnpmEntry]
  await run(
    command,
    [
      ...prefix,
      'install',
      '--frozen-lockfile',
      ...(process.env.npm_config_script_shell ? [`--config.scriptShell=${process.env.npm_config_script_shell}`] : []),
      '--store-dir',
      scratchPath('pnpm-store'),
      `--config.cacheDir=${scratchPath('pnpm-cache')}`,
      '--state-dir',
      scratchPath('pnpm-state'),
    ],
    { cwd: staging, env },
  )
  await run(process.execPath, ['scripts/workspace.mjs', 'verify'], { cwd: staging, env })
}

try {
  switch (action) {
    case 'dev':
    case 'dev:taskpane':
      await vite('vite.config.js', [])
      break
    case 'dev:browser':
      process.env.VITE_WORD_GPT_HOST_MODE = 'browser'
      await vite('vite.config.js', [])
      break
    case 'build':
      await build()
      break
    case 'preview':
      await vite('vite.config.js', ['preview'])
      break
    case 'check':
      await check()
      break
    case 'test':
      await test()
      break
    case 'test:browser':
      await build()
      await run(process.execPath, ['--test', '--test-timeout=45000', 'tests/browser/taskpane.mjs'])
      break
    case 'check:types':
      await typecheck()
      break
    case 'check:cycles':
      await run(process.execPath, ['scripts/dependency-boundaries.mjs'])
      break
    case 'package':
      await build()
      packageBuild()
      break
    case 'release-package':
      await build()
      await run(process.execPath, ['scripts/release.mjs', 'package'])
      break
    case 'clean':
      await cleanVerify()
      break
    case 'verify':
      await check()
      await build()
      packageBuild()
      await run(process.execPath, ['scripts/release.mjs', 'package'])
      await run(process.execPath, ['--test', 'tests/build/release.mjs'])
      break
    default:
      throw new Error('Use dev, check, build, package, release-package, verify or clean.')
  }
} catch (error) {
  for (const child of children) child.kill('SIGTERM')
  console.error(error instanceof Error ? error.message : 'Workspace command failed.')
  if (!stopping) process.exitCode = 1
}
