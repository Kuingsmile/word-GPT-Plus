import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { unzipSync, zipSync } from 'fflate'

import { artifactPath, repositoryRoot, taskpaneOutput } from './scratch.mjs'

const read = relative => readFileSync(path.join(repositoryRoot, relative))
const template = read('deployment/manifest/word.xml').toString().replaceAll('\r\n', '\n')
const profiles = JSON.parse(read('deployment/manifest/profiles.json'))
const applicationVersion = JSON.parse(read('package.json')).version
const version = manifestVersion(applicationVersion)
const publishedAssets = [
  '/index.html',
  '/Support.html',
  '/assets/icon-16.png',
  '/assets/icon-32.png',
  '/assets/icon-64.png',
  '/assets/icon-80.png',
]
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Stage generated files next to their destination. A failed write leaves the previous artifact intact.
function writeArtifact(filename, contents) {
  if (existsSync(filename)) {
    if (!lstatSync(filename).isFile()) throw new Error('Expected a regular generated file.')
    if (readFileSync(filename).equals(Buffer.from(contents))) return
  }
  const staging = filename + '.' + randomUUID() + '.tmp'
  writeFileSync(staging, contents, { flag: 'wx' })
  renameSync(staging, filename)
}

export function manifestVersion(application) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.([1-9]\d*))?$/.exec(application)
  if (!match) throw new Error('Use a stable application version or a numbered release candidate.')
  const [, major, minor, patch, candidate] = match
  if ([major, minor, patch].some(part => Number(part) > 65535) || Number(candidate) >= 65535)
    throw new Error('Application version exceeds the Office version range.')
  return [major, minor, patch, candidate ?? '65535'].join('.')
}

export function manifestOrigin(input) {
  const parsed = new URL(input)
  const localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  if (
    (parsed.protocol !== 'https:' && !localHttp) ||
    parsed.port === '0' ||
    parsed.origin !== input ||
    !/^(?:[a-z\d.-]+|\[[a-f\d:]+\])$/i.test(parsed.hostname)
  )
    throw new Error('Provide a canonical origin with no path, credentials, query or fragment. HTTP requires loopback.')
  return parsed.origin
}

export function generateManifest(profile, override) {
  const defaults = {
    dev: profiles.developmentOrigin,
    static: profiles.staticOrigin,
    'instant-use': profiles.staticOrigin,
    'self-hosted': profiles.selfHostedOrigin,
  }
  if (!Object.hasOwn(defaults, profile)) throw new Error('Choose dev, static, instant-use or self-hosted.')
  if (profile === 'instant-use' && override !== undefined) throw new Error('Use the static profile for a custom site.')
  const origin = manifestOrigin(override ?? defaults[profile])
  const id = profile === 'dev' ? profiles.developmentId : profiles.productionId
  const name = profile === 'dev' ? 'Word GPT Plus Dev' : 'Word GPT Plus'
  const values = { ORIGIN: origin, ID: id, NAME: name, VERSION: version }
  const xml = template.replaceAll(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('Unknown manifest template token.')
    return values[key]
  })
  validateManifest(xml, origin)
  return { id, origin, version, xml }
}

export function validateManifest(xml, origin) {
  const urls = [
    ...xml.matchAll(
      /<(?:IconUrl|HighResolutionIconUrl|SupportUrl|SourceLocation|bt:Url|bt:Image)\b[^>]*? DefaultValue="([^"]+)"/g,
    ),
  ].map(([, url]) => url)
  const references = [...xml.matchAll(/resid="([^"]+)"/g)].map(([, id]) => id)
  const resources = [...xml.matchAll(/<bt:(?:Image|Url|String) id="([^"]+)"/g)].map(([, id]) => id)
  const paths = urls.map(url => {
    const parsed = new URL(url)
    if (parsed.origin !== origin || parsed.href !== origin + parsed.pathname)
      throw new Error('Manifest URL escaped its canonical origin.')
    return parsed.pathname
  })
  if (
    urls.length !== 8 ||
    JSON.stringify([...new Set(paths)].sort()) !== JSON.stringify(publishedAssets.toSorted()) ||
    new Set(resources).size !== resources.length ||
    !references.every(id => resources.includes(id)) ||
    !resources.every(id => references.includes(id)) ||
    !xml.includes('xsi:type="ShowTaskpane"') ||
    !xml.includes(`<SourceLocation DefaultValue="${origin}/index.html"`) ||
    !xml.includes(`<bt:Url id="Pane.Url" DefaultValue="${origin}/index.html"`) ||
    /<(?:FunctionFile|FunctionName|AppDomains)\b/.test(xml)
  )
    throw new Error('Manifest asset or command resources do not match the published Word entry points.')
}

function directoryFiles(directory, prefix) {
  return readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => (left.name < right.name ? -1 : Number(left.name > right.name)))
    .flatMap(entry => {
      const filename = path.join(directory, entry.name)
      const archivePath = path.posix.join(prefix, entry.name)
      if (entry.isDirectory()) return directoryFiles(filename, archivePath)
      if (!entry.isFile()) throw new Error('Only regular build outputs can be packaged.')
      return [[archivePath, readFileSync(filename)]]
    })
}

function fileInventory(entries) {
  return entries.map(([filename, bytes]) => ({ path: filename, sizeBytes: bytes.length, sha256: sha256(bytes) }))
}

function writeArchive(destination, name, entries) {
  const sorted = entries.toSorted(([left], [right]) => (left < right ? -1 : Number(left > right)))
  const zip = zipSync(Object.fromEntries(sorted), { level: 6, mtime: new Date(2000, 0, 1) })
  const reopened = Object.entries(unzipSync(zip))
  const files = fileInventory(sorted)
  if (JSON.stringify(fileInventory(reopened)) !== JSON.stringify(files))
    throw new Error('Archive contents differ from the package inventory.')
  writeArtifact(path.join(destination, name), zip)
  return { path: name, sizeBytes: zip.length, sha256: sha256(zip), files }
}

export function packageRelease() {
  const manifests = {
    dev: generateManifest('dev'),
    static: generateManifest('static', process.env.WORD_GPT_STATIC_ORIGIN),
    'instant-use': generateManifest('instant-use'),
    'self-hosted': generateManifest('self-hosted', process.env.WORD_GPT_SELF_HOSTED_ORIGIN),
  }
  const taskpane = directoryFiles(taskpaneOutput(), 'taskpane')
  const files = new Map(taskpane)
  for (const asset of [...publishedAssets, '/PrivacyPage.html', '/info.css']) {
    const bytes = files.get('taskpane' + asset)
    if (!bytes?.length) throw new Error(`Package is missing ${asset}.`)
    if (asset.endsWith('.png')) {
      const size = Number(/icon-(\d+)\.png$/.exec(asset)[1])
      if (
        bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        bytes.readUInt32BE(16) !== size ||
        bytes.readUInt32BE(20) !== size
      )
        throw new Error(`Package icon has invalid dimensions or format: ${asset}.`)
    }
  }
  const html = files.get('taskpane/index.html').toString()
  for (const [, asset] of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g))
    if (!files.has('taskpane' + asset)) throw new Error('Task pane HTML references an absent build asset.')
  if (!html.includes('/assets/') || !files.get('taskpane/Support.html').includes('href="/PrivacyPage.html"'))
    throw new Error('Task pane entry or support/privacy navigation is missing.')
  const destination = artifactPath('packages', 'release')
  mkdirSync(destination, { recursive: true })
  const standalone = Object.entries(manifests).map(([profile, manifest]) => [
    `manifest-${profile}.xml`,
    Buffer.from(manifest.xml),
  ])
  for (const [name, bytes] of standalone) writeArtifact(path.join(destination, name), bytes)
  const selfHosted = manifests['self-hosted']
  const localSite = JSON.stringify(
    {
      schemaVersion: 1,
      origin: selfHosted.origin,
      manifestSha256: sha256(selfHosted.xml),
      files: fileInventory(taskpane),
    },
    null,
    2,
  )
  const archive = writeArchive(destination, `word-gpt-plus-${applicationVersion}-static.zip`, [
    ['LICENSE', read('LICENSE')],
    ['START-HERE.txt', read('deployment/START-HERE.txt')],
    ['serve-local.mjs', read('scripts/serve-local.mjs')],
    ['local-site.json', Buffer.from(localSite + '\n')],
    ...taskpane,
    ['manifest.xml', Buffer.from(manifests.static.xml)],
    ['manifests/instant-use.xml', Buffer.from(manifests['instant-use'].xml)],
    ['manifests/self-hosted.xml', Buffer.from(manifests['self-hosted'].xml)],
  ])
  const artifacts = [archive, ...fileInventory(standalone)]
  writeArtifact(
    path.join(destination, 'package-manifest.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        applicationVersion,
        manifestVersion: version,
        profiles: Object.fromEntries(Object.entries(manifests).map(([name, { id, origin }]) => [name, { id, origin }])),
        artifacts,
      },
      null,
      2,
    ) + '\n',
  )
  writeArtifact(
    path.join(destination, 'SHA256SUMS.txt'),
    artifacts.map(item => `${item.sha256}  ${item.path}\n`).join(''),
  )
  console.log(`Local packages for ${applicationVersion} prepared: ${destination}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, profile, origin, ...extra] = process.argv.slice(2)
  if (action === 'manifest' && profile && extra.length === 0) {
    const manifest = generateManifest(profile, origin)
    const destination = artifactPath('manifests', `manifest-${profile}.xml`)
    writeArtifact(destination, manifest.xml)
    console.log(destination)
  } else if (action === 'package' && !profile) {
    packageRelease()
  } else {
    throw new Error('Use manifest <dev|static|instant-use|self-hosted> [origin] or package.')
  }
}
