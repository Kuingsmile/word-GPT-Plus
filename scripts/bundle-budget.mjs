import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

// Also include requests made after mount when the browser suite measures a fresh Word session.
// Count each asset once even when both modulepreload and an import reference it.
export function checkStartupAssets(directory, requested = []) {
  const html = readFileSync(path.join(directory, 'index.html'), 'utf8')
  const paths = new Set([...html.matchAll(/(?:href|src)="(\/assets\/[\w.-]+\.(?:js|css))"/g)].map(m => m[1]))
  for (const pathname of requested) {
    if (!/^\/assets\/[\w.-]+\.(?:js|css)$/.test(pathname)) throw new Error('Unexpected task pane asset path.')
    paths.add(pathname)
  }
  const sizes = { js: 0, css: 0 }
  for (const asset of paths) {
    const type = asset.endsWith('.js') ? 'js' : 'css'
    sizes[type] += gzipSync(readFileSync(path.join(directory, asset))).length
  }
  if (!sizes.js || !sizes.css) throw new Error('Missing the startup script or stylesheet.')
  console.log(`Task pane startup (gzip): ${sizes.js} bytes JS, ${sizes.css} bytes CSS`)
  if (sizes.js > 165 * 1024 || sizes.css > 15 * 1024)
    throw new Error('Startup size exceeded its budget. Check for eager SDK, editor, or adapter imports.')
  return sizes
}
