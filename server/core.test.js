import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  HttpError,
  audioUrl,
  cleanTitle,
  createAudioToken,
  isPathInside,
  provenancePath,
  safeSpaPath,
  validateGeneration,
  validateSetup,
  verifyAudioToken,
} from './core.js'

const baseSetup = {
  source: 'attach',
  environment: 'conda',
  environmentMode: 'existing',
  environmentName: 'heartmula-310',
  environmentPath: '',
  pythonPath: '',
  repositoryPath: path.resolve('heartlib'),
  repoReady: false,
  envReady: false,
  installReady: false,
  modelReady: false,
}

test('setup validation accepts only fixed providers, modes, sources, and safe Conda names', () => {
  assert.equal(validateSetup(baseSetup).environmentName, 'heartmula-310')
  assert.throws(
    () => validateSetup({ ...baseSetup, environmentName: 'base && calc.exe' }),
    (error) => error instanceof HttpError && error.status === 400,
  )
  assert.throws(() => validateSetup({ ...baseSetup, environment: 'shell' }), /Choose uv, Conda, or \.venv/)
  assert.throws(() => validateSetup({ ...baseSetup, source: 'remote' }), /official clone/)
})

test('generation validation bounds every user-controlled model parameter', () => {
  const valid = validateGeneration({
    lyrics: '[Verse]\nA small test',
    tags: ['C-pop', 'warm'],
    durationSeconds: 60,
    topK: 50,
    temperature: 0.9,
    cfgScale: 2,
    runtime: 'auto',
    galleryPath: 'Gallery',
    setup: baseSetup,
  })
  assert.equal(valid.durationSeconds, 60)
  assert.throws(() => validateGeneration({ ...valid, durationSeconds: 59 }), /supported Studio range/)
  assert.throws(() => validateGeneration({ ...valid, runtime: 'cuda; rm -rf' }), /Unknown runtime/)
  assert.throws(() => validateGeneration({ ...valid, tags: new Array(33).fill('tag') }), /no more than 32/)
})

test('titles and provenance filenames are deterministic and filesystem-safe', () => {
  assert.equal(cleanTitle([' 夜 空 / ../../ ']), '夜 空')
  assert.equal(cleanTitle([]), 'HeartMuLa')
  assert.equal(provenancePath(path.join('Gallery', 'track.mp3')), path.join('Gallery', 'track.heartmula.json'))
})

test('audio HMAC tokens are stable and reject tampering', () => {
  const secret = Buffer.alloc(32, 7)
  const target = path.resolve('Gallery', 'track.mp3')
  const signed = createAudioToken(secret, target)
  assert.equal(verifyAudioToken(secret, signed.encodedPath, signed.token), target)
  assert.equal(verifyAudioToken(secret, `${signed.encodedPath}A`, signed.token), null)
  assert.equal(verifyAudioToken(Buffer.alloc(32, 8), signed.encodedPath, signed.token), null)
  assert.match(audioUrl(secret, target), /^\/api\/audio\?path=/)
})

test('SPA paths remain inside dist and reject encoded traversal', () => {
  const root = path.resolve('dist')
  assert.equal(safeSpaPath(root, '/assets/app.js'), path.join(root, 'assets', 'app.js'))
  assert.equal(isPathInside(root, path.join(root, 'assets', 'app.js')), true)
  assert.equal(isPathInside(root, path.resolve(root, '..', 'secret.txt')), false)
  assert.throws(() => safeSpaPath(root, '/%2e%2e/secret.txt'), /Not found/)
})

