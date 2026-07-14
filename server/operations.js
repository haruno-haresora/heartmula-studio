import { constants as fsConstants, createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  AUDIO_EXTENSIONS,
  HttpError,
  OFFICIAL_REPOSITORY,
  SETUP_STEPS,
  audioUrl,
  boundedString,
  cleanTitle,
  isPathInside,
  provenancePath,
  requireAbsolutePath,
  validateEnvironmentName,
  validateGeneration,
  validateSetup,
} from './core.js'

const PYTHON_HEALTH_SCRIPT = `import importlib, importlib.metadata, sys
try:
 importlib.metadata.version(sys.argv[1]); importlib.import_module(sys.argv[2])
except BaseException:
 print('no')
else:
 print('yes')`

const DEFAULT_COMMAND_TIMEOUT = 10 * 60 * 1000
const LONG_COMMAND_TIMEOUT = 24 * 60 * 60 * 1000
const MAX_COMMAND_OUTPUT = 64 * 1024

function appendTail(current, chunk) {
  const combined = current + chunk.toString('utf8')
  return combined.length > MAX_COMMAND_OUTPUT ? combined.slice(-MAX_COMMAND_OUTPUT) : combined
}

export function defaultAppDataPath() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'com.heartmula.webui', 'web-runtime')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'com.heartmula.webui', 'web-runtime')
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'heartmula-webui', 'web-runtime')
}

export function runCommand(program, args, cwd, { timeoutMs = DEFAULT_COMMAND_TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 2_000).unref()
    }, timeoutMs)
    timer.unref()
    child.stdout.on('data', (chunk) => {
      stdout = appendTail(stdout, chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr = appendTail(stderr, chunk)
    })
    child.once('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new HttpError(422, `Could not start ${path.basename(String(program))}: ${error.message}`))
    })
    child.once('close', (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) {
        resolve({ stdout: stdout.trim(), stderr: stderr.trim() })
      } else {
        const reason = signal ? `terminated by ${signal}` : `exited with code ${code}`
        const detail = [stderr.trim(), stdout.trim()].filter(Boolean).join('\n')
        reject(new HttpError(422, `${path.basename(String(program))} ${reason}.${detail ? ` ${detail}` : ''}`))
      }
    })
  })
}

async function exists(candidate) {
  try {
    await fs.access(candidate)
    return true
  } catch {
    return false
  }
}

async function isFile(candidate) {
  try {
    return (await fs.stat(candidate)).isFile()
  } catch {
    return false
  }
}

async function isDirectory(candidate) {
  try {
    return (await fs.stat(candidate)).isDirectory()
  } catch {
    return false
  }
}

function pythonInEnvironment(root, provider) {
  if (process.platform === 'win32') {
    return provider === 'conda' ? path.join(root, 'python.exe') : path.join(root, 'Scripts', 'python.exe')
  }
  return path.join(root, 'bin', 'python')
}

function environmentRootFromPython(pythonPath) {
  const parent = path.dirname(pythonPath)
  const parentName = path.basename(parent).toLowerCase()
  return parentName === 'scripts' || parentName === 'bin' ? path.dirname(parent) : parent
}

function validatePythonFilename(candidate) {
  if (!path.basename(candidate).toLowerCase().startsWith('python')) {
    throw new HttpError(400, 'Select a Python interpreter executable, such as python.exe or bin/python.')
  }
}

function parsePythonVersion(version) {
  const match = String(version).trim().match(/(?:Python\s+)?(\d+)\.(\d+)/i)
  return match ? [Number(match[1]), Number(match[2])] : null
}

function isSupportedPython(version) {
  const parsed = parsePythonVersion(version)
  return parsed?.[0] === 3 && parsed?.[1] === 10
}

function recordEnvironment(setup, environment) {
  setup.environmentPath = environment.root
  setup.pythonPath = environment.python
}

export class WebRuntime {
  constructor({ appData = defaultAppDataPath(), commandRunner = runCommand } = {}) {
    this.appData = path.resolve(appData)
    this.commandRunner = commandRunner
    this.secret = null
    this.locks = new Map()
  }

  async initialize() {
    await fs.mkdir(this.appData, { recursive: true })
    const secretPath = path.join(this.appData, 'audio-signing.key')
    try {
      this.secret = await fs.readFile(secretPath)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const generated = randomBytes(32)
      try {
        await fs.writeFile(secretPath, generated, { flag: 'wx', mode: 0o600 })
        this.secret = generated
      } catch (writeError) {
        if (writeError.code !== 'EEXIST') throw writeError
        this.secret = await fs.readFile(secretPath)
      }
    }
    if (this.secret.length < 32) throw new Error('The audio signing key is invalid.')
    this.pickerProgram = await this.detectPickerSupport()
    this.pickersAvailable = this.pickerProgram !== null
    return this
  }

  async detectPickerSupport() {
    if (process.platform === 'win32') {
      const systemRoot = process.env.SystemRoot || 'C:\\Windows'
      const candidate = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      return (await isFile(candidate)) ? candidate : null
    }
    if (process.platform === 'darwin') return (await isFile('/usr/bin/osascript')) ? '/usr/bin/osascript' : null
    for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
      const candidate = path.join(directory, 'zenity')
      try {
        await fs.access(candidate, fsConstants.X_OK)
        return await fs.realpath(candidate)
      } catch {
        // Continue searching PATH.
      }
    }
    return null
  }

  defaultRepository() {
    return path.join(this.appData, 'heartlib')
  }

  resolveRepository(setup) {
    const requested = setup.repositoryPath.trim()
    if (!requested) return this.defaultRepository()
    return requireAbsolutePath(requested, 'Repository path')
  }

  async verifyRepository(repository) {
    if (!(await isFile(path.join(repository, 'pyproject.toml'))) || !(await isFile(path.join(repository, 'examples', 'run_music_generation.py')))) {
      throw new HttpError(422, 'The selected directory is not a compatible HeartMuLa heartlib checkout.')
    }
  }

  async withLock(resource, operation) {
    const key = path.resolve(resource)
    const previous = this.locks.get(key) ?? Promise.resolve()
    let release
    const current = new Promise((resolve) => {
      release = resolve
    })
    this.locks.set(key, current)
    await previous.catch(() => {})
    try {
      return await operation()
    } finally {
      release()
      if (this.locks.get(key) === current) this.locks.delete(key)
    }
  }

  async withLocks(resources, operation) {
    const keys = [...new Set(resources.map((resource) => path.resolve(resource)))].sort()
    const acquire = (index) => index === keys.length
      ? operation()
      : this.withLock(keys[index], () => acquire(index + 1))
    return acquire(0)
  }

  async probeRepository(repositoryPath) {
    let requested
    const raw = boundedString(repositoryPath ?? '', 'Repository path')
    if (!raw) requested = this.defaultRepository()
    else if (!path.isAbsolute(raw)) {
      return {
        exists: false,
        repositoryReady: false,
        modelReady: false,
        canonicalPath: '',
        generatorCheckpointReady: false,
        languageModelReady: false,
        codecCheckpointReady: false,
        detail: 'Choose an absolute HeartMuLa repository directory.',
      }
    } else requested = path.resolve(raw)
    if (!(await exists(requested))) {
      return {
        exists: false,
        repositoryReady: false,
        modelReady: false,
        canonicalPath: requested,
        generatorCheckpointReady: false,
        languageModelReady: false,
        codecCheckpointReady: false,
        detail: 'The configured HeartMuLa repository does not exist yet.',
      }
    }
    let canonical
    try {
      canonical = await fs.realpath(requested)
    } catch (error) {
      return {
        exists: true,
        repositoryReady: false,
        modelReady: false,
        canonicalPath: requested,
        generatorCheckpointReady: false,
        languageModelReady: false,
        codecCheckpointReady: false,
        detail: `Could not resolve repository directory: ${error.message}`,
      }
    }
    let repositoryReady = true
    try {
      await this.verifyRepository(canonical)
    } catch {
      repositoryReady = false
    }
    const generator = (await isFile(path.join(canonical, 'ckpt', 'gen_config.json'))) && (await isFile(path.join(canonical, 'ckpt', 'tokenizer.json')))
    const languageModel = await isDirectory(path.join(canonical, 'ckpt', 'HeartMuLa-oss-3B'))
    const codec = await isDirectory(path.join(canonical, 'ckpt', 'HeartCodec-oss'))
    const modelReady = generator && languageModel && codec
    return {
      exists: true,
      repositoryReady,
      modelReady,
      canonicalPath: canonical,
      generatorCheckpointReady: generator,
      languageModelReady: languageModel,
      codecCheckpointReady: codec,
      detail: repositoryReady
        ? modelReady
          ? 'Compatible heartlib checkout and all required checkpoints detected.'
          : 'Compatible heartlib checkout detected; one or more checkpoints are missing.'
        : 'The directory is not a compatible HeartMuLa heartlib checkout.',
    }
  }

  managedEnvironmentRoot(repository, provider) {
    if (provider === 'uv' || provider === 'venv') return path.join(repository, '.venv')
    if (provider === 'conda') return path.join(repository, '.env')
    throw new HttpError(400, 'Choose uv, Conda, or .venv before configuring the environment.')
  }

  async environmentFromPath(rawPath, provider) {
    const requested = requireAbsolutePath(rawPath, 'Existing environment path')
    let canonical
    try {
      canonical = await fs.realpath(requested)
    } catch (error) {
      throw new HttpError(422, `Could not resolve the existing environment: ${error.message}`)
    }
    const stats = await fs.stat(canonical)
    if (stats.isFile()) {
      validatePythonFilename(canonical)
      return { root: environmentRootFromPython(canonical), python: canonical }
    }
    if (!stats.isDirectory()) throw new HttpError(422, 'The selected environment path is not a file or directory.')
    const alternatives = [
      pythonInEnvironment(canonical, provider),
      path.join(canonical, 'python.exe'),
      path.join(canonical, 'Scripts', 'python.exe'),
      path.join(canonical, 'bin', 'python'),
    ]
    for (const candidate of [...new Set(alternatives)]) {
      if (await isFile(candidate)) return { root: canonical, python: await fs.realpath(candidate) }
    }
    throw new HttpError(422, 'The selected environment does not contain a recognizable Python executable.')
  }

  async namedCondaEnvironment(name, cwd) {
    const validName = validateEnvironmentName(name)
    const result = await this.commandRunner(
      'conda',
      ['run', '--name', validName, '--no-capture-output', 'python', '-c', 'import sys; print(sys.executable)'],
      cwd,
    )
    const candidates = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).reverse()
    for (const candidate of candidates) {
      if (path.isAbsolute(candidate) && (await isFile(candidate))) {
        const python = await fs.realpath(candidate)
        validatePythonFilename(python)
        return { root: environmentRootFromPython(python), python }
      }
    }
    throw new HttpError(422, 'Conda did not report a usable Python executable for that name.')
  }

  async resolveEnvironment(repository, setup) {
    if (setup.environmentMode === 'create') {
      const root = this.managedEnvironmentRoot(repository, setup.environment)
      return { root, python: pythonInEnvironment(root, setup.environment) }
    }
    if (setup.pythonPath) return this.environmentFromPath(setup.pythonPath, setup.environment)
    if (setup.environmentPath) return this.environmentFromPath(setup.environmentPath, setup.environment)
    if (setup.environment === 'conda') return this.namedCondaEnvironment(setup.environmentName, repository)
    throw new HttpError(400, 'Choose an existing environment directory or its Python executable.')
  }

  async pythonVersion(python, cwd) {
    try {
      const result = await this.commandRunner(python, ['--version'], cwd)
      return (result.stdout || result.stderr).trim()
    } catch {
      return ''
    }
  }

  async requireSupportedPython(python, cwd) {
    const version = await this.pythonVersion(python, cwd)
    if (!version) throw new HttpError(422, `Could not read the Python version from ${python}.`)
    if (!isSupportedPython(version)) {
      throw new HttpError(422, `HeartMuLa requires Python 3.10; the selected interpreter reports ${version}.`)
    }
    return version
  }

  async distributionHealthy(python, distribution, module, cwd) {
    try {
      const result = await this.commandRunner(python, ['-c', PYTHON_HEALTH_SCRIPT, distribution, module], cwd)
      return result.stdout.split(/\r?\n/).some((line) => line.trim() === 'yes')
    } catch {
      return false
    }
  }

  async probeEnvironment(rawSetup) {
    const setup = validateSetup(rawSetup)
    let repository
    try {
      repository = this.resolveRepository(setup)
      if (!(await isDirectory(repository))) repository = this.appData
    } catch {
      repository = this.appData
    }
    let environment
    try {
      environment = await this.resolveEnvironment(repository, setup)
    } catch (error) {
      return {
        ready: false,
        provider: setup.environment,
        mode: setup.environmentMode,
        environmentPath: setup.environmentPath,
        pythonPath: setup.pythonPath,
        pythonVersion: '',
        heartlibAvailable: false,
        huggingFaceAvailable: false,
        detail: error.message,
      }
    }
    if (!(await isFile(environment.python))) {
      return {
        ready: false,
        provider: setup.environment,
        mode: setup.environmentMode,
        environmentPath: environment.root,
        pythonPath: environment.python,
        pythonVersion: '',
        heartlibAvailable: false,
        huggingFaceAvailable: false,
        detail: 'The configured environment does not contain its expected Python executable.',
      }
    }
    const version = await this.pythonVersion(environment.python, this.appData)
    const supported = isSupportedPython(version)
    const heartlibAvailable = await this.distributionHealthy(environment.python, 'heartlib', 'heartlib', this.appData)
    const huggingFaceAvailable = await this.distributionHealthy(environment.python, 'huggingface-hub', 'huggingface_hub', this.appData)
    let detail
    if (!version) detail = 'The interpreter exists, but its Python version could not be read.'
    else if (!supported) detail = `${version} detected; HeartMuLa requires Python 3.10.`
    else if (!heartlibAvailable) detail = `${version} is compatible; heartlib is not installed or does not import cleanly.`
    else detail = `${version} and the installed heartlib distribution are healthy.`
    return {
      ready: supported,
      provider: setup.environment,
      mode: setup.environmentMode,
      environmentPath: environment.root,
      pythonPath: environment.python,
      pythonVersion: version,
      heartlibAvailable,
      huggingFaceAvailable,
      detail,
    }
  }

  async candidate(provider, name, root, python) {
    if (!(await isFile(python))) return null
    try {
      const canonicalRoot = await fs.realpath(root)
      const canonicalPython = await fs.realpath(python)
      return {
        id: `${provider}:${canonicalRoot}`,
        name,
        provider,
        path: canonicalRoot,
        pythonPath: canonicalPython,
        pythonVersion: await this.pythonVersion(canonicalPython, this.appData),
      }
    } catch {
      return null
    }
  }

  async probeEnvironments() {
    const candidates = []
    const seen = new Set()
    const add = async (candidatePromise) => {
      const candidate = await candidatePromise
      if (candidate && !seen.has(candidate.pythonPath)) {
        seen.add(candidate.pythonPath)
        candidates.push(candidate)
      }
    }
    try {
      const result = await this.commandRunner('conda', ['env', 'list', '--json'], this.appData)
      const parsed = JSON.parse(result.stdout)
      for (const environmentPath of Array.isArray(parsed.envs) ? parsed.envs : []) {
        if (typeof environmentPath !== 'string' || !path.isAbsolute(environmentPath)) continue
        await add(this.candidate('conda', path.basename(environmentPath) || 'Conda base', environmentPath, pythonInEnvironment(environmentPath, 'conda')))
      }
    } catch {
      // Conda is optional.
    }
    for (const [variable, provider] of [['VIRTUAL_ENV', 'venv'], ['CONDA_PREFIX', 'conda']]) {
      const environmentPath = process.env[variable]
      if (environmentPath && path.isAbsolute(environmentPath)) {
        await add(this.candidate(provider, path.basename(environmentPath) || 'Active environment', environmentPath, pythonInEnvironment(environmentPath, provider)))
      }
    }
    try {
      const result = await this.commandRunner('python', ['-c', 'import sys; print(sys.executable)'], this.appData)
      const python = result.stdout.split(/\r?\n/).map((line) => line.trim()).findLast((line) => path.isAbsolute(line))
      if (python) await add(this.candidate('python', 'System Python', environmentRootFromPython(python), python))
    } catch {
      // A system Python is optional.
    }
    candidates.sort((left, right) => left.provider.localeCompare(right.provider) || left.name.localeCompare(right.name))
    return candidates
  }

  async galleryDirectory(repository, rawGalleryPath) {
    const galleryPath = boundedString(rawGalleryPath ?? '', 'Gallery path')
    let selected
    if (!galleryPath || galleryPath === 'Gallery') selected = path.join(repository, 'Gallery')
    else if (path.isAbsolute(galleryPath)) selected = path.resolve(galleryPath)
    else {
      selected = path.resolve(repository, galleryPath)
      if (!isPathInside(repository, selected)) throw new HttpError(400, 'A relative Gallery path cannot leave the repository.')
    }
    await fs.mkdir(selected, { recursive: true })
    if (!(await isDirectory(selected))) throw new HttpError(422, 'The configured Gallery location is not a directory.')
    return fs.realpath(selected)
  }

  async cloneOrAttach(setup) {
    const repository = this.resolveRepository(setup)
    if (setup.source === 'clone') {
      if (await exists(repository)) {
        await this.verifyRepository(repository)
        const canonical = await fs.realpath(repository)
        setup.repositoryPath = canonical
        setup.repoReady = true
        const status = await this.probeRepository(canonical)
        setup.modelReady = status.modelReady
        return { repository: canonical, detail: 'Official HeartMuLa repository is already validated.' }
      }
      await fs.mkdir(path.dirname(repository), { recursive: true })
      await this.commandRunner('git', ['clone', OFFICIAL_REPOSITORY, repository], path.dirname(repository), { timeoutMs: LONG_COMMAND_TIMEOUT })
    } else {
      await this.verifyRepository(repository)
    }
    const canonical = await fs.realpath(repository)
    await this.verifyRepository(canonical)
    const status = await this.probeRepository(canonical)
    setup.repositoryPath = canonical
    setup.repoReady = true
    setup.modelReady = status.modelReady
    return { repository: canonical, detail: 'HeartMuLa repository validated.' }
  }

  async locatePython310(cwd) {
    const attempts = process.platform === 'win32'
      ? [['py', ['-3.10', '-c', 'import sys; print(sys.executable)']], ['python3.10', ['-c', 'import sys; print(sys.executable)']]]
      : [['python3.10', ['-c', 'import sys; print(sys.executable)']]]
    for (const [program, args] of attempts) {
      try {
        const result = await this.commandRunner(program, args, cwd)
        const candidate = result.stdout.split(/\r?\n/).map((line) => line.trim()).findLast((line) => path.isAbsolute(line))
        if (candidate && (await isFile(candidate))) return fs.realpath(candidate)
      } catch {
        // Try the next well-known Python 3.10 launcher.
      }
    }
    throw new HttpError(422, 'A Python 3.10 interpreter is required to create a standard .venv. Install Python 3.10 or select an existing compatible environment.')
  }

  async createEnvironment(repository, setup) {
    await this.verifyRepository(repository)
    setup.repoReady = true
    const environment = await this.resolveEnvironment(repository, setup)
    if (await isFile(environment.python)) {
      const version = await this.requireSupportedPython(environment.python, environment.root)
      recordEnvironment(setup, environment)
      setup.envReady = true
      return `Existing ${version} environment validated.`
    }
    if (setup.environmentMode === 'existing') {
      throw new HttpError(422, 'The selected existing environment does not contain its expected Python executable.')
    }
    if (await exists(environment.root)) {
      const contents = await fs.readdir(environment.root)
      if (contents.length > 0) throw new HttpError(409, 'The managed environment directory already exists but is not a usable Python 3.10 environment.')
    }
    if (setup.environment === 'uv') {
      await this.commandRunner('uv', ['venv', '--python', '3.10', environment.root], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    } else if (setup.environment === 'conda') {
      await this.commandRunner('conda', ['create', '--yes', '--prefix', environment.root, 'python=3.10', 'pip'], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    } else {
      const basePython = await this.locatePython310(repository)
      await this.commandRunner(basePython, ['-m', 'venv', environment.root], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    }
    if (!(await isFile(environment.python))) throw new HttpError(422, 'The environment command completed without creating its expected Python executable.')
    const version = await this.requireSupportedPython(environment.python, environment.root)
    recordEnvironment(setup, environment)
    setup.envReady = true
    return `Isolated ${version} environment created.`
  }

  async installDependencies(repository, setup) {
    await this.verifyRepository(repository)
    setup.repoReady = true
    const environment = await this.resolveEnvironment(repository, setup)
    if (!(await isFile(environment.python))) throw new HttpError(422, 'Create the selected environment before installing dependencies.')
    await this.requireSupportedPython(environment.python, environment.root)
    recordEnvironment(setup, environment)
    setup.envReady = true
    await this.commandRunner(environment.python, ['-m', 'pip', 'install', '--upgrade', 'pip'], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    await this.commandRunner(environment.python, ['-m', 'pip', 'install', '--editable', repository], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    await this.commandRunner(environment.python, ['-m', 'pip', 'install', '--upgrade', 'huggingface_hub'], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    if (!(await this.distributionHealthy(environment.python, 'heartlib', 'heartlib', this.appData))) {
      throw new HttpError(422, 'heartlib installation completed, but its distribution metadata or import health check failed.')
    }
    if (!(await this.distributionHealthy(environment.python, 'huggingface-hub', 'huggingface_hub', this.appData))) {
      throw new HttpError(422, 'Hugging Face installation completed, but its distribution metadata or import health check failed.')
    }
    setup.installReady = true
    return 'heartlib and the Hugging Face downloader installed and import-checked.'
  }

  environmentHf(environment) {
    return process.platform === 'win32' ? path.join(environment.root, 'Scripts', 'hf.exe') : path.join(environment.root, 'bin', 'hf')
  }

  async downloadModels(repository, setup) {
    await this.verifyRepository(repository)
    const environment = await this.resolveEnvironment(repository, setup)
    if (!(await isFile(environment.python))) throw new HttpError(422, 'Create the selected environment before downloading checkpoints.')
    await this.requireSupportedPython(environment.python, environment.root)
    const heartlibAvailable = await this.distributionHealthy(environment.python, 'heartlib', 'heartlib', this.appData)
    const huggingFaceAvailable = await this.distributionHealthy(environment.python, 'huggingface-hub', 'huggingface_hub', this.appData)
    if (!heartlibAvailable || !huggingFaceAvailable) {
      throw new HttpError(422, 'Install and verify heartlib and the Hugging Face downloader before downloading checkpoints.')
    }
    const hf = this.environmentHf(environment)
    if (!(await isFile(hf))) throw new HttpError(422, 'Install dependencies before downloading checkpoints.')
    recordEnvironment(setup, environment)
    setup.repoReady = true
    setup.envReady = true
    setup.installReady = true
    const checkpointRoot = path.join(repository, 'ckpt')
    await fs.mkdir(checkpointRoot, { recursive: true })
    await this.commandRunner(hf, ['download', '--local-dir', checkpointRoot, 'HeartMuLa/HeartMuLaGen'], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    await this.commandRunner(hf, ['download', '--local-dir', path.join(checkpointRoot, 'HeartMuLa-oss-3B'), 'HeartMuLa/HeartMuLa-oss-3B-happy-new-year'], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    await this.commandRunner(hf, ['download', '--local-dir', path.join(checkpointRoot, 'HeartCodec-oss'), 'HeartMuLa/HeartCodec-oss-20260123'], repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
    const status = await this.probeRepository(repository)
    if (!status.modelReady) throw new HttpError(422, 'The downloaded checkpoint layout is incomplete.')
    setup.modelReady = true
    return 'Official HeartMuLa generator and codec checkpoints downloaded and verified.'
  }

  async runSetup(raw) {
    const request = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
    if (!request) throw new HttpError(400, 'The setup request must be a JSON object.')
    const step = boundedString(request.step ?? '', 'Setup step', { required: true, max: 32 })
    if (!SETUP_STEPS.has(step)) throw new HttpError(400, 'Unknown setup operation.')
    const setup = validateSetup(request.setup)
    const lockPath = this.resolveRepository(setup)
    return this.withLock(lockPath, () => this.runSetupLocked(request, step, setup))
  }

  async runSetupLocked(request, step, setup) {
    let repository
    let detail
    if (step === 'repoReady') {
      const result = await this.cloneOrAttach(setup)
      repository = result.repository
      detail = result.detail
    } else {
      repository = await fs.realpath(this.resolveRepository(setup)).catch((error) => {
        throw new HttpError(422, `Could not resolve repository: ${error.message}`)
      })
      if (step === 'envReady') detail = await this.createEnvironment(repository, setup)
      else if (step === 'installReady') detail = await this.installDependencies(repository, setup)
      else detail = await this.downloadModels(repository, setup)
    }
    const gallery = await this.galleryDirectory(repository, request.galleryPath ?? '')
    return { setup, repositoryPath: repository, galleryPath: gallery, detail }
  }

  async torchCudaAvailable(python, cwd) {
    try {
      const result = await this.commandRunner(python, ['-c', "import torch; print('yes' if torch.cuda.is_available() and torch.cuda.device_count() > 0 else 'no')"], cwd)
      return result.stdout.split(/\r?\n/).some((line) => line.trim() === 'yes')
    } catch {
      return false
    }
  }

  async deviceFor(runtime, python, cwd) {
    if (runtime === 'cpu') return 'cpu'
    const available = await this.torchCudaAvailable(python, cwd)
    if (runtime === 'auto') return available ? 'cuda' : 'cpu'
    if (!available) throw new HttpError(422, 'CUDA:0 was selected, but PyTorch cannot access a CUDA device in the configured environment.')
    return 'cuda:0'
  }

  async reserveOutput(gallery, requestId, title) {
    const slug = title.replaceAll(' ', '-')
    for (let sequence = 0; sequence < 10_000; sequence += 1) {
      const suffix = sequence === 0 ? '' : `-${sequence}`
      const candidate = path.join(gallery, `${requestId}-${slug}${suffix}.mp3`)
      if (await exists(provenancePath(candidate))) continue
      try {
        const handle = await fs.open(candidate, 'wx')
        await handle.close()
        if (await exists(provenancePath(candidate))) {
          await fs.rm(candidate, { force: true })
          continue
        }
        return candidate
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw new HttpError(422, `Could not reserve a unique Gallery output: ${error.message}`)
      }
    }
    throw new HttpError(409, 'Could not reserve a unique Gallery filename.')
  }

  async writeProvenanceAtomic(output, requestId, data) {
    const destination = provenancePath(output)
    const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${requestId}-${randomUUID()}.tmp`)
    let handle
    try {
      handle = await fs.open(temporary, 'wx', 0o600)
      await handle.writeFile(data, 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      await fs.link(temporary, destination)
      await fs.rm(temporary, { force: true }).catch(() => {})
      return destination
    } catch (error) {
      if (handle) await handle.close().catch(() => {})
      await fs.rm(temporary, { force: true }).catch(() => {})
      if (error.code === 'EEXIST') throw new HttpError(409, 'The provenance destination already exists; no existing file was overwritten.')
      throw new HttpError(422, `Could not atomically publish track provenance: ${error.message}`)
    }
  }

  async generate(raw) {
    const request = validateGeneration(raw)
    const repository = await fs.realpath(this.resolveRepository(request.setup)).catch((error) => {
      throw new HttpError(422, `Could not resolve repository: ${error.message}`)
    })
    const galleryLock = request.galleryPath && path.isAbsolute(request.galleryPath)
      ? request.galleryPath
      : path.join(repository, request.galleryPath || 'Gallery')
    return this.withLocks([repository, galleryLock], () => this.generateLocked(request, repository))
  }

  async generateLocked(request, repository) {
    await this.verifyRepository(repository)
    const environment = await this.resolveEnvironment(repository, request.setup)
    if (!(await isFile(environment.python))) throw new HttpError(422, 'Complete environment setup before generating.')
    await this.requireSupportedPython(environment.python, environment.root)
    const heartlibAvailable = await this.distributionHealthy(environment.python, 'heartlib', 'heartlib', this.appData)
    const huggingFaceAvailable = await this.distributionHealthy(environment.python, 'huggingface-hub', 'huggingface_hub', this.appData)
    if (!heartlibAvailable || !huggingFaceAvailable) {
      throw new HttpError(422, 'The configured Python 3.10 environment does not have healthy heartlib and Hugging Face installations.')
    }
    const checkpointRoot = path.join(repository, 'ckpt')
    const repositoryProbe = await this.probeRepository(repository)
    if (!repositoryProbe.repositoryReady || !repositoryProbe.modelReady) {
      throw new HttpError(422, 'The compatible repository or one or more required checkpoints are missing.')
    }
    const gallery = await this.galleryDirectory(repository, request.galleryPath)
    const requestId = `${Date.now()}-${randomBytes(4).toString('hex')}`
    const stagingRoot = path.join(gallery, '.heartmula-staging')
    const staging = path.join(stagingRoot, randomUUID())
    await fs.mkdir(staging, { recursive: false }).catch(async (error) => {
      if (error.code !== 'ENOENT') throw error
      await fs.mkdir(stagingRoot, { recursive: true })
      await fs.mkdir(staging)
    })
    const lyricsPath = path.join(staging, 'lyrics.txt')
    const tagsPath = path.join(staging, 'tags.txt')
    const title = cleanTitle(request.tags)
    let output
    try {
      await fs.writeFile(lyricsPath, request.lyrics, { flag: 'wx' })
      await fs.writeFile(tagsPath, request.tags.join(','), { flag: 'wx' })
      output = await this.reserveOutput(gallery, requestId, title)
      const device = await this.deviceFor(request.runtime, environment.python, repository)
      const lengthMs = request.durationSeconds * 1000
      const args = [
        'examples/run_music_generation.py',
        '--model_path', checkpointRoot,
        '--version', '3B',
        '--lyrics', lyricsPath,
        '--tags', tagsPath,
        '--save_path', output,
        '--max_audio_length_ms', String(lengthMs),
        '--topk', String(request.topK),
        '--temperature', String(request.temperature),
        '--cfg_scale', String(request.cfgScale),
        '--mula_device', device,
        '--codec_device', device,
        '--lazy_load', device === 'cpu' ? 'true' : 'false',
      ]
      await this.commandRunner(environment.python, args, repository, { timeoutMs: LONG_COMMAND_TIMEOUT })
      const stats = await fs.stat(output).catch(() => null)
      if (!stats?.isFile() || stats.size === 0) throw new HttpError(422, 'HeartMuLa completed without creating a non-empty output file.')
      await this.writeProvenanceAtomic(output, requestId, JSON.stringify({
        title,
        lyrics: request.lyrics,
        tags: request.tags,
        model: 'HeartMuLa OSS 3B',
        max_audio_length_ms: lengthMs,
        top_k: request.topK,
        temperature: request.temperature,
        cfg_scale: request.cfgScale,
        runtime: request.runtime,
      }, null, 2))
      return {
        outputPath: output,
        title,
        durationSeconds: request.durationSeconds,
        audioUrl: audioUrl(this.secret, output),
      }
    } catch (error) {
      if (output) await fs.rm(output, { force: true }).catch(() => {})
      throw error
    } finally {
      await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }

  async audioUrlForPath(rawPath, rawGalleryPath) {
    const requested = requireAbsolutePath(rawPath, 'Audio path')
    const gallery = requireAbsolutePath(rawGalleryPath, 'Gallery path')
    const canonicalGallery = await fs.realpath(gallery).catch(() => {
      throw new HttpError(404, 'The Gallery directory does not exist.')
    })
    const canonicalAudio = await fs.realpath(requested).catch(() => {
      throw new HttpError(404, 'The audio file does not exist.')
    })
    if (!isPathInside(canonicalGallery, canonicalAudio) || canonicalGallery === canonicalAudio) {
      throw new HttpError(403, 'The requested audio file is outside the configured Gallery.')
    }
    if (!AUDIO_EXTENSIONS.has(path.extname(canonicalAudio).toLowerCase()) || !(await isFile(canonicalAudio))) {
      throw new HttpError(415, 'The requested file is not a supported audio file.')
    }
    await this.readValidProvenance(canonicalAudio)
    return { audioUrl: audioUrl(this.secret, canonicalAudio) }
  }

  async readValidProvenance(audioPath) {
    const sidecar = provenancePath(audioPath)
    let stats
    try {
      stats = await fs.lstat(sidecar)
    } catch {
      throw new HttpError(403, 'Audio playback is limited to generated Gallery tracks with provenance.')
    }
    if (stats.isSymbolicLink() || !stats.isFile() || stats.size === 0 || stats.size > 256 * 1024) {
      throw new HttpError(403, 'The track provenance is invalid.')
    }
    let value
    try {
      value = JSON.parse(await fs.readFile(sidecar, 'utf8'))
    } catch {
      throw new HttpError(403, 'The track provenance is invalid.')
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(403, 'The track provenance is invalid.')
    if (typeof value.title !== 'string' || value.title.length === 0 || value.title.length > 256) {
      throw new HttpError(403, 'The track provenance is invalid.')
    }
    if (!Array.isArray(value.tags) || value.tags.length > 32 || value.tags.some((tag) => typeof tag !== 'string' || tag.length > 128)) {
      throw new HttpError(403, 'The track provenance is invalid.')
    }
    if (typeof value.lyrics !== 'string' || value.lyrics.length > 100_000) throw new HttpError(403, 'The track provenance is invalid.')
    return value
  }

  async scanGallery(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'The Gallery scan request must be a JSON object.')
    const galleryValue = boundedString(raw.galleryPath ?? '', 'Gallery path')
    const repositoryValue = boundedString(raw.repositoryPath ?? '', 'Repository path')
    let selected
    if (galleryValue && path.isAbsolute(galleryValue)) selected = path.resolve(galleryValue)
    else if (repositoryValue && path.isAbsolute(repositoryValue)) selected = path.resolve(repositoryValue, galleryValue || 'Gallery')
    else throw new HttpError(400, 'Choose an absolute Gallery path or provide its absolute repository path.')
    const gallery = await fs.realpath(selected).catch(() => {
      throw new HttpError(404, 'The Gallery directory does not exist.')
    })
    if (!(await isDirectory(gallery))) throw new HttpError(404, 'The Gallery directory does not exist.')
    const entries = await fs.readdir(gallery, { withFileTypes: true })
    if (entries.length > 10_000) throw new HttpError(413, 'The Gallery contains too many entries to scan safely.')
    const tracks = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.heartmula.json')) continue
      const stem = entry.name.slice(0, -'.heartmula.json'.length)
      let audioPath = null
      for (const extension of AUDIO_EXTENSIONS) {
        const candidate = path.join(gallery, `${stem}${extension}`)
        if (await isFile(candidate)) {
          audioPath = await fs.realpath(candidate)
          break
        }
      }
      if (!audioPath || !isPathInside(gallery, audioPath)) continue
      let provenance
      try {
        provenance = await this.readValidProvenance(audioPath)
      } catch {
        continue
      }
      const stats = await fs.stat(audioPath)
      if (stats.size === 0) continue
      const durationSeconds = Number.isFinite(provenance.max_audio_length_ms)
        ? Math.max(0, Math.round(provenance.max_audio_length_ms / 1000))
        : 0
      tracks.push({
        id: stem,
        title: provenance.title,
        tags: provenance.tags,
        durationSeconds,
        createdAt: stats.birthtime.toISOString(),
        lyrics: provenance.lyrics,
        model: typeof provenance.model === 'string' ? provenance.model : 'HeartMuLa OSS 3B',
        audioPath,
        audioUrl: audioUrl(this.secret, audioPath),
        provenancePath: provenancePath(audioPath),
      })
    }
    tracks.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    return { galleryPath: gallery, tracks }
  }

  async resolveSignedAudio(encodedPath, token) {
    const { verifyAudioToken } = await import('./core.js')
    const requested = verifyAudioToken(this.secret, encodedPath, token)
    if (!requested) throw new HttpError(403, 'The audio link is invalid.')
    if (!AUDIO_EXTENSIONS.has(path.extname(requested).toLowerCase())) throw new HttpError(415, 'Unsupported audio format.')
    let canonical
    try {
      canonical = await fs.realpath(requested)
    } catch {
      throw new HttpError(404, 'The audio file no longer exists.')
    }
    const samePath = process.platform === 'win32'
      ? canonical.toLowerCase() === requested.toLowerCase()
      : canonical === requested
    if (!samePath) throw new HttpError(403, 'The audio link no longer resolves to its signed file.')
    const stats = await fs.stat(canonical)
    if (!stats.isFile()) throw new HttpError(404, 'The audio file no longer exists.')
    await this.readValidProvenance(canonical)
    return { path: canonical, stats, stream: (options) => createReadStream(canonical, options) }
  }

  async pickDirectory() {
    return this.runPicker('directory')
  }

  async pickPython() {
    return this.runPicker('python')
  }

  async runPicker(kind) {
    if (!this.pickersAvailable) throw new HttpError(501, 'No supported graphical file picker is available on this computer.')
    let program
    let args
    if (process.platform === 'win32') {
      program = this.pickerProgram
      const directoryScript = "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog() -eq 'OK'){[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Write($d.SelectedPath)}"
      const pythonScript = "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter='Python interpreter (python*.exe)|python*.exe'; $d.CheckFileExists=$true; if($d.ShowDialog() -eq 'OK'){[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Write($d.FileName)}"
      args = ['-NoProfile', '-STA', '-Command', kind === 'directory' ? directoryScript : pythonScript]
    } else if (process.platform === 'darwin') {
      program = this.pickerProgram
      args = kind === 'directory'
        ? ['-e', 'POSIX path of (choose folder with prompt "Choose a directory")']
        : ['-e', 'POSIX path of (choose file with prompt "Choose a Python interpreter")']
    } else {
      program = this.pickerProgram
      args = kind === 'directory'
        ? ['--file-selection', '--directory', '--title=Choose a directory']
        : ['--file-selection', '--title=Choose a Python interpreter']
    }
    try {
      const result = await this.commandRunner(program, args, this.appData, { timeoutMs: 10 * 60 * 1000 })
      const selected = result.stdout.trim()
      if (!selected) return { path: null }
      if (!path.isAbsolute(selected)) throw new HttpError(422, 'The picker returned an invalid path.')
      if (kind === 'python') validatePythonFilename(selected)
      return { path: selected }
    } catch (error) {
      if (/exited with code 1\b/.test(error.message)) return { path: null }
      throw error
    }
  }
}
