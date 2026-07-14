import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { WebRuntime } from './operations.js'

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'heartmula-web-runtime-'))
  const repository = path.join(root, 'heartlib')
  const environment = path.join(root, 'environment')
  const python = path.join(environment, process.platform === 'win32' ? 'python.exe' : 'bin/python')
  await fs.mkdir(path.join(repository, 'examples'), { recursive: true })
  await fs.mkdir(path.dirname(python), { recursive: true })
  await fs.mkdir(path.join(repository, 'ckpt', 'HeartMuLa-oss-3B'), { recursive: true })
  await fs.mkdir(path.join(repository, 'ckpt', 'HeartCodec-oss'), { recursive: true })
  await fs.writeFile(path.join(repository, 'pyproject.toml'), '[project]\nname="heartlib"\n')
  await fs.writeFile(path.join(repository, 'examples', 'run_music_generation.py'), '# fixture')
  await fs.writeFile(path.join(repository, 'ckpt', 'gen_config.json'), '{}')
  await fs.writeFile(path.join(repository, 'ckpt', 'tokenizer.json'), '{}')
  await fs.writeFile(python, '')
  return { root, repository, environment, python }
}

test('generation reprobes local state, uses fixed argv, publishes provenance, and scans it back', async (context) => {
  const files = await fixture()
  context.after(() => fs.rm(files.root, { recursive: true, force: true }))
  const calls = []
  const runner = async (program, args, cwd) => {
    calls.push({ program, args: [...args], cwd })
    if (args[0] === '--version') return { stdout: 'Python 3.10.14', stderr: '' }
    if (args[0] === '-c' && String(args[1]).includes('importlib.metadata')) return { stdout: 'yes', stderr: '' }
    if (args[0] === '-c' && String(args[1]).includes('torch.cuda')) return { stdout: 'no', stderr: '' }
    if (args[0] === 'examples/run_music_generation.py') {
      const output = args[args.indexOf('--save_path') + 1]
      await fs.writeFile(output, Buffer.from('ID3-fixture-audio'))
      return { stdout: 'generated', stderr: '' }
    }
    throw new Error(`Unexpected fixture command: ${program} ${args.join(' ')}`)
  }
  const runtime = await new WebRuntime({ appData: path.join(files.root, 'app-data'), commandRunner: runner }).initialize()
  const setup = {
    source: 'attach',
    environment: 'venv',
    environmentMode: 'existing',
    environmentName: '',
    environmentPath: files.environment,
    pythonPath: files.python,
    repositoryPath: files.repository,
    repoReady: false,
    envReady: false,
    installReady: false,
    modelReady: false,
  }
  const result = await runtime.generate({
    lyrics: '[Verse]\nFixture song',
    tags: ['Clean test'],
    durationSeconds: 60,
    topK: 50,
    temperature: 0.8,
    cfgScale: 2,
    runtime: 'cpu',
    galleryPath: 'Gallery',
    setup,
  })
  assert.equal(result.title, 'Clean test')
  assert.match(result.audioUrl, /^\/api\/audio\?path=/)
  assert.equal((await fs.stat(result.outputPath)).size > 0, true)
  const sidecar = result.outputPath.replace(/\.mp3$/, '.heartmula.json')
  assert.equal(JSON.parse(await fs.readFile(sidecar, 'utf8')).lyrics, '[Verse]\nFixture song')
  const generation = calls.find((call) => call.args[0] === 'examples/run_music_generation.py')
  assert.equal(generation.program, await fs.realpath(files.python))
  assert.equal(generation.args[generation.args.indexOf('--lazy_load') + 1], 'true')
  assert.equal(generation.args.includes('--save_path'), true)
  assert.equal(generation.cwd, await fs.realpath(files.repository))

  const scan = await runtime.scanGallery({ galleryPath: path.dirname(result.outputPath) })
  assert.equal(scan.tracks.length, 1)
  assert.equal(scan.tracks[0].audioPath, result.outputPath)
  assert.equal(scan.tracks[0].durationSeconds, 60)
  const restored = await runtime.audioUrlForPath(result.outputPath, scan.galleryPath)
  assert.match(restored.audioUrl, /^\/api\/audio\?path=/)
})

test('resource locks serialize the same resource while independent resources can proceed', async () => {
  const runtime = new WebRuntime({ appData: path.resolve('.test-runtime') })
  const events = []
  let releaseFirst
  const gate = new Promise((resolve) => {
    releaseFirst = resolve
  })
  const first = runtime.withLock(path.resolve('repo-a'), async () => {
    events.push('first-start')
    await gate
    events.push('first-end')
  })
  const second = runtime.withLock(path.resolve('repo-a'), async () => events.push('second'))
  const independent = runtime.withLock(path.resolve('repo-b'), async () => events.push('independent'))
  await independent
  assert.deepEqual(events, ['first-start', 'independent'])
  releaseFirst()
  await Promise.all([first, second])
  assert.deepEqual(events, ['first-start', 'independent', 'first-end', 'second'])
})

