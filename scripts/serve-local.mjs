// Shipped at the root of a release ZIP. Keep this module dependency-free.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
])
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const readLocal = name => readFileSync(new URL(name, import.meta.url))

/** Read the verified static files once. Request paths are only keys in a fixed map.
 * The server has no provider configuration, document storage or proxy routes.
 */
export function createLocalSite(read = readLocal) {
  const inventory = JSON.parse(read('local-site.json').toString())
  if (inventory.schemaVersion !== 1 || !Array.isArray(inventory.files)) throw new Error('Invalid file inventory.')
  const origin = new URL(inventory.origin)
  if (
    origin.origin !== inventory.origin ||
    origin.protocol !== 'http:' ||
    origin.port === '0' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
  )
    throw new Error(
      'The bundled manifest must use a loopback HTTP origin. For HTTPS, deploy the taskpane directory on your own site.',
    )
  const manifest = read('manifests/self-hosted.xml')
  if (
    digest(manifest) !== inventory.manifestSha256 ||
    !manifest.toString().includes('<SourceLocation DefaultValue="' + origin.origin + '/index.html"')
  )
    throw new Error('The self-hosted manifest does not match this release.')
  const files = new Map()
  for (const item of inventory.files) {
    if (
      typeof item.path !== 'string' ||
      !/^taskpane\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(item.path)
    )
      throw new Error('Invalid file in the site inventory.')
    const type = mime.get(path.extname(item.path))
    const key = item.path.slice('taskpane'.length)
    if (!type || files.has(key)) throw new Error('Unexpected site asset: ' + key)
    const bytes = read(item.path)
    const hash = digest(bytes)
    if (hash !== item.sha256 || bytes.length !== item.sizeBytes)
      throw new Error('File check failed for ' + key + '. Extract the complete ZIP again.')
    const immutable = /^\/assets\/[^/]+-[\w-]{8,}\.(?:js|css|woff2)$/.test(key)
    files.set(key, {
      bytes,
      type,
      etag: '"' + hash + '"',
      cache: immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
  }
  if (!files.has('/index.html')) throw new Error('The task pane entry is missing.')
  const server = createServer((request, response) => {
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Cache-Control', 'no-store')
    if (request.headers.host !== origin.host) {
      response.writeHead(421).end()
      return
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    const key = request.url.split('?', 1)[0]
    const file = files.get(key === '/' ? '/index.html' : key)
    if (!file) {
      response.writeHead(404).end()
      return
    }
    response.setHeader('Cache-Control', file.cache)
    response.setHeader('ETag', file.etag)
    if (request.headers['if-none-match'] === file.etag) {
      response.writeHead(304).end()
      return
    }
    response.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.bytes.length })
    response.end(request.method === 'HEAD' ? undefined : file.bytes)
  })
  return {
    server,
    origin: origin.origin,
    host: origin.hostname === '[::1]' ? '::1' : '127.0.0.1',
    port: Number(origin.port || 80),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { server, origin, host, port } = createLocalSite()
    server.on('error', error => {
      console.error(
        error.code === 'EADDRINUSE'
          ? 'This address is already in use. Stop the previous server before restarting.'
          : error.message,
      )
      process.exitCode = 1
    })
    server.listen(port, host, () => {
      console.log(
        'Word GPT Plus is running at ' +
          origin +
          '\nInstall manifests/self-hosted.xml in Word and keep this window open. Press Ctrl+C to stop.',
      )
    })
  } catch (error) {
    console.error(
      error.code === 'ENOENT' ? 'Extract the full release ZIP before starting the local site.' : error.message,
    )
    process.exitCode = 1
  }
}
