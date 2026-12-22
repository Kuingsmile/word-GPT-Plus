import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { EndpointProfileSchema } from '../packages/core/src/endpoints.ts'
import { generateManifest, manifestOrigin, manifestVersion, validateManifest } from '../scripts/release.mjs'

test('The checked-in hosted and local manifests have matching production identity and asset origins', () => {
  const hosted = generateManifest('instant-use')
  const local = generateManifest('self-hosted')
  assert.equal(hosted.id, local.id)
  assert.notEqual(local.id, generateManifest('dev').id)
  assert.equal(local.origin, 'http://localhost:3000')
  assert.equal(hosted.origin, 'https://word.msq.pub')
  for (const profile of ['self-hosted', 'instant-use']) {
    const manifest = generateManifest(profile)
    const tracked = readFileSync(
      new URL('../release/' + profile + '/manifest.xml', import.meta.url),
      'utf8',
    ).replaceAll('\r\n', '\n')
    assert.equal(manifest.xml, tracked)
    assert.deepEqual(generateManifest('static', manifest.origin), manifest)
    assert.throws(() => validateManifest(manifest.xml.replace('/assets/icon-16.png', '/unknown.png'), manifest.origin))
  }
  assert.throws(() => generateManifest('unknown'))
  assert.throws(() => generateManifest('instant-use', 'http://localhost:8080'))
})
test('Remote hosts require HTTPS while loopback sites and custom model endpoints support HTTP', () => {
  const endpoint = baseUrl =>
    EndpointProfileSchema.safeParse({
      schemaVersion: 1,
      kind: 'endpoint_profile',
      id: 'local',
      label: 'Local',
      adapter: 'compatible_chat',
      protocol: 'chat_completions',
      baseUrl,
      auth: 'none',
      model: 'local',
      azureDeployment: '',
      azureApiVersion: '',
    }).success
  for (const origin of [
    'http://localhost',
    'http://localhost:8080',
    'http://127.0.0.1:3000',
    'http://[::1]:3000',
    'https://example.test',
    'https://my-site.test:8443',
  ]) {
    assert.equal(manifestOrigin(origin), origin)
    assert.equal(endpoint(origin + '/v1'), true)
    assert.ok(generateManifest('static', origin).xml.includes(origin + '/index.html'))
  }
  for (const origin of [
    'http://example.test',
    'http://localhost.example.test',
    'http://192.168.0.10:3000',
    'http://0.0.0.0',
    'http://127.1',
    'http://localhost:0',
    'http://localhost:65536',
    'http://localhost@other.test',
    'https://user:pwd@example.test',
    'http://localhost?token=s',
    'https://example.test#hash',
    'ftp://localhost',
  ]) {
    assert.throws(() => manifestOrigin(origin), origin)
    assert.equal(endpoint(origin), false, origin)
  }
  for (const origin of ['https://example.test/', 'https://example.test/assets', 'http://localhost:80'])
    assert.throws(() => manifestOrigin(origin))
})
test('Release candidate and stable versions map to monotonically increasing Office versions', () => {
  assert.equal(manifestVersion('3.0.0-rc.1'), '3.0.0.1')
  assert.equal(manifestVersion('3.0.0'), '3.0.0.65535')
  for (const invalid of ['3.0.0-rc.0', '3.0.0-rc.65535', '3.0', '65536.0.0'])
    assert.throws(() => manifestVersion(invalid))
})
