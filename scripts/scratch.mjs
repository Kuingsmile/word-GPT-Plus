import { existsSync, lstatSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))

export function isWithin(parent, candidate, paths = path) {
  const relative = paths.relative(parent, candidate)
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative)
}

export function resolveScratchRoot(value, options = {}) {
  const platform = options.platform ?? process.platform
  const paths = platform === 'win32' ? path.win32 : path.posix
  const workspace = options.workspace ?? repositoryRoot
  if (!value || !paths.isAbsolute(value)) {
    throw new Error('Set WORD_GPT_SCRATCH to an absolute task folder.')
  }
  const resolved = paths.resolve(value)
  const resolvedWorkspace = paths.resolve(workspace)
  if (paths.relative(resolvedWorkspace, resolved) === '' || isWithin(resolvedWorkspace, resolved, paths)) {
    throw new Error('Scratch must be separate from the repository.')
  }
  if (resolved === paths.parse(resolved).root) throw new Error('Scratch must be a task folder, not a filesystem root.')
  return resolved
}

function rejectSymlinkAncestors(target) {
  let current = target
  while (current !== path.dirname(current)) {
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) {
      throw new Error('Scratch paths must not traverse symbolic links or junctions.')
    }
    current = path.dirname(current)
  }
}

export function getScratchRoot() {
  const root = resolveScratchRoot(process.env.WORD_GPT_SCRATCH)
  rejectSymlinkAncestors(root)
  mkdirSync(root, { recursive: true })
  return root
}

export function scratchPath(...segments) {
  const root = getScratchRoot()
  const target = path.resolve(root, ...segments)
  if (!isWithin(root, target)) throw new Error('Scratch output escaped its task folder.')
  rejectSymlinkAncestors(target)
  mkdirSync(path.dirname(target), { recursive: true })
  return target
}

export function taskpaneOutput() {
  const target = process.env.WORD_GPT_SCRATCH ? scratchPath('build', 'taskpane') : path.join(repositoryRoot, 'dist')
  rejectSymlinkAncestors(target)
  return target
}

export function artifactPath(...segments) {
  if (process.env.WORD_GPT_SCRATCH) return scratchPath(...segments)
  const target = path.join(repositoryRoot, 'release', 'generated', ...segments)
  rejectSymlinkAncestors(target)
  mkdirSync(path.dirname(target), { recursive: true })
  return target
}
