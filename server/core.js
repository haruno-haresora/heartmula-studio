import { createHmac, timingSafeEqual } from 'node:crypto'
import path from 'node:path'

export const API_VERSION = '1.0.0'
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 4174
export const MAX_JSON_BYTES = 256 * 1024
export const OFFICIAL_REPOSITORY = 'https://github.com/HeartMuLa/heartlib.git'
export const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:4173',
  'http://localhost:4173',
])

export const CAPABILITIES = Object.freeze({
  repository: true,
  environments: true,
  setup: true,
  generation: true,
  gallery: true,
  pickers: true,
  audio: true,
  spa: true,
})

export const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a'])
export const SETUP_STEPS = new Set(['repoReady', 'envReady', 'installReady', 'modelReady'])
export const ENVIRONMENT_PROVIDERS = new Set(['uv', 'conda', 'venv'])
export const ENVIRONMENT_MODES = new Set(['create', 'existing'])
export const RUNTIME_TARGETS = new Set(['auto', 'cuda-0', 'cpu'])

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export function assertPlainObject(value, label = 'request') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, `The ${label} must be a JSON object.`)
  }
  return value
}

export function boundedString(value, label, { required = false, max = 4096 } = {}) {
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be a string.`)
  const result = value.trim()
  if (required && result.length === 0) throw new HttpError(400, `${label} is required.`)
  if (result.length > max) throw new HttpError(400, `${label} is too long.`)
  if (result.includes('\0')) throw new HttpError(400, `${label} contains an invalid character.`)
  return result
}

export function validateEnvironmentName(value) {
  const name = boundedString(value, 'Environment name', { required: true, max: 128 })
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    throw new HttpError(400, 'Enter a valid existing Conda environment name.')
  }
  return name
}

export function validateSetup(raw) {
  const value = assertPlainObject(raw, 'setup state')
  const source = boundedString(value.source ?? '', 'Repository source', { required: true, max: 16 })
  if (source !== 'clone' && source !== 'attach') {
    throw new HttpError(400, 'Choose an official clone or a local HeartMuLa checkout.')
  }
  const environment = boundedString(value.environment ?? '', 'Environment provider', {
    required: true,
    max: 16,
  })
  if (!ENVIRONMENT_PROVIDERS.has(environment)) {
    throw new HttpError(400, 'Choose uv, Conda, or .venv before configuring the environment.')
  }
  const environmentMode = boundedString(value.environmentMode ?? 'create', 'Environment mode', {
    required: true,
    max: 16,
  })
  if (!ENVIRONMENT_MODES.has(environmentMode)) {
    throw new HttpError(400, 'Unknown environment selection mode.')
  }
  const environmentName = boundedString(value.environmentName ?? '', 'Environment name', { max: 128 })
  if (environmentMode === 'existing' && environment === 'conda' && environmentName) {
    validateEnvironmentName(environmentName)
  }
  return {
    source,
    environment,
    environmentMode,
    environmentName,
    environmentPath: boundedString(value.environmentPath ?? '', 'Environment path'),
    pythonPath: boundedString(value.pythonPath ?? '', 'Python path'),
    repositoryPath: boundedString(value.repositoryPath ?? '', 'Repository path'),
    repoReady: value.repoReady === true,
    envReady: value.envReady === true,
    installReady: value.installReady === true,
    modelReady: value.modelReady === true,
  }
}

export function requireAbsolutePath(value, label) {
  const candidate = boundedString(value, label, { required: true })
  if (!path.isAbsolute(candidate)) throw new HttpError(400, `${label} must be an absolute path.`)
  return path.resolve(candidate)
}

export function isPathInside(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export function cleanTitle(tags) {
  const source = Array.isArray(tags) && typeof tags[0] === 'string' ? tags[0] : 'HeartMuLa'
  const characters = [...source].filter((character) => /[\p{L}\p{N} _-]/u.test(character)).slice(0, 48)
  return characters.join('').trim() || 'HeartMuLa'
}

export function validateGeneration(raw) {
  const value = assertPlainObject(raw, 'generation request')
  if (typeof value.lyrics !== 'string' || value.lyrics.trim().length === 0) {
    throw new HttpError(400, 'Lyrics is required.')
  }
  if (value.lyrics.length > 100_000 || value.lyrics.includes('\0')) {
    throw new HttpError(400, 'Lyrics is too long or contains an invalid character.')
  }
  const lyrics = value.lyrics
  if (!Array.isArray(value.tags) || value.tags.length > 32) {
    throw new HttpError(400, 'Tags must be an array containing no more than 32 entries.')
  }
  const tags = value.tags.map((tag, index) => boundedString(tag, `Tag ${index + 1}`, { max: 128 }))
  const durationSeconds = Number(value.durationSeconds)
  const topK = Number(value.topK)
  const temperature = Number(value.temperature)
  const cfgScale = Number(value.cfgScale)
  if (
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 60 ||
    durationSeconds > 240 ||
    !Number.isInteger(topK) ||
    topK < 10 ||
    topK > 100 ||
    !Number.isFinite(temperature) ||
    temperature < 0.2 ||
    temperature > 1.6 ||
    !Number.isFinite(cfgScale) ||
    cfgScale < 1 ||
    cfgScale > 4
  ) {
    throw new HttpError(400, 'Generation parameters are outside the supported Studio range.')
  }
  const runtime = boundedString(value.runtime ?? '', 'Runtime target', { required: true, max: 16 })
  if (!RUNTIME_TARGETS.has(runtime)) throw new HttpError(400, 'Unknown runtime target.')
  return {
    lyrics,
    tags,
    durationSeconds,
    topK,
    temperature,
    cfgScale,
    runtime,
    galleryPath: boundedString(value.galleryPath ?? '', 'Gallery path'),
    setup: validateSetup(value.setup),
  }
}

export function checkpointStatus(repositoryPath, exists) {
  const checkpointRoot = path.join(repositoryPath, 'ckpt')
  const generator = exists(path.join(checkpointRoot, 'gen_config.json')) && exists(path.join(checkpointRoot, 'tokenizer.json'))
  const languageModel = exists(path.join(checkpointRoot, 'HeartMuLa-oss-3B'))
  const codec = exists(path.join(checkpointRoot, 'HeartCodec-oss'))
  return { generator, languageModel, codec, modelReady: generator && languageModel && codec }
}

export function createAudioToken(secret, absolutePath) {
  const encodedPath = Buffer.from(path.resolve(absolutePath), 'utf8').toString('base64url')
  const token = createHmac('sha256', secret).update(encodedPath).digest('base64url')
  return { encodedPath, token }
}

export function verifyAudioToken(secret, encodedPath, token) {
  if (typeof encodedPath !== 'string' || encodedPath.length === 0 || encodedPath.length > 16_384) return null
  if (typeof token !== 'string' || token.length !== 43) return null
  const expected = createHmac('sha256', secret).update(encodedPath).digest()
  let supplied
  try {
    supplied = Buffer.from(token, 'base64url')
  } catch {
    return null
  }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null
  let decoded
  try {
    decoded = Buffer.from(encodedPath, 'base64url').toString('utf8')
  } catch {
    return null
  }
  if (decoded.includes('\0') || !path.isAbsolute(decoded)) return null
  return path.resolve(decoded)
}

export function audioUrl(secret, absolutePath) {
  const signed = createAudioToken(secret, absolutePath)
  return `/api/audio?path=${encodeURIComponent(signed.encodedPath)}&token=${encodeURIComponent(signed.token)}`
}

export function provenancePath(outputPath) {
  const parsed = path.parse(outputPath)
  return path.join(parsed.dir, `${parsed.name}.heartmula.json`)
}

export function safeSpaPath(distRoot, pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    throw new HttpError(400, 'The requested URL contains invalid escaping.')
  }
  if (decoded.includes('\0') || decoded.includes('\\')) throw new HttpError(400, 'Invalid asset path.')
  const relative = decoded.replace(/^\/+/, '')
  const candidate = path.resolve(distRoot, relative || 'index.html')
  if (!isPathInside(distRoot, candidate)) throw new HttpError(404, 'Not found.')
  return candidate
}

export function contentType(filePath) {
  const types = {
    '.css': 'text/css; charset=utf-8',
    '.flac': 'audio/flac',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.wav': 'audio/wav',
    '.webmanifest': 'application/manifest+json',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
  }
  return types[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}
