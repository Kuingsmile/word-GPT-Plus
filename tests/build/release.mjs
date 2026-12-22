import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import path from 'node:path'
import { test } from 'node:test'

import { unzipSync } from 'fflate'

import { generateManifest } from '../../scripts/release.mjs'
import { artifactPath, taskpaneOutput } from '../../scripts/scratch.mjs'
import { createLocalSite } from '../../scripts/serve-local.mjs'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
function releaseArchive() {
  const base = artifactPath('packages', 'release')
  const read = file => readFileSync(path.join(base, file))
  const data = JSON.parse(read('package-manifest.json'))
  const archive = data.artifacts.find(f => f.path.endsWith('.zip'))
  return { read, data, archive, files: unzipSync(read(archive.path)) }
}
test('The release ZIP includes the built site and matching production XML, and every file passes its checksum', () => {
  const { read, data, archive, files } = releaseArchive()
  const sums = read('SHA256SUMS.txt').toString()
  for (const file of data.artifacts) {
    const bytes = read(file.path)
    assert.equal(bytes.length, file.sizeBytes)
    assert.equal(sha256(bytes), file.sha256)
    assert.ok(sums.includes(file.sha256 + '  ' + file.path + '\n'))
  }
  assert.deepEqual(Object.keys(files).sort(), archive.files.map(f => f.path).sort())
  for (const entry of archive.files) {
    assert.equal(sha256(files[entry.path]), entry.sha256, entry.path)
    if (entry.path.startsWith('taskpane/'))
      assert.equal(sha256(readFileSync(path.join(taskpaneOutput(), entry.path.slice(9)))), entry.sha256)
  }
  const xml = file => Buffer.from(files[file]).toString()
  assert.equal(xml('manifest.xml'), generateManifest('static', process.env.WORD_GPT_STATIC_ORIGIN).xml)
  for (const profile of ['instant-use', 'self-hosted']) {
    const manifest = generateManifest(
      profile,
      profile === 'self-hosted' ? process.env.WORD_GPT_SELF_HOSTED_ORIGIN : undefined,
    )
    assert.equal(xml('manifests/' + profile + '.xml'), manifest.xml)
    assert.equal(read('manifest-' + profile + '.xml').toString(), manifest.xml)
    assert.equal(data.profiles[profile].origin, manifest.origin)
  }
  assert.ok(Object.keys(files).some(file => /^taskpane\/assets\/docx-worker-[\w-]+\.js$/.test(file)))
  assert.deepEqual(
    Buffer.from(files['serve-local.mjs']),
    readFileSync(new URL('../../scripts/serve-local.mjs', import.meta.url)),
  )
  assert.match(xml('START-HERE.txt'), /node serve-local\.mjs/)
  assert.deepEqual(
    JSON.parse(xml('local-site.json')).files,
    archive.files.filter(file => file.path.startsWith('taskpane/')),
  )
  for (const file of ['index.html', 'Support.html', 'PrivacyPage.html', 'info.css', 'assets/icon-32.png'])
    assert.ok(files['taskpane/' + file]?.length)
  assert.ok(
    Object.keys(files).every(
      file => !file.endsWith('.map') && !file.includes('node_modules') && !file.includes('tests/'),
    ),
  )
})

test('The packaged local launcher checks the bundle and serves only its static inventory on loopback', async t => {
  const { files, data } = releaseArchive()
  const read = key => Buffer.from(files[key])
  const origin = new URL(data.profiles['self-hosted'].origin)
  if (origin.protocol === 'https:') {
    assert.throws(() => createLocalSite(read), /loopback HTTP/)
    return
  }
  const damaged = key => name => (name === key ? Buffer.from('changed') : read(name))
  assert.throws(() => createLocalSite(damaged('manifests/self-hosted.xml')), /manifest/)
  assert.throws(() => createLocalSite(damaged('taskpane/index.html')), /File check/)
  const { server, host, port } = createLocalSite(read)
  assert.equal(host, origin.hostname === '[::1]' ? '::1' : '127.0.0.1')
  assert.equal(port, Number(origin.port || 80))
  // The test binds a free port so it can coexist with a live Word session.
  server.listen(0, host)
  t.after(() => server.close())
  await once(server, 'listening')
  const get = (url, method = 'GET', headers = {}) =>
    new Promise((resolve, reject) => {
      request(
        { host, port: server.address().port, path: url, method, headers: { Host: origin.host, ...headers } },
        res => {
          const chunks = []
          res.on('data', chunk => chunks.push(chunk))
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers }))
        },
      )
        .on('error', reject)
        .end()
    })
  const home = await get('/')
  assert.equal(home.status, 200)
  assert.deepEqual(home.body, read('taskpane/index.html'))
  assert.equal(home.headers['cache-control'], 'no-cache')
  assert.equal(home.headers['referrer-policy'], 'no-referrer')
  assert.equal((await get('/index.html?origin=Word', 'GET', { 'If-None-Match': home.headers.etag })).status, 304)
  const entry = home.body.toString().match(/src="(\/assets\/index-[\w-]+\.js)"/)[1]
  const asset = await get(entry, 'HEAD')
  assert.equal(asset.status, 200)
  assert.equal(asset.body.length, 0)
  assert.match(asset.headers['cache-control'], /immutable/)
  assert.match(asset.headers['content-type'], /javascript/)
  for (const name of ['/manifest.xml', '/local-site.json', '/serve-local.mjs', '/missing.js'])
    assert.equal((await get(name)).status, 404)
  assert.equal((await get('/', 'POST')).status, 405)
  assert.equal((await get('/', 'GET', { Host: 'other.test' })).status, 421)
  for (const name of ['/Support.html', '/PrivacyPage.html', '/info.css', '/assets/icon-80.png'])
    assert.deepEqual((await get(name)).body, read('taskpane' + name))
})
