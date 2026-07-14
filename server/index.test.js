import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createRuntimeServer, parseByteRange } from './index.js'
import { WebRuntime } from './operations.js'

const ORIGIN = 'http://127.0.0.1:4173'

async function listen(instance) {
  await new Promise((resolve, reject) => {
    instance.server.once('error', reject)
    instance.server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = instance.server.address()
  return `http://127.0.0.1:${port}`
}

test('byte ranges support full, open, and suffix forms and reject invalid ranges', () => {
  assert.deepEqual(parseByteRange('bytes=2-5', 10), { start: 2, end: 5 })
  assert.deepEqual(parseByteRange('bytes=7-', 10), { start: 7, end: 9 })
  assert.deepEqual(parseByteRange('bytes=-3', 10), { start: 7, end: 9 })
  assert.throws(() => parseByteRange('bytes=20-21', 10), /outside/)
  assert.throws(() => parseByteRange('bytes=0-1,4-5', 10), /invalid/)
})

test('health, environments, POST origin enforcement, body limits, and SPA fallback work', async (context) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'heartmula-http-'))
  context.after(() => fs.rm(root, { recursive: true, force: true }))
  const dist = path.join(root, 'dist')
  await fs.mkdir(path.join(dist, 'assets'), { recursive: true })
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><title>HeartMuLa</title>')
  await fs.writeFile(path.join(dist, 'assets', 'app.js'), 'export {}')
  const runtime = {
    pickersAvailable: false,
    probeEnvironments: async () => [{ id: 'fixture', name: 'Fixture Python' }],
    probeRepository: async (repositoryPath) => ({ canonicalPath: repositoryPath, repositoryReady: false }),
  }
  const instance = await createRuntimeServer({ runtime, distRoot: dist })
  context.after(() => new Promise((resolve) => instance.server.close(resolve)))
  const base = await listen(instance)

  const health = await fetch(`${base}/api/health`)
  assert.equal(health.status, 200)
  const healthBody = await health.json()
  assert.equal(healthBody.ok, true)
  assert.equal(healthBody.capabilities.spa, true)
  assert.equal(healthBody.capabilities.pickers, false)
  assert.equal(typeof healthBody.sessionToken, 'string')
  assert.equal(healthBody.sessionToken.length, 43)

  const environments = await fetch(`${base}/api/environments`, {
    headers: { Origin: ORIGIN, 'X-HeartMuLa-Token': healthBody.sessionToken },
  })
  assert.equal(environments.status, 200)
  assert.equal((await environments.json())[0].id, 'fixture')

  const rejected = await fetch(`${base}/api/probe/repository`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repositoryPath: path.resolve('heartlib') }),
  })
  assert.equal(rejected.status, 403)

  const accepted = await fetch(`${base}/api/probe/repository`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-HeartMuLa-Token': healthBody.sessionToken },
    body: JSON.stringify({ repositoryPath: path.resolve('heartlib') }),
  })
  assert.equal(accepted.status, 200)

  const oversized = await fetch(`${base}/api/probe/repository`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-HeartMuLa-Token': healthBody.sessionToken },
    body: JSON.stringify({ repositoryPath: 'x'.repeat(300_000) }),
  })
  assert.equal(oversized.status, 413)

  const route = await fetch(`${base}/settings`)
  assert.equal(route.status, 200)
  assert.match(await route.text(), /HeartMuLa/)
  const asset = await fetch(`${base}/assets/app.js`)
  assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8')
})

test('signed audio supports GET, HEAD, Range, MIME protection, and token rejection', async (context) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'heartmula-audio-http-'))
  context.after(() => fs.rm(root, { recursive: true, force: true }))
  const gallery = path.join(root, 'Gallery')
  const dist = path.join(root, 'dist')
  const audioPath = path.join(gallery, 'fixture.mp3')
  await fs.mkdir(gallery)
  await fs.mkdir(dist)
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html>')
  await fs.writeFile(audioPath, Buffer.from('0123456789'))
  await fs.writeFile(path.join(gallery, 'fixture.heartmula.json'), JSON.stringify({
    title: 'Fixture',
    lyrics: 'Test',
    tags: ['test'],
    model: 'HeartMuLa OSS 3B',
    max_audio_length_ms: 60_000,
  }))
  const runtime = await new WebRuntime({ appData: path.join(root, 'app-data') }).initialize()
  const signed = await runtime.audioUrlForPath(audioPath, gallery)
  const instance = await createRuntimeServer({ runtime, distRoot: dist })
  context.after(() => new Promise((resolve) => instance.server.close(resolve)))
  const base = await listen(instance)

  const ranged = await fetch(`${base}${signed.audioUrl}`, { headers: { Origin: ORIGIN, Range: 'bytes=2-5' } })
  assert.equal(ranged.status, 206)
  assert.equal(await ranged.text(), '2345')
  assert.equal(ranged.headers.get('content-range'), 'bytes 2-5/10')
  assert.equal(ranged.headers.get('content-type'), 'audio/mpeg')
  assert.equal(ranged.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(ranged.headers.get('cross-origin-resource-policy'), 'same-site')
  assert.equal(ranged.headers.get('access-control-allow-origin'), ORIGIN)

  const head = await fetch(`${base}${signed.audioUrl}`, { method: 'HEAD', headers: { Origin: ORIGIN } })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), '10')
  assert.equal(await head.text(), '')

  const tampered = new URL(`${base}${signed.audioUrl}`)
  tampered.searchParams.set('token', 'A'.repeat(43))
  assert.equal((await fetch(tampered, { headers: { Origin: ORIGIN } })).status, 403)
})

test('Host validation rejects DNS-rebinding style requests', async (context) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'heartmula-host-http-'))
  context.after(() => fs.rm(root, { recursive: true, force: true }))
  const runtime = { pickersAvailable: false }
  const instance = await createRuntimeServer({ runtime, distRoot: path.join(root, 'dist') })
  context.after(() => new Promise((resolve) => instance.server.close(resolve)))
  await listen(instance)
  const { port } = instance.server.address()
  const status = await new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port, path: '/api/health', headers: { Host: 'attacker.example' } }, (response) => {
      response.resume()
      response.on('end', () => resolve(response.statusCode))
    })
    request.on('error', reject)
    request.end()
  })
  assert.equal(status, 403)
})
