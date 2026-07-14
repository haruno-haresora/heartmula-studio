import type { RuntimeTarget, SetupState } from './types'

export type HostSetupStep = 'repoReady' | 'envReady' | 'installReady' | 'modelReady'

export type HostEnvironmentMode = 'create' | 'existing'

export type HostSetupState = SetupState & {
  environmentMode?: HostEnvironmentMode
  environmentName?: string
  environmentPath?: string
  pythonPath?: string
}

export type HostRepositoryProbe = {
  exists: boolean
  repositoryReady: boolean
  modelReady: boolean
  canonicalPath: string
  generatorCheckpointReady: boolean
  languageModelReady: boolean
  codecCheckpointReady: boolean
  detail: string
}

export type HostEnvironmentCandidate = {
  id: string
  name: string
  provider: string
  path: string
  pythonPath: string
  pythonVersion?: string
}

export type HostEnvironmentProbe = {
  ready: boolean
  provider: string
  mode: string
  environmentPath: string
  pythonPath: string
  pythonVersion: string
  heartlibAvailable: boolean
  huggingFaceAvailable: boolean
  detail: string
}

export type HostCapabilities = {
  repository: boolean
  environments: boolean
  setup: boolean
  generation: boolean
  pickers: boolean
  audio: boolean
  gallery: boolean
  spa?: boolean
}

export type HostConnection = {
  available: boolean
  kind: 'tauri' | 'web' | 'none'
  label: string
  detail: string
  baseUrl?: string
  version?: string
  capabilities: HostCapabilities
}

type HostSetupResponse = {
  setup: HostSetupState
  repositoryPath: string
  galleryPath: string
  detail: string
}

type HostGenerationResponse = {
  outputPath: string
  title: string
  durationSeconds: number
  audioUrl?: string
}

export type HostGalleryTrack = {
  id: string
  title: string
  tags: string[]
  durationSeconds: number
  createdAt: string
  lyrics: string
  model: string
  audioPath: string
  audioUrl: string
  provenancePath: string
}

export type HostGalleryScan = {
  galleryPath: string
  tracks: HostGalleryTrack[]
}

type WebHealthResponse = {
  ok: boolean
  name?: string
  version?: string
  target?: string
  host?: string
  capabilities?: Partial<HostCapabilities> | string[]
  sessionToken?: string
}

const fullCapabilities: HostCapabilities = {
  repository: true,
  environments: true,
  setup: true,
  generation: true,
  pickers: true,
  audio: true,
  gallery: true,
  spa: true,
}

const noCapabilities: HostCapabilities = {
  repository: false,
  environments: false,
  setup: false,
  generation: false,
  pickers: false,
  audio: false,
  gallery: false,
  spa: false,
}

let connectedWebBase: string | null = null
let cachedWebConnection: HostConnection | null = null
let webSessionToken: string | null = null

export function isDesktopHost() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function configuredWebBase() {
  const environment = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
  const configured = environment?.VITE_HEARTMULA_WEB_HOST?.trim()
  // Production is served by the loopback host itself; Vite development proxies
  // /api to that same host. Keeping the default same-origin avoids broad CORS.
  const fallback = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4174'
  const candidate = configured || fallback

  try {
    const url = new URL(candidate)
    const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
    if (!loopbackHosts.has(url.hostname)) return fallback
    return url.origin
  } catch {
    return fallback
  }
}

function normalizeCapabilities(value: WebHealthResponse['capabilities']): HostCapabilities {
  if (Array.isArray(value)) {
    const has = (name: keyof HostCapabilities) => value.includes(name)
    return {
      repository: has('repository'),
      environments: has('environments'),
      setup: has('setup'),
      generation: has('generation'),
      pickers: has('pickers'),
      audio: has('audio'),
      gallery: has('gallery'),
      spa: has('spa'),
    }
  }
  return { ...noCapabilities, ...value }
}

function webUrl(path: string, base = connectedWebBase ?? configuredWebBase()) {
  return new URL(path, `${base}/`).toString()
}

async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null) as T | { error?: string } | null
  if (!response.ok) {
    const detail = payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
      ? payload.error
      : `Local web host request failed (${response.status}).`
    throw new Error(detail)
  }
  return payload as T
}

async function requestWeb<T>(path: string, init?: RequestInit): Promise<T> {
  const connection = connectedWebBase ? null : await detectHost()
  if (connection && !connection.available) throw new Error(connection.detail)
  try {
    const response = await fetch(webUrl(path), {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(webSessionToken ? { 'X-HeartMuLa-Token': webSessionToken } : {}),
        ...init?.headers,
      },
      mode: 'cors',
      credentials: 'same-origin',
    })
    if (response.status === 401 || response.status === 403) {
      connectedWebBase = null
      cachedWebConnection = null
      webSessionToken = null
    }
    return await readJson<T>(response)
  } catch (error) {
    if (error instanceof TypeError) {
      connectedWebBase = null
      cachedWebConnection = null
      webSessionToken = null
    }
    throw error
  }
}

function webPost<T>(path: string, body: unknown) {
  return requestWeb<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

export function initialHostConnection(): HostConnection {
  if (isDesktopHost()) {
    return {
      available: true,
      kind: 'tauri',
      label: 'Tauri desktop host',
      detail: 'Connected through the native Tauri runtime.',
      capabilities: fullCapabilities,
    }
  }
  return {
    available: false,
    kind: 'none',
    label: 'Checking local web host',
    detail: `Checking ${configuredWebBase()} for the HeartMuLa web runtime.`,
    baseUrl: configuredWebBase(),
    capabilities: noCapabilities,
  }
}

export async function detectHost(force = false): Promise<HostConnection> {
  if (isDesktopHost()) return initialHostConnection()
  if (cachedWebConnection && !force) return cachedWebConnection

  const baseUrl = configuredWebBase()
  const baseHostname = new URL(baseUrl).hostname
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(baseHostname)) {
    connectedWebBase = null
    cachedWebConnection = null
    webSessionToken = null
    return {
      available: false,
      kind: 'none',
      label: 'Local web host offline',
      detail: 'This static page is not running on loopback. Start the local HeartMuLa web host to use local repositories, models, and generation.',
      baseUrl,
      capabilities: noCapabilities,
    }
  }
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 2500)
  try {
    const response = await fetch(webUrl('/api/health', baseUrl), {
      signal: controller.signal,
      mode: 'cors',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const health = await readJson<WebHealthResponse>(response)
    if (!health.ok || !['web', undefined].includes(health.target ?? health.host)) {
      throw new Error('The service on port 4174 is not a HeartMuLa web runtime.')
    }
    if (typeof health.sessionToken !== 'string' || !health.sessionToken) {
      throw new Error('The local web host did not issue a session token.')
    }
    connectedWebBase = baseUrl
    webSessionToken = health.sessionToken
    cachedWebConnection = {
      available: true,
      kind: 'web',
      label: 'Local web host connected',
      detail: `${health.name ?? 'HeartMuLa Web Runtime'} ${health.version ?? ''} is ready at ${baseUrl}.`.replace(/\s+/g, ' '),
      baseUrl,
      version: health.version,
      capabilities: normalizeCapabilities(health.capabilities),
    }
    return cachedWebConnection
  } catch (error) {
    connectedWebBase = null
    cachedWebConnection = null
    webSessionToken = null
    const reason = error instanceof Error && error.name !== 'AbortError' ? ` ${error.message}` : ''
    return {
      available: false,
      kind: 'none',
      label: 'Local web host offline',
      detail: `Start the local HeartMuLa web host on ${baseUrl}; a remotely hosted static page cannot access local models by itself.${reason}`,
      baseUrl,
      capabilities: noCapabilities,
    }
  } finally {
    window.clearTimeout(timeout)
  }
}

async function invokeHost<T>(command: string, args?: Record<string, unknown>) {
  if (isDesktopHost()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<T>(command, args)
  }

  switch (command) {
    case 'run_setup_step':
      return webPost<T>('/api/setup', args?.request)
    case 'probe_repository':
      return webPost<T>('/api/probe/repository', args?.request)
    case 'probe_environment':
      return webPost<T>('/api/probe/environment', args?.request)
    case 'probe_environments':
      return requestWeb<T>('/api/environments')
    case 'generate_music':
      return webPost<T>('/api/generate', args?.request)
    default:
      throw new Error(`Unsupported HeartMuLa host command: ${command}`)
  }
}

export async function runHostSetupStep(request: {
  step: HostSetupStep
  setup: HostSetupState
  galleryPath: string
}): Promise<HostSetupResponse> {
  return invokeHost<HostSetupResponse>('run_setup_step', { request })
}

export async function probeRepository(repositoryPath: string): Promise<HostRepositoryProbe> {
  return invokeHost<HostRepositoryProbe>('probe_repository', { request: { repositoryPath } })
}

export async function probeEnvironment(setup: HostSetupState): Promise<HostEnvironmentProbe> {
  return invokeHost<HostEnvironmentProbe>('probe_environment', { request: { setup } })
}

export async function probeEnvironments(): Promise<HostEnvironmentCandidate[]> {
  return invokeHost<HostEnvironmentCandidate[]>('probe_environments')
}

export async function runHostGeneration(request: {
  lyrics: string
  tags: string[]
  durationSeconds: number
  topK: number
  temperature: number
  cfgScale: number
  runtime: RuntimeTarget
  galleryPath: string
  setup: HostSetupState
}): Promise<HostGenerationResponse> {
  const result = await invokeHost<HostGenerationResponse>('generate_music', { request })
  if (result.audioUrl && !isDesktopHost()) result.audioUrl = webUrl(result.audioUrl)
  return result
}

export async function scanGallery(galleryPath: string, repositoryPath?: string): Promise<HostGalleryScan> {
  const result = await webPost<HostGalleryScan>('/api/gallery/scan', { galleryPath, repositoryPath })
  result.tracks = result.tracks.map((track) => ({ ...track, audioUrl: webUrl(track.audioUrl) }))
  return result
}

export async function pickNativeDirectory(title: string) {
  if (isDesktopHost()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const selection = await open({ directory: true, multiple: false, title })
    return typeof selection === 'string' ? selection : null
  }
  const result = await webPost<{ path: string | null }>('/api/picker/directory', { title })
  return result.path
}

export async function pickPythonExecutable(title: string) {
  if (isDesktopHost()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const selection = await open({ directory: false, multiple: false, title })
    return typeof selection === 'string' ? selection : null
  }
  const result = await webPost<{ path: string | null }>('/api/picker/python', { title })
  return result.path
}

function isBrowserSource(path: string) {
  return /^(https?:|blob:|data:)/i.test(path)
}

export async function localAudioSource(path: string, galleryPath?: string) {
  if (isBrowserSource(path)) return path
  if (isDesktopHost()) {
    const { convertFileSrc } = await import('@tauri-apps/api/core')
    return convertFileSrc(path)
  }
  if (!galleryPath) throw new Error('The Gallery path is required to authorize local audio playback.')
  const result = await webPost<{ audioUrl: string }>('/api/audio/url', { path, galleryPath })
  return webUrl(result.audioUrl)
}
