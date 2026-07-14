import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  Cpu,
  Database,
  Download,
  FolderGit2,
  FolderOpen,
  Gauge,
  HardDrive,
  Heart,
  LayoutGrid,
  Library,
  Languages,
  ListMusic,
  ListTodo,
  LockKeyhole,
  Mic2,
  Monitor,
  MoreHorizontal,
  Moon,
  Music2,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Type,
  Volume2,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react'
import {
  defaultCreativeProfile,
  defaultPreferences,
  defaultSetup,
  starterJobs,
  starterPlaylists,
  starterTracks,
  themeModes,
  themeNames,
} from './data'
import { languageOptions, localizeElement } from './i18n'
import { routeForView, viewFromPath } from './routes'
import {
  detectHost,
  initialHostConnection,
  localAudioSource,
  pickNativeDirectory,
  pickPythonExecutable,
  probeEnvironment,
  probeEnvironments,
  probeRepository,
  runHostGeneration,
  runHostSetupStep,
  scanGallery,
} from './runtime'
import type { HostConnection, HostGalleryTrack, HostSetupStep } from './runtime'
import type { AppPreferences, CreativeProfile, EnvironmentCandidate, GenerationPreset, Job, JobStage, Language, Playlist, RuntimeTarget, SetupState, ThemeId, Track, View } from './types'

const navItems: Array<{ id: View; label: string; icon: typeof Sparkles }> = [
  { id: 'studio', label: 'Studio', icon: Sparkles },
  { id: 'gallery', label: 'Gallery', icon: Library },
  { id: 'playlists', label: 'Playlists', icon: ListMusic },
  { id: 'jobs', label: 'Jobs', icon: ListTodo },
]

const systemItems: Array<{ id: View; label: string; icon: typeof Sparkles }> = [
  { id: 'setup', label: 'Setup', icon: FolderGit2 },
  { id: 'models', label: 'Models', icon: Database },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

const sectionNames = ['Intro', 'Verse', 'Prechorus', 'Chorus', 'Bridge', 'Outro']
const defaultLyrics = ''
const STORAGE_VERSION = '2026-07-practice-ready-v3'

function hostError(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : fallback
}

function isAbsoluteLocalPath(path: string) {
  return /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(path.trim())
}

function galleryDuration(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

function galleryCreatedAt(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function prepareCleanWorkspace() {
  if (window.localStorage.getItem('heartmula.storage-version') === STORAGE_VERSION) return
  Object.keys(window.localStorage).filter((key) => key.startsWith('heartmula.')).forEach((key) => window.localStorage.removeItem(key))
  window.localStorage.setItem('heartmula.storage-version', STORAGE_VERSION)
}

function initialViewFromLocation() {
  const initialView = viewFromPath(window.location.pathname)
  if (window.location.pathname === '/') window.history.replaceState({}, '', routeForView.studio)
  return initialView
}

function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function useStored<T>(key: string, fallback: T, normalize?: (value: T) => T) {
  const [value, setValue] = useState<T>(() => {
    const loaded = loadStored(key, fallback)
    return normalize ? normalize(loaded) : loaded
  })
  useEffect(() => {
    window.localStorage.setItem(key, JSON.stringify(value))
  }, [key, value])
  return [value, setValue] as const
}

function useResolvedTheme(preferences: AppPreferences) {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const listener = () => setSystemDark(query.matches)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  }, [])

  return preferences.appearance === 'light'
    ? preferences.lightTheme
    : preferences.appearance === 'dark'
      ? preferences.darkTheme
      : systemDark
        ? preferences.darkTheme
        : preferences.lightTheme
}

export default function App() {
  prepareCleanWorkspace()
  const [hostConnection, setHostConnection] = useState<HostConnection>(initialHostConnection)
  const [hostProbeBusy, setHostProbeBusy] = useState(!hostConnection.available)
  const hostAvailable = hostConnection.available
  const [view, setView] = useState<View>(initialViewFromLocation)
  const [storedPreferences, setPreferences] = useStored<AppPreferences>('heartmula.preferences', defaultPreferences)
  const [tracks, setTracks] = useStored<Track[]>('heartmula.tracks', starterTracks)
  const [playlists, setPlaylists] = useStored<Playlist[]>('heartmula.playlists', starterPlaylists)
  const [jobs, setJobs] = useStored<Job[]>('heartmula.jobs', starterJobs, (storedJobs) => storedJobs.map((job) => ['succeeded', 'failed'].includes(job.stage) ? job : { ...job, stage: 'failed', detail: 'Interrupted when the local host closed. Review the source before running again.' }))
  const [storedSetup, setSetup] = useStored<SetupState>('heartmula.setup', defaultSetup)
  const [lyrics, setLyrics] = useStored('heartmula.draft.lyrics', defaultLyrics)
  const [tags, setTags] = useStored<string[]>('heartmula.draft.tags', [])
  const [activeTrackId, setActiveTrackId] = useStored<string>('heartmula.active-track', '')
  const [isPlaying, setIsPlaying] = useState(false)
  const [playQueue, setPlayQueue] = useState<string[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 680)
  const [tagInput, setTagInput] = useState('')
  const [duration, setDuration] = useStored('heartmula.draft.duration', 210)
  const [topK, setTopK] = useStored('heartmula.draft.top-k', 50)
  const [temperature, setTemperature] = useStored('heartmula.draft.temperature', 1)
  const [cfgScale, setCfgScale] = useStored('heartmula.draft.cfg', 1.5)
  const [generationPreset, setGenerationPreset] = useStored<GenerationPreset>('heartmula.draft.preset', 'balanced')
  const [creativeProfile, setCreativeProfile] = useStored<CreativeProfile>('heartmula.creative-profile', defaultCreativeProfile)
  const [advanced, setAdvanced] = useState(false)
  const [galleryFilter, setGalleryFilter] = useState('')
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('')
  const [customThemeName, setCustomThemeName] = useStored('heartmula.custom-theme-name', 'Custom Studio')
  const [customAccent, setCustomAccent] = useStored('heartmula.custom-theme-accent', '#cba6f7')
  const [environmentCandidates, setEnvironmentCandidates] = useState<EnvironmentCandidate[]>([])
  const [runtimeProbeBusy, setRuntimeProbeBusy] = useState(false)
  const appShellRef = useRef<HTMLDivElement>(null)
  const mobileSidebarButtonRef = useRef<HTMLButtonElement>(null)
  const runtimeSnapshotRef = useRef<SetupState>({ ...defaultSetup, ...storedSetup })

  const preferences = { ...defaultPreferences, ...storedPreferences }
  const setup = { ...defaultSetup, ...storedSetup }
  const resolvedTheme = useResolvedTheme(preferences)
  const activeTrack = tracks.find((track) => track.id === activeTrackId) ?? tracks[0]
  const selectedPlaylist = playlists.find((playlist) => playlist.id === selectedPlaylistId) ?? playlists[0]
  const readyCount = [setup.repoReady, setup.envReady, setup.installReady, setup.modelReady].filter(Boolean).length
  const canProbeRepository = hostAvailable && hostConnection.capabilities.repository
  const canManageEnvironments = hostAvailable && hostConnection.capabilities.environments
  const canRunSetup = hostAvailable && hostConnection.capabilities.setup
  const canGenerate = hostAvailable && hostConnection.capabilities.generation
  const canPickPaths = hostAvailable && hostConnection.capabilities.pickers

  const refreshHostConnection = useCallback(async () => {
    setHostProbeBusy(true)
    const connection = await detectHost(true)
    setHostConnection(connection)
    setHostProbeBusy(false)
    return connection
  }, [])
  const handlePlaybackError = useCallback(() => {
    setIsPlaying(false)
    setToast('This audio file could not be played.')
  }, [])

  function navigate(nextView: View, replace = false) {
    const nextPath = routeForView[nextView]
    if (window.location.pathname !== nextPath) window.history[replace ? 'replaceState' : 'pushState']({}, '', nextPath)
    setView(nextView)
    if (window.innerWidth <= 680) setSidebarOpen(false)
  }

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = resolvedTheme
    root.style.setProperty('--app-font-size', `${preferences.fontSize}px`)
    root.style.setProperty('--app-font-family', preferences.fontFamily)
    root.style.setProperty('--custom-accent', customAccent)
    document.body.classList.toggle('reduce-motion', preferences.reducedMotion)
  }, [customAccent, preferences.fontFamily, preferences.fontSize, preferences.reducedMotion, resolvedTheme])

  useLayoutEffect(() => {
    document.documentElement.lang = preferences.language
    if (appShellRef.current) localizeElement(appShellRef.current, preferences.language)
  })

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(null), 3600)
    return () => window.clearTimeout(timeout)
  }, [toast])

  useEffect(() => {
    if (hostConnection.kind === 'tauri') return
    let active = true
    const probe = async () => {
      const connection = await detectHost(true)
      if (!active) return
      setHostConnection(connection)
      setHostProbeBusy(false)
    }
    void probe()
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void probe() }, 12_000)
    const onFocus = () => { void probe() }
    window.addEventListener('focus', onFocus)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
    }
  }, [hostConnection.kind])

  useEffect(() => {
    const onPopState = () => setView(viewFromPath(window.location.pathname))
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && window.innerWidth <= 680) {
        setSidebarOpen(false)
        window.requestAnimationFrame(() => mobileSidebarButtonRef.current?.focus())
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      const nextPath = routeForView.gallery
      if (window.location.pathname !== nextPath) window.history.pushState({}, '', nextPath)
      setView('gallery')
      window.setTimeout(() => document.querySelector<HTMLInputElement>('.search-input input')?.focus(), 0)
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [])

  useEffect(() => {
    if (!canProbeRepository || !canManageEnvironments) return
    let active = true
    const snapshot = runtimeSnapshotRef.current

    void (async () => {
      const patch: Partial<SetupState> = {}
      if (snapshot.repositoryPath.trim()) {
        try {
          const repository = await probeRepository(snapshot.repositoryPath)
          patch.repositoryPath = repository.canonicalPath || snapshot.repositoryPath
          patch.repoReady = repository.repositoryReady
          patch.modelReady = repository.modelReady
          if (!repository.repositoryReady) patch.installReady = false
        } catch {
          patch.repoReady = false
          patch.installReady = false
          patch.modelReady = false
        }
      } else {
        patch.repoReady = false
        patch.modelReady = false
      }

      const shouldProbeEnvironment = snapshot.environmentMode === 'existing'
        ? Boolean(snapshot.environmentName.trim() || snapshot.environmentPath.trim() || snapshot.pythonPath.trim())
        : snapshot.envReady || snapshot.installReady
      if (shouldProbeEnvironment) {
        try {
          const environment = await probeEnvironment(snapshot)
          patch.environmentPath = environment.environmentPath || snapshot.environmentPath
          patch.pythonPath = environment.pythonPath || snapshot.pythonPath
          patch.envReady = environment.ready
          patch.installReady = Boolean(patch.repoReady) && environment.ready && environment.heartlibAvailable && environment.huggingFaceAvailable
        } catch {
          patch.envReady = false
          patch.installReady = false
        }
      } else {
        patch.envReady = false
        patch.installReady = false
      }

      if (active) setSetup((current) => ({ ...current, ...patch }))
    })()

    return () => { active = false }
  }, [canManageEnvironments, canProbeRepository, setSetup])

  useEffect(() => {
    if (hostConnection.kind !== 'web' || !hostConnection.capabilities.gallery) return
    const galleryPath = preferences.galleryPath.trim()
    const repositoryPath = setup.repositoryPath.trim()
    if (!repositoryPath && !isAbsoluteLocalPath(galleryPath)) return
    let active = true

    const timeout = window.setTimeout(() => { void scanGallery(galleryPath, repositoryPath || undefined)
      .then((result) => {
        if (!active) return
        if (result.galleryPath && result.galleryPath !== preferences.galleryPath) {
          setPreferences((current) => ({ ...current, galleryPath: result.galleryPath }))
        }
        setTracks((current) => {
          const remaining = [...current]
          const hydrated = result.tracks.map((entry: HostGalleryTrack) => {
            const existingIndex = remaining.findIndex((track) => (
              track.id === entry.id
              || track.sourcePath === entry.audioPath
              || track.audioPath === entry.audioPath
              || track.audioPath === entry.audioUrl
            ))
            const existing = existingIndex >= 0 ? remaining.splice(existingIndex, 1)[0] : undefined
            return {
              id: existing?.id ?? entry.id,
              title: entry.title,
              tags: entry.tags,
              duration: galleryDuration(entry.durationSeconds),
              createdAt: galleryCreatedAt(entry.createdAt),
              mood: existing?.mood ?? 'Gallery render',
              color: existing?.color ?? customAccent,
              favorite: existing?.favorite ?? false,
              lyrics: entry.lyrics,
              model: entry.model,
              status: 'ready' as const,
              audioPath: entry.audioPath,
              sourcePath: entry.audioPath,
            }
          })
          return [...hydrated, ...remaining]
        })
      })
      .catch(() => {
        // A scan failure must not remove locally remembered tracks. The host
        // status poll and explicit Settings validation expose actionable errors.
      })
    }, 300)

    return () => { active = false; window.clearTimeout(timeout) }
  }, [customAccent, hostConnection.capabilities.gallery, hostConnection.kind, preferences.galleryPath, setPreferences, setTracks, setup.repositoryPath])

  const filteredTracks = useMemo(() => {
    const query = galleryFilter.trim().toLowerCase()
    if (!query) return tracks
    return tracks.filter((track) => [track.title, track.tags.join(' '), track.mood].join(' ').toLowerCase().includes(query))
  }, [galleryFilter, tracks])

  function showToast(message: string) {
    setToast(message)
  }

  function updatePointerGlow(event: React.PointerEvent<HTMLDivElement>) {
    if (!appShellRef.current || preferences.reducedMotion) return
    appShellRef.current.style.setProperty('--pointer-x', `${event.clientX}px`)
    appShellRef.current.style.setProperty('--pointer-y', `${event.clientY}px`)
  }

  function addTag(value: string) {
    const next = value.trim().replace(/,+$/, '')
    if (!next || tags.some((tag) => tag.toLowerCase() === next.toLowerCase())) return
    setTags([...tags, next])
    setTagInput('')
  }

  function addSection(section: string) {
    setLyrics((current) => `${current.trimEnd()}\n\n[${section}]\n`)
  }

  function updateJob(id: string, patch: Partial<Job>) {
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...patch } : job)))
  }

  async function generateTrack() {
    if (readyCount < 4) {
      navigate('setup')
      showToast('Complete local setup before generating your first track.')
      return
    }
    if (!canGenerate) {
      showToast('Start the local HeartMuLa web host or Tauri desktop host before generating.')
      return
    }

    try {
      const [repository, environment] = await Promise.all([
        probeRepository(setup.repositoryPath),
        probeEnvironment(setup),
      ])
      const runtimeReady = repository.repositoryReady
        && repository.modelReady
        && environment.ready
        && environment.heartlibAvailable
        && environment.huggingFaceAvailable
      setSetup((current) => ({
        ...current,
        repositoryPath: repository.canonicalPath || current.repositoryPath,
        repoReady: repository.repositoryReady,
        modelReady: repository.modelReady,
        environmentPath: environment.environmentPath || current.environmentPath,
        pythonPath: environment.pythonPath || current.pythonPath,
        envReady: environment.ready,
        installReady: environment.heartlibAvailable && environment.huggingFaceAvailable,
      }))
      if (!runtimeReady) {
        navigate('setup')
        showToast('Runtime verification changed. Review the highlighted setup checks before generating.')
        return
      }
    } catch (error) {
      navigate('setup')
      showToast(hostError(error, 'The local runtime could not be verified before generation.'))
      return
    }

    const firstTag = tags[0] ?? 'new'
    const title = `${firstTag.split(' ').map((word) => word[0]?.toUpperCase() + word.slice(1)).join(' ')} Signal`
    const jobId = `job-${Date.now()}`
    const trackId = `track-${Date.now()}`
    const job: Job = {
      id: jobId,
      title,
      type: 'Generate',
      stage: 'preflight',
      progress: 8,
      startedAt: 'Just now',
      detail: 'Checking model, checkpoint, and Gallery space',
    }
    setJobs((current) => [job, ...current])
    showToast('Generation started in the local HeartMuLa host.')

    try {
      updateJob(jobId, { stage: 'running', progress: 18, detail: 'HeartMuLa host is preparing the selected runtime' })
      const result = await runHostGeneration({
        lyrics,
        tags,
        durationSeconds: duration,
        topK,
        temperature,
        cfgScale,
        runtime: creativeProfile.runtime,
        galleryPath: preferences.galleryPath,
        setup,
      })
      const track: Track = {
        id: trackId,
        title: result.title || title,
        tags: tags.length ? tags : ['new idea'],
        duration: `${String(Math.floor(result.durationSeconds / 60)).padStart(2, '0')}:${String(result.durationSeconds % 60).padStart(2, '0')}`,
        createdAt: 'Just now',
        mood: 'Fresh render',
        color: customAccent,
        favorite: false,
        lyrics,
        model: 'HeartMuLa OSS 3B',
        status: 'ready',
        audioPath: result.outputPath,
        sourcePath: result.outputPath,
      }
      setTracks((current) => [track, ...current])
      updateJob(jobId, { stage: 'succeeded', progress: 100, detail: 'Generated by the local host and saved in Gallery', trackId })
      setActiveTrackId(trackId)
      showToast(`${track.title} is ready in Gallery.`)
    } catch (error) {
      const detail = hostError(error, 'The local host could not complete generation.')
      updateJob(jobId, { stage: 'failed', progress: 100, detail })
      showToast('Generation stopped. Open Jobs for the host error.')
    }
  }

  function applyPreset(preset: Exclude<GenerationPreset, 'custom'>) {
    const values = {
      balanced: { topK: 50, temperature: 1, cfgScale: 1.5 },
      'low-vram': { topK: 40, temperature: 0.9, cfgScale: 1.3 },
      'split-gpu': { topK: 60, temperature: 1.1, cfgScale: 1.7 },
    }[preset]
    setGenerationPreset(preset)
    setTopK(values.topK)
    setTemperature(values.temperature)
    setCfgScale(values.cfgScale)
    showToast(`${preset === 'balanced' ? 'Balanced' : preset === 'low-vram' ? 'Focused' : 'Exploratory'} profile applied.`)
  }

  function toggleFavorite(id: string) {
    setTracks((current) => current.map((track) => (track.id === id ? { ...track, favorite: !track.favorite } : track)))
  }

  function playTrack(id: string, queue = tracks.map((track) => track.id)) {
    setPlayQueue(queue.length ? queue : [id])
    setActiveTrackId(id)
    setIsPlaying(true)
  }

  function playAdjacent(offset: -1 | 1) {
    const queue = playQueue.length ? playQueue.filter((id) => tracks.some((track) => track.id === id)) : tracks.map((track) => track.id)
    if (!queue.length) return
    const currentIndex = Math.max(0, queue.indexOf(activeTrackId))
    const nextIndex = (currentIndex + offset + queue.length) % queue.length
    setActiveTrackId(queue[nextIndex])
    setIsPlaying(true)
  }

  function finishCurrentTrack() {
    const queue = playQueue.length ? playQueue : tracks.map((track) => track.id)
    if (queue.length <= 1) {
      setIsPlaying(false)
      return
    }
    playAdjacent(1)
  }

  function useTrackAsStartingPoint(id: string) {
    const track = tracks.find((candidate) => candidate.id === id)
    if (!track) return
    setLyrics(track.lyrics)
    setTags(track.tags)
    setActiveTrackId(id)
    navigate('studio')
    showToast('Lyrics and style tags restored as a new starting point.')
  }

  function createPlaylist() {
    const index = playlists.length + 1
    const localizedCopy: Record<Language, { name: string; description: string }> = {
      en: { name: `New collection ${index}`, description: 'A new space for your generated music.' },
      'zh-CN': { name: `新收藏集 ${index}`, description: '用于整理生成音乐的新空间。' },
      'zh-TW': { name: `新收藏集 ${index}`, description: '用來整理生成音樂的新空間。' },
      ja: { name: `新しいコレクション ${index}`, description: '生成した音楽を整理する新しい場所です。' },
    }
    const playlist: Playlist = {
      id: `playlist-${Date.now()}`,
      name: localizedCopy[preferences.language].name,
      description: localizedCopy[preferences.language].description,
      accent: customAccent,
      trackIds: [],
    }
    setPlaylists((current) => [playlist, ...current])
    setSelectedPlaylistId(playlist.id)
    navigate('playlists')
    showToast('Playlist created. Add songs from Gallery.')
  }

  function addTrackToPlaylist(trackId: string) {
    if (!selectedPlaylist) return
    setPlaylists((current) => current.map((playlist) => {
      if (playlist.id !== selectedPlaylist.id || playlist.trackIds.includes(trackId)) return playlist
      return { ...playlist, trackIds: [...playlist.trackIds, trackId] }
    }))
    showToast(`Added to ${selectedPlaylist.name}.`)
  }

  async function startSetupStep(step: HostSetupStep) {
    const labels: Record<HostSetupStep, string> = {
      repoReady: 'Repository validation',
      envReady: setup.environmentMode === 'existing' ? 'Environment validation' : 'Environment creation',
      installReady: 'Dependency installation',
      modelReady: 'Model download',
    }
    if (!canRunSetup) {
      showToast('Start the local HeartMuLa web host or Tauri desktop host to run setup.')
      return
    }
    const id = `setup-${Date.now()}`
    setJobs((current) => [{ id, title: labels[step], type: step === 'modelReady' ? 'Download' : 'Install', stage: 'running', progress: 22, startedAt: 'Just now', detail: 'Local HeartMuLa host is running the approved command' }, ...current])
    try {
      const result = await runHostSetupStep({ step, setup, galleryPath: preferences.galleryPath })
      setSetup({ ...defaultSetup, ...result.setup })
      if (result.galleryPath) setPreferences((current) => ({ ...current, galleryPath: result.galleryPath }))
      updateJob(id, { stage: 'succeeded', progress: 100, detail: result.detail })
      showToast(`${labels[step]} complete.`)
    } catch (error) {
      const detail = hostError(error, 'The local setup operation failed.')
      updateJob(id, { stage: 'failed', progress: 100, detail })
      showToast(`${labels[step]} stopped. Open Jobs for the host error.`)
    }
  }

  async function validateRepository(repositoryPath = setup.repositoryPath) {
    if (!canProbeRepository) {
      showToast('Repository detection requires the local HeartMuLa web or desktop host.')
      return
    }
    if (!repositoryPath.trim()) {
      showToast('Choose or type a heartlib project directory first.')
      return
    }
    setRuntimeProbeBusy(true)
    try {
      const result = await probeRepository(repositoryPath)
      setSetup((current) => ({
        ...current,
        source: 'attach',
        repositoryPath: result.canonicalPath || repositoryPath,
        repoReady: result.repositoryReady,
        modelReady: result.modelReady,
        installReady: result.repositoryReady ? current.installReady : false,
      }))
      showToast(result.repositoryReady ? 'Repository detected and validated.' : result.detail)
    } catch (error) {
      setSetup((current) => ({ ...current, repoReady: false, installReady: false, modelReady: false }))
      showToast(hostError(error, 'The repository could not be validated.'))
    } finally {
      setRuntimeProbeBusy(false)
    }
  }

  async function validateEnvironmentSelection() {
    if (!canManageEnvironments) {
      showToast('Environment detection requires the local HeartMuLa web or desktop host.')
      return
    }
    setRuntimeProbeBusy(true)
    try {
      const result = await probeEnvironment(setup)
      setSetup((current) => ({
        ...current,
        environmentPath: result.environmentPath || current.environmentPath,
        pythonPath: result.pythonPath || current.pythonPath,
        envReady: result.ready,
        installReady: current.repoReady && result.ready && result.heartlibAvailable && result.huggingFaceAvailable,
      }))
      showToast(result.ready ? `Environment detected · ${result.pythonVersion || 'Python ready'}` : result.detail)
    } catch (error) {
      setSetup((current) => ({ ...current, envReady: false, installReady: false, modelReady: false }))
      showToast(hostError(error, 'The environment could not be validated.'))
    } finally {
      setRuntimeProbeBusy(false)
    }
  }

  async function refreshEnvironments() {
    if (!canManageEnvironments) {
      showToast('Environment discovery requires the local HeartMuLa web or desktop host.')
      return
    }
    setRuntimeProbeBusy(true)
    try {
      const candidates = (await probeEnvironments()).map<EnvironmentCandidate>((candidate) => ({
        ...candidate,
        provider: candidate.provider === 'conda' ? 'conda' : candidate.provider === 'uv' ? 'uv' : candidate.provider === 'python' ? 'python' : 'venv',
      }))
      setEnvironmentCandidates(candidates)
      showToast(candidates.length ? `${candidates.length} local environments detected.` : 'No local environments detected. You can still type a name or path.')
    } catch (error) {
      setEnvironmentCandidates([])
      showToast(hostError(error, 'Environment discovery failed.'))
    } finally {
      setRuntimeProbeBusy(false)
    }
  }

  async function chooseRepository() {
    if (!canPickPaths) {
      showToast('Path selection requires the local HeartMuLa web or desktop host.')
      return
    }
    try {
      const path = await pickNativeDirectory('Choose a cloned HeartMuLa repository')
      if (!path) {
        showToast('Repository selection cancelled.')
        return
      }
      setSetup((current) => ({ ...current, source: 'attach', repositoryPath: path, repoReady: false, envReady: false, installReady: false, modelReady: false }))
      await validateRepository(path)
    } catch (error) {
      showToast(hostError(error, 'Repository selection failed.'))
    }
  }

  async function chooseEnvironmentPath() {
    if (!canPickPaths) {
      showToast('Path selection requires the local HeartMuLa web or desktop host.')
      return
    }
    try {
      const path = await pickNativeDirectory('Choose an existing Python environment')
      if (!path) {
        showToast('Environment selection cancelled.')
        return
      }
      setSetup((current) => ({ ...current, environmentMode: 'existing', environmentPath: path, pythonPath: '', envReady: false, installReady: false }))
    } catch (error) {
      showToast(hostError(error, 'Environment selection failed.'))
    }
  }

  async function choosePythonPath() {
    if (!canPickPaths) {
      showToast('Path selection requires the local HeartMuLa web or desktop host.')
      return
    }
    try {
      const path = await pickPythonExecutable('Choose the environment Python executable')
      if (!path) {
        showToast('Python selection cancelled.')
        return
      }
      setSetup((current) => ({ ...current, environmentMode: 'existing', environmentPath: '', pythonPath: path, envReady: false, installReady: false }))
    } catch (error) {
      showToast(hostError(error, 'Python selection failed.'))
    }
  }

  async function chooseGallery() {
    if (!canPickPaths) {
      showToast('Path selection requires the local HeartMuLa web or desktop host.')
      return
    }
    try {
      const path = await pickNativeDirectory('Choose a Gallery folder')
      if (!path) {
        showToast('Gallery selection cancelled.')
        return
      }
      setPreferences((current) => ({ ...current, galleryPath: path }))
      showToast('Gallery location updated. New renders will be saved there.')
    } catch (error) {
      showToast(hostError(error, 'Gallery selection failed.'))
    }
  }

  const currentTitle: Record<View, [string, string]> = {
    studio: ['Studio', 'Shape an idea into a full song.'],
    gallery: ['Gallery', 'Every render, kept close and easy to find.'],
    playlists: ['Playlists', 'Organize the moments worth returning to.'],
    jobs: ['Jobs', 'A durable view of everything in motion.'],
    setup: ['Setup', 'Make this local workspace ready for HeartMuLa.'],
    models: ['Models', 'Checkpoints, sources, and capability truth.'],
    settings: ['Settings', 'Tune the studio until it feels like yours.'],
  }

  return (
    <div className="app-shell" ref={appShellRef} onPointerMove={updatePointerGlow}>
      <aside className={`sidebar ${sidebarOpen ? '' : 'sidebar--collapsed'}`} inert={!sidebarOpen && window.innerWidth <= 680 ? true : undefined} aria-hidden={!sidebarOpen && window.innerWidth <= 680 ? true : undefined}>
        <div className="brand-row">
          <button className="brand" onClick={() => navigate('studio')} aria-label="Open Studio">
            <span className="brand-mark"><AudioLines size={20} /></span>
            <span className="brand-copy"><strong>HeartMuLa</strong><small>local studio</small></span>
          </button>
          <IconButton label="Collapse sidebar" onClick={() => { setSidebarOpen((value) => !value); if (window.innerWidth <= 680) window.requestAnimationFrame(() => mobileSidebarButtonRef.current?.focus()) }} className="collapse-button">
            <ChevronLeft size={17} />
          </IconButton>
        </div>

        <CreativeProfileControl profile={creativeProfile} onChange={setCreativeProfile} onSaved={() => showToast('Creative profile saved locally.')} />

        <nav className="nav-stack" aria-label="Primary navigation">
          <p className="nav-label">Create</p>
          {navItems.map((item) => <NavButton key={item.id} item={item} active={view === item.id} jobCount={jobs.length} onClick={() => navigate(item.id)} />)}
          <p className="nav-label nav-label--system">Local runtime</p>
          {systemItems.map((item) => <NavButton key={item.id} item={item} active={view === item.id} jobCount={jobs.length} onClick={() => navigate(item.id)} />)}
        </nav>

        <div className="sidebar-footer">
          <div className="runtime-status"><span className="status-dot status-dot--success" /> {readyCount}/4 workspace checks passed</div>
          <button className="help-link" onClick={() => showToast('The local runtime adapter will open support diagnostics here.')}>Need help? <ArrowUpRight size={14} /></button>
        </div>
      </aside>

      <button className={`sidebar-scrim ${sidebarOpen ? 'sidebar-scrim--visible' : ''}`} onClick={() => { setSidebarOpen(false); window.requestAnimationFrame(() => mobileSidebarButtonRef.current?.focus()) }} aria-label="Close sidebar" aria-hidden={!sidebarOpen} tabIndex={sidebarOpen ? 0 : -1} />

      <main className="workspace">
        <header className="topbar">
          <div className="mobile-title">
            <IconButton buttonRef={mobileSidebarButtonRef} label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'} onClick={() => setSidebarOpen((value) => !value)}><MoreHorizontal size={19} /></IconButton>
          </div>
          <div className="page-heading">
            <div className="eyebrow"><span className="eyebrow-dot" /> Local-first workspace</div>
            <h1>{currentTitle[view][0]}</h1>
            <p>{currentTitle[view][1]}</p>
          </div>
          <div className="topbar-actions">
            <button className="quick-search" onClick={() => { navigate('gallery'); window.setTimeout(() => document.querySelector<HTMLInputElement>('.search-input input')?.focus(), 0); }}><Search size={16} /><span>Search your music</span><kbd>Ctrl K</kbd></button>
            <button className={`host-connection host-connection--${hostConnection.available ? 'online' : 'offline'}`} onClick={() => { void refreshHostConnection().then((connection) => showToast(connection.kind === 'tauri' ? 'Tauri desktop host is connected.' : connection.kind === 'web' ? 'Local web host is connected and ready.' : 'Local web host is offline. Start it on this computer to enable local functions.')) }} disabled={hostProbeBusy} title={hostConnection.detail}><span className="status-dot" /><strong>{hostProbeBusy ? 'Checking local web host' : hostConnection.label}</strong><RefreshCw size={14} className={hostProbeBusy ? 'spin' : ''} /></button>
            <LanguageMenu value={preferences.language} onChange={(language) => setPreferences((current) => ({ ...current, language }))} />
            <IconButton label="Notifications" onClick={() => showToast('All local jobs are up to date.')}><Bell size={18} /></IconButton>
            <button className="avatar" aria-label="Profile" onClick={() => navigate('settings')}>Z</button>
          </div>
        </header>

        <div className="view-container">
          {view === 'studio' && <StudioView
            lyrics={lyrics} tags={tags} tagInput={tagInput} duration={duration} topK={topK} temperature={temperature} cfgScale={cfgScale} preset={generationPreset} profile={creativeProfile}
            advanced={advanced} onLyrics={setLyrics} onTagInput={setTagInput} onAddTag={addTag} onRemoveTag={(tag) => setTags(tags.filter((item) => item !== tag))}
            onSection={addSection} onDuration={(value) => { setDuration(value); setGenerationPreset('custom') }} onTopK={(value) => { setTopK(value); setGenerationPreset('custom') }} onTemperature={(value) => { setTemperature(value); setGenerationPreset('custom') }} onCfgScale={(value) => { setCfgScale(value); setGenerationPreset('custom') }} onPreset={applyPreset} onRuntimeChange={(runtime) => setCreativeProfile((current) => ({ ...current, runtime }))}
            onAdvanced={() => setAdvanced((value) => !value)} onGenerate={generateTrack} latestTrack={tracks[0]} isPlaying={isPlaying} runtimeReady={readyCount === 4} onOpenSetup={() => navigate('setup')}
            onTogglePlay={() => { const latest = tracks[0]; if (!latest) return; if (activeTrackId === latest.id) setIsPlaying((value) => !value); else playTrack(latest.id) }} onOpenGallery={() => navigate('gallery')}
          />}
          {view === 'gallery' && <GalleryView tracks={filteredTracks} activeTrackId={activeTrackId} filter={galleryFilter} selectedPlaylist={selectedPlaylist}
            onFilter={setGalleryFilter} onPlay={(id) => playTrack(id, filteredTracks.map((track) => track.id))} onFavorite={toggleFavorite}
            onAddToPlaylist={addTrackToPlaylist} onOpenTrack={useTrackAsStartingPoint} />}
          {view === 'playlists' && <PlaylistsView playlists={playlists} tracks={tracks} selectedPlaylist={selectedPlaylist}
            onSelect={setSelectedPlaylistId} onCreate={createPlaylist} onPlay={(id) => playTrack(id, selectedPlaylist?.trackIds ?? [])} />}
          {view === 'jobs' && <JobsView jobs={jobs} onOpenSource={(job) => { navigate(job.type === 'Generate' ? 'studio' : 'setup'); showToast(job.type === 'Generate' ? 'Review the composition before starting a new render.' : 'Review the runtime settings before running this step again.'); }} />}
          {view === 'setup' && <SetupView setup={setup} hostAvailable={canRunSetup} pickerAvailable={canPickPaths} environmentAvailable={canManageEnvironments} hostConnection={hostConnection} environmentCandidates={environmentCandidates} probeBusy={runtimeProbeBusy}
            onSetup={setSetup} onRunStep={startSetupStep} onChooseRepository={chooseRepository} onChooseEnvironmentPath={chooseEnvironmentPath} onChoosePythonPath={choosePythonPath}
            onRefreshEnvironments={refreshEnvironments} onValidateEnvironment={validateEnvironmentSelection} onShowToast={showToast} />}
          {view === 'models' && <ModelsView setup={setup} hostAvailable={canRunSetup} onModelReady={() => startSetupStep('modelReady')} onShowToast={showToast} />}
          {view === 'settings' && <SettingsView preferences={preferences} customThemeName={customThemeName} customAccent={customAccent}
            hostConnection={hostConnection} pickerAvailable={canPickPaths} repositoryAvailable={canProbeRepository} environmentAvailable={canManageEnvironments} setup={setup} environmentCandidates={environmentCandidates} probeBusy={runtimeProbeBusy}
            onSetup={setSetup} onPreferences={setPreferences} onCustomThemeName={setCustomThemeName} onCustomAccent={setCustomAccent}
            onChooseRepository={chooseRepository} onValidateRepository={() => validateRepository()} onChooseEnvironmentPath={chooseEnvironmentPath} onChoosePythonPath={choosePythonPath}
            onRefreshEnvironments={refreshEnvironments} onValidateEnvironment={validateEnvironmentSelection} onChooseGallery={chooseGallery} onShowToast={showToast} />}
        </div>
      </main>

      {activeTrack && <Player key={activeTrack.id} track={activeTrack} galleryPath={preferences.galleryPath} playing={isPlaying} onToggle={() => setIsPlaying((value) => !value)} onEnded={finishCurrentTrack} onPlaybackError={handlePlaybackError} onPrevious={() => playAdjacent(-1)} onNext={() => playAdjacent(1)} onFavorite={() => toggleFavorite(activeTrack.id)} />}
      {toast && <div className="toast" role="status"><CheckCircle2 size={17} />{toast}<button onClick={() => setToast(null)} aria-label="Dismiss"><X size={15} /></button></div>}
    </div>
  )
}

function NavButton({ item, active, jobCount, onClick }: { item: { id: View; label: string; icon: typeof Sparkles }; active: boolean; jobCount: number; onClick: () => void }) {
  const Icon = item.icon
  return <button className={`nav-button ${active ? 'nav-button--active' : ''}`} onClick={onClick}><Icon size={18} /><span>{item.label}</span>{item.id === 'jobs' && jobCount > 0 && <em>{jobCount}</em>}</button>
}

const runtimeOptions: Array<[RuntimeTarget, string]> = [['auto', 'Auto'], ['cuda-0', 'CUDA:0'], ['cpu', 'CPU']]

function runtimeLabel(runtime: RuntimeTarget) {
  return runtimeOptions.find(([value]) => value === runtime)?.[1] ?? 'Auto'
}

function CreativeProfileControl({ profile, onChange, onSaved }: { profile: CreativeProfile; onChange: (profile: CreativeProfile) => void; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  return <div className="profile-control"><button className="profile-card" onClick={() => setOpen((current) => !current)} aria-expanded={open}><span className="profile-pulse"><span /></span><div><strong>{profile.name || 'Creative profile'}</strong><small>OSS 3B · {runtimeLabel(profile.runtime)}</small></div><ChevronDown size={15} className={open ? 'rotate' : ''} /></button>{open && <div className="profile-menu"><div className="profile-menu__heading"><Sparkles size={15} /><div><strong>Profile settings</strong><small>These choices are used by Shape it.</small></div></div><label>Profile name<input value={profile.name} maxLength={40} onChange={(event) => onChange({ ...profile, name: event.target.value })} /></label><div className="profile-menu__runtime"><span>Runtime target</span><div>{runtimeOptions.map(([value, label]) => <button key={value} className={profile.runtime === value ? 'profile-menu__runtime-choice profile-menu__runtime-choice--active' : 'profile-menu__runtime-choice'} onClick={() => onChange({ ...profile, runtime: value })}>{label}</button>)}</div></div><button className="profile-menu__save" onClick={() => { setOpen(false); onSaved() }}><Check size={15} /> Save profile</button></div>}</div>
}

function IconButton({ label, onClick, children, className = '', buttonRef }: { label: string; onClick: () => void; children: React.ReactNode; className?: string; buttonRef?: React.RefObject<HTMLButtonElement | null> }) {
  return <button ref={buttonRef} className={`icon-button ${className}`} onClick={onClick} aria-label={label}>{children}</button>
}

function StatusPill({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'success' | 'warning' | 'accent' }) {
  return <span className={`status-pill status-pill--${tone}`}><span />{label}</span>
}

function Waveform({ color = 'var(--accent)', compact = false }: { color?: string; compact?: boolean }) {
  const bars = [20, 44, 68, 34, 86, 54, 29, 62, 92, 41, 70, 30, 50, 80, 39, 60, 24, 74, 46, 88, 33, 57, 76, 28, 65, 42, 82, 36, 59, 48, 69, 31, 90, 52]
  return <div className={`waveform ${compact ? 'waveform--compact' : ''}`} aria-hidden="true">{bars.map((height, index) => <span key={index} style={{ height: `${height}%`, backgroundColor: index < 13 ? color : undefined }} />)}</div>
}

function ProgressBar({ progress }: { progress: number }) {
  return <div className="progress-bar" aria-label={`${progress}% complete`}><span style={{ width: `${progress}%` }} /></div>
}

function StudioView(props: {
  lyrics: string; tags: string[]; tagInput: string; duration: number; topK: number; temperature: number; cfgScale: number; preset: GenerationPreset; profile: CreativeProfile; advanced: boolean
  onLyrics: (value: string) => void; onTagInput: (value: string) => void; onAddTag: (value: string) => void; onRemoveTag: (tag: string) => void; onSection: (section: string) => void
  onDuration: (value: number) => void; onTopK: (value: number) => void; onTemperature: (value: number) => void; onCfgScale: (value: number) => void; onPreset: (preset: Exclude<GenerationPreset, 'custom'>) => void; onRuntimeChange: (runtime: RuntimeTarget) => void; onAdvanced: () => void; onGenerate: () => void
  latestTrack?: Track; isPlaying: boolean; runtimeReady: boolean; onTogglePlay: () => void; onOpenGallery: () => void; onOpenSetup: () => void
}) {
  const [runtimeMenuOpen, setRuntimeMenuOpen] = useState(false)
  const presets: Array<{ id: Exclude<GenerationPreset, 'custom'>; label: string; detail: string; icon: typeof Gauge }> = [
    { id: 'balanced', label: 'Balanced', detail: 'Natural range', icon: Gauge },
    { id: 'low-vram', label: 'Focused', detail: 'Lower variance', icon: HardDrive },
    { id: 'split-gpu', label: 'Exploratory', detail: 'Wider variance', icon: Cpu },
  ]
  return <div className="studio-layout">
    <section className="studio-main">
      <div className="hero-card">
        <div>
          <div className="hero-kicker"><Sparkles size={15} /> New composition</div>
          <h2>Make something you’ll<br /><span>come back to.</span></h2>
          <p>HeartMuLa turns structured lyrics and a few honest descriptors into a local, playable song.</p>
        </div>
        <div className="hero-orbit" aria-hidden="true"><span /><span /><span /><i><Music2 size={24} /></i></div>
      </div>

      <div className="composer-section section-card">
        <div className="section-heading"><div><span className="eyebrow">01 / The words</span><h3>Lyrics</h3></div><span className="subtle-count">{props.lyrics.length.toLocaleString()} characters</span></div>
        <div className="section-tabs">
          {sectionNames.map((section) => <button key={section} onClick={() => props.onSection(section)}>+ {section}</button>)}
        </div>
        <textarea value={props.lyrics} onChange={(event) => props.onLyrics(event.target.value)} aria-label="Song lyrics" spellCheck={false} />
        <div className="textarea-footer"><span><CircleAlert size={14} /> Keep section labels like [Verse] for more deliberate structure.</span><button onClick={() => props.onLyrics('')}>Clear</button></div>
      </div>

      <div className="tag-section section-card">
        <div className="section-heading"><div><span className="eyebrow">02 / The feeling</span><h3>Style tags</h3></div><span className="subtle-count">Comma-serialized for HeartMuLa</span></div>
        <div className="tag-editor">
          {props.tags.map((tag) => <button className="tag-chip" key={tag} onClick={() => props.onRemoveTag(tag)}>{tag}<X size={13} /></button>)}
          <input value={props.tagInput} placeholder="add a mood, instrument, or genre" onChange={(event) => props.onTagInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); props.onAddTag(props.tagInput) } }} />
          <button className="tag-add" onClick={() => props.onAddTag(props.tagInput)} aria-label="Add tag"><Plus size={16} /></button>
        </div>
        <div className="suggestions"><span>Try:</span>{['cinematic', 'bossa nova', 'female vocal', 'rainy night'].map((tag) => <button key={tag} onClick={() => props.onAddTag(tag)}>{tag}</button>)}</div>
      </div>

      <div className="recent-output section-card">
        <div className="section-heading"><div><span className="eyebrow">Latest render</span><h3>{props.latestTrack?.title ?? 'Nothing rendered yet'}</h3></div><button className="text-button" onClick={props.onOpenGallery}>Open Gallery <ArrowRight size={14} /></button></div>
        {props.latestTrack ? <div className="recent-output__content"><button className="play-disc" onClick={props.onTogglePlay}>{props.isPlaying ? <Pause size={20} /> : <Play size={20} fill="currentColor" />}</button><div className="track-swatch" style={{ '--swatch': props.latestTrack.color } as React.CSSProperties}><span /><span /></div><div className="recent-track-copy"><p>{props.latestTrack.tags.join(' · ')}</p><Waveform color={props.latestTrack.color} compact /></div><span className="duration-label">{props.latestTrack.duration}</span></div> : <div className="recent-output__empty"><Music2 size={18} /><span>Complete setup, then your first render will appear here.</span></div>}
      </div>
    </section>

    <aside className="generation-panel">
      <section className="generation-card">
        <div className="generation-heading"><div><span className="eyebrow">03 / Shape it</span><h3>Generation set</h3></div><StatusPill label={props.runtimeReady ? 'Ready' : 'Setup required'} tone={props.runtimeReady ? 'success' : 'warning'} /></div>
        <div className="shape-runtime"><button className="model-select" onClick={() => setRuntimeMenuOpen((current) => !current)} aria-expanded={runtimeMenuOpen}><div className="model-glyph"><Zap size={17} /></div><div><strong>HeartMuLa OSS 3B</strong><small>HeartCodec · 48 kHz · {runtimeLabel(props.profile.runtime)}</small></div><ChevronDown size={16} className={runtimeMenuOpen ? 'rotate' : ''} /></button>{runtimeMenuOpen && <div className="shape-runtime__menu"><span>Runtime target</span>{runtimeOptions.map(([runtime, label]) => <button key={runtime} className={props.profile.runtime === runtime ? 'shape-runtime__option shape-runtime__option--active' : 'shape-runtime__option'} onClick={() => { props.onRuntimeChange(runtime); setRuntimeMenuOpen(false) }}><span>{label}</span>{props.profile.runtime === runtime && <Check size={14} />}</button>)}</div>}</div>
        <div className="preset-grid">
          {presets.map((preset) => { const Icon = preset.icon; const active = props.preset === preset.id; return <button key={preset.id} className={active ? 'preset preset--selected' : 'preset'} onClick={() => props.onPreset(preset.id)} aria-pressed={active}><Icon size={17} /><strong>{preset.label}</strong><span>{preset.detail}</span></button> })}
        </div>
        <RangeControl label="Length" value={`${Math.floor(props.duration / 60)}:${String(props.duration % 60).padStart(2, '0')}`} min={60} max={240} valueNumber={props.duration} step={10} onChange={props.onDuration} />
        <button className="advanced-toggle" onClick={props.onAdvanced}><SlidersHorizontal size={16} /> Advanced sampling <ChevronDown size={16} className={props.advanced ? 'rotate' : ''} /></button>
        {props.advanced && <div className="advanced-panel">
          <RangeControl label="Top-k" value={String(props.topK)} min={10} max={100} valueNumber={props.topK} step={1} onChange={props.onTopK} />
          <RangeControl label="Temperature" value={props.temperature.toFixed(2)} min={0.2} max={1.6} valueNumber={props.temperature} step={0.05} onChange={props.onTemperature} />
          <RangeControl label="CFG scale" value={props.cfgScale.toFixed(1)} min={1} max={4} valueNumber={props.cfgScale} step={0.1} onChange={props.onCfgScale} />
          <p><LockKeyhole size={14} /> Snapshotting every setting with this job.</p>
        </div>}
        <button className="generate-button" onClick={props.runtimeReady ? props.onGenerate : props.onOpenSetup}><WandSparkles size={18} />{props.runtimeReady ? 'Generate locally' : 'Complete setup'} <ArrowRight size={18} /></button>
        <p className="generation-note"><ShieldCheck size={14} /> {props.runtimeReady ? 'Your lyrics and audio stay on this computer.' : 'Complete all four local setup checks to enable generation.'}</p>
      </section>
      <section className="runtime-mini-card"><div className="runtime-mini-icon"><CircleDashed size={18} /></div><div><strong>{props.runtimeReady ? 'Ready when you are' : 'Finish local setup'}</strong><p>{props.runtimeReady ? 'All required checkpoints are verified.' : 'Choose your source, environment, and model files.'}</p></div>{props.runtimeReady ? <CheckCircle2 size={19} /> : <ArrowRight size={19} />}</section>
    </aside>
  </div>
}

function RangeControl({ label, value, min, max, valueNumber, step, onChange }: { label: string; value: string; min: number; max: number; valueNumber: number; step: number; onChange: (value: number) => void }) {
  return <label className="range-control"><span><strong>{label}</strong><em>{value}</em></span><input type="range" min={min} max={max} value={valueNumber} step={step} onChange={(event) => onChange(Number(event.target.value))} /></label>
}

function GalleryView({ tracks, activeTrackId, filter, selectedPlaylist, onFilter, onPlay, onFavorite, onAddToPlaylist, onOpenTrack }: {
  tracks: Track[]; activeTrackId: string; filter: string; selectedPlaylist?: Playlist; onFilter: (value: string) => void; onPlay: (id: string) => void; onFavorite: (id: string) => void; onAddToPlaylist: (id: string) => void; onOpenTrack: (id: string) => void
}) {
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const visibleTracks = favoritesOnly ? tracks.filter((track) => track.favorite) : tracks
  return <div className="gallery-page">
    <section className="gallery-hero"><div><span className="hero-kicker"><Library size={15} /> Gallery / {visibleTracks.length} tracks</span><h2>Made here.<br /><span>Kept here.</span></h2><p>Every song carries its lyrics, tags, model, and settings with it.</p></div><div className="gallery-hero__art"><div className="album-art"><AudioLines size={40} /></div><div className="orbit-line" /></div></section>
    <div className="gallery-toolbar"><div className="search-input"><Search size={17} /><input value={filter} onChange={(event) => onFilter(event.target.value)} placeholder="Search titles, styles, and moods" /></div><div className="toolbar-actions"><span className="toolbar-mode"><LayoutGrid size={17} /> Grid</span><button className={favoritesOnly ? 'toolbar-filter--active' : ''} aria-pressed={favoritesOnly} onClick={() => setFavoritesOnly((current) => !current)}><Heart size={16} fill={favoritesOnly ? 'currentColor' : 'none'} /> Favorites</button></div></div>
    <div className="gallery-grid">
      {visibleTracks.map((track) => <article className={`track-card ${activeTrackId === track.id ? 'track-card--active' : ''}`} key={track.id}>
        <div className="track-card__visual" style={{ '--track-color': track.color } as React.CSSProperties}><span className="track-card__ring track-card__ring--one" /><span className="track-card__ring track-card__ring--two" /><button className="track-play" onClick={() => onPlay(track.id)}><Play size={18} fill="currentColor" /></button><span className="track-duration">{track.duration}</span></div>
        <div className="track-card__copy"><div><h3>{track.title}</h3><p>{track.mood} · {track.createdAt}</p></div><button className={`favorite-button ${track.favorite ? 'favorite-button--active' : ''}`} onClick={() => onFavorite(track.id)} aria-label="Favorite track"><Heart size={17} fill={track.favorite ? 'currentColor' : 'none'} /></button></div>
        <Waveform color={track.color} compact />
        <div className="track-tags">{track.tags.slice(0, 2).map((tag) => <span key={tag}>{tag}</span>)}{track.tags.length > 2 && <span>+{track.tags.length - 2}</span>}</div>
        <div className="track-card__actions"><button onClick={() => onOpenTrack(track.id)}>Use as starting point</button><button onClick={() => onAddToPlaylist(track.id)} disabled={!selectedPlaylist}><Plus size={14} /> {selectedPlaylist?.name ?? 'Create playlist first'}</button></div>
      </article>)}
      {!visibleTracks.length && <div className="empty-state"><Search size={24} /><strong>{favoritesOnly ? 'No favorite tracks yet.' : filter ? 'No tracks match that search.' : 'Your Gallery is ready for its first render.'}</strong><span>{favoritesOnly ? 'Favorite a track to keep it one tap away.' : filter ? 'Try a title, tag, or mood.' : 'Complete setup, then generate a song to begin your collection.'}</span></div>}
    </div>
  </div>
}

function PlaylistsView({ playlists, tracks, selectedPlaylist, onSelect, onCreate, onPlay }: { playlists: Playlist[]; tracks: Track[]; selectedPlaylist?: Playlist; onSelect: (id: string) => void; onCreate: () => void; onPlay: (id: string) => void }) {
  const playlistTracks = selectedPlaylist ? tracks.filter((track) => selectedPlaylist.trackIds.includes(track.id)) : []
  return <div className="playlists-layout">
    <section className="playlist-list section-card"><div className="section-heading"><div><span className="eyebrow">Collections</span><h3>Playlists</h3></div><button className="plus-button" onClick={onCreate}><Plus size={17} /> New</button></div><div className="playlist-list__items">{playlists.map((playlist) => <button key={playlist.id} className={`playlist-row ${selectedPlaylist?.id === playlist.id ? 'playlist-row--active' : ''}`} onClick={() => onSelect(playlist.id)}><span style={{ background: playlist.accent }}><ListMusic size={17} /></span><div><strong>{playlist.name}</strong><small>{playlist.trackIds.length} tracks</small></div><ChevronRight size={16} /></button>)}{!playlists.length && <div className="playlist-list__empty"><ListMusic size={20} /><span>Create a playlist to organize your first practice renders.</span></div>}</div></section>
    {playlists.length > 0 && <div className="playlist-mobile-picker"><label><span>Playlist</span><select value={selectedPlaylist?.id ?? ''} onChange={(event) => onSelect(event.target.value)}>{playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}</select></label><button onClick={onCreate}><Plus size={15} /> New</button></div>}
    <section className="playlist-detail">{selectedPlaylist ? <><div className="playlist-cover" style={{ '--playlist-accent': selectedPlaylist.accent } as React.CSSProperties}><span /><span /><ListMusic size={48} /></div><div className="playlist-detail__intro"><span className="eyebrow">Playlist</span><h2>{selectedPlaylist.name}</h2><p>{selectedPlaylist.description}</p><div><StatusPill label={`${playlistTracks.length} tracks`} tone="accent" /><button className="play-all" onClick={() => playlistTracks[0] && onPlay(playlistTracks[0].id)}><Play size={15} fill="currentColor" /> Play all</button></div></div><div className="playlist-track-list">{playlistTracks.map((track, index) => <button key={track.id} onClick={() => onPlay(track.id)}><span>{String(index + 1).padStart(2, '0')}</span><div className="mini-art" style={{ background: track.color }}><Music2 size={14} /></div><div><strong>{track.title}</strong><small>{track.tags.join(' · ')}</small></div><Waveform color={track.color} compact /><time>{track.duration}</time><MoreHorizontal size={18} /></button>)}{!playlistTracks.length && <div className="empty-playlist"><ListMusic size={24} /><strong>Ready for a first song.</strong><span>Choose a track in Gallery and add it here.</span></div>}</div></> : <div className="empty-playlist empty-playlist--large"><ListMusic size={28} /><strong>Your playlist library is empty.</strong><span>Create a playlist, then add generated tracks from Gallery.</span><button className="play-all" onClick={onCreate}><Plus size={15} /> Create playlist</button></div>}</section>
  </div>
}

function JobsView({ jobs, onOpenSource }: { jobs: Job[]; onOpenSource: (job: Job) => void }) {
  const activeJobs = jobs.filter((job) => !['succeeded', 'failed'].includes(job.stage))
  return <div className="jobs-page"><section className="jobs-summary"><div><span className="hero-kicker"><ListTodo size={15} /> Local activity</span><h2>Nothing gets lost<br /><span>mid-idea.</span></h2><p>Setup and generation results remain visible here on this computer.</p></div><div className="queue-stat"><CircleDashed size={25} /><strong>{activeJobs.length}</strong><span>in motion</span></div></section><section className="job-list">{jobs.map((job) => <JobCard key={job.id} job={job} onOpenSource={() => onOpenSource(job)} />)}{!jobs.length && <div className="empty-state"><ListTodo size={24} /><strong>No activity yet.</strong><span>Local setup and generation results will appear here.</span></div>}</section></div>
}

function JobCard({ job, onOpenSource }: { job: Job; onOpenSource: () => void }) {
  const stageMeta: Record<JobStage, [string, 'success' | 'warning' | 'accent' | 'neutral']> = { queued: ['Queued', 'neutral'], preflight: ['Preflight', 'warning'], loading: ['Loading', 'warning'], running: ['Generating', 'accent'], decoding: ['Decoding', 'accent'], finalizing: ['Finalizing', 'accent'], succeeded: ['Complete', 'success'], failed: ['Stopped', 'warning'] }
  const [label, tone] = stageMeta[job.stage]
  const isActive = ['queued', 'preflight', 'loading', 'running', 'decoding', 'finalizing'].includes(job.stage)
  return <article className="job-card"><div className={`job-icon job-icon--${tone}`}>{job.type === 'Generate' ? <WandSparkles size={19} /> : job.type === 'Transcribe' ? <Mic2 size={19} /> : job.type === 'Download' ? <Download size={19} /> : <Terminal size={19} />}</div><div className="job-copy"><div><span className="eyebrow">{job.type} · {job.startedAt}</span><h3>{job.title}</h3></div><p>{job.detail}</p>{isActive && <ProgressBar progress={job.progress} />}</div><div className="job-actions"><StatusPill label={label} tone={tone} /><span>{job.progress}%</span>{!isActive && <button onClick={onOpenSource}>Review <ArrowRight size={15} /></button>}</div></article>
}

function EnvironmentConfigurator({ setup, candidates, probeBusy, hostAvailable, pickerAvailable, compact = false, onSetup, onChooseEnvironmentPath, onChoosePythonPath, onRefresh, onValidate }: {
  setup: SetupState
  candidates: EnvironmentCandidate[]
  probeBusy: boolean
  hostAvailable: boolean
  pickerAvailable: boolean
  compact?: boolean
  onSetup: (state: SetupState) => void
  onChooseEnvironmentPath: () => void
  onChoosePythonPath: () => void
  onRefresh: () => void
  onValidate: () => void
}) {
  const update = (patch: Partial<SetupState>) => onSetup({ ...setup, ...patch, envReady: false, installReady: false })
  const managedFolder = setup.environment === 'conda' ? '.env' : '.venv'
  const canValidateEnvironment = Boolean(setup.pythonPath.trim() || setup.environmentPath.trim() || (setup.environment === 'conda' && setup.environmentName.trim()))
  return <div className={`environment-config ${compact ? 'environment-config--compact' : ''}`}>
    <div className="runtime-field-group">
      <span className="runtime-field-label">Environment mode</span>
      <div className="segmented environment-mode">
        <button className={setup.environmentMode === 'create' ? 'segmented--active' : ''} onClick={() => update({ environmentMode: 'create', environmentPath: '', pythonPath: '' })}>Create new environment</button>
        <button className={setup.environmentMode === 'existing' ? 'segmented--active' : ''} onClick={() => update({ environmentMode: 'existing', environment: setup.environment === 'uv' ? 'conda' : setup.environment, environmentPath: '', pythonPath: '' })}>Use existing environment</button>
      </div>
    </div>
    <div className="runtime-field-group">
      <span className="runtime-field-label">Environment provider</span>
      <div className="choice-pills environment-providers">
        {([['uv', 'uv'], ['conda', 'Conda'], ['venv', '.venv']] as const).map(([provider, label]) => <button key={provider} className={setup.environment === provider ? 'choice-pill--active' : ''} onClick={() => update({ environment: provider, environmentPath: '', pythonPath: '' })}>{label}</button>)}
      </div>
    </div>
    {setup.environmentMode === 'create' ? <p className="managed-environment-note"><Terminal size={14} /> A managed Python 3.10 environment will be created in <code>{setup.repositoryPath ? `${setup.repositoryPath}\\${managedFolder}` : managedFolder}</code></p> : <>
      <div className="environment-config__grid">
        {setup.environment === 'conda' && <label className="runtime-field"><span>Environment name</span><input value={setup.environmentName} onChange={(event) => update({ environmentName: event.target.value, environmentPath: '', pythonPath: '' })} placeholder="e.g. heartmula" /></label>}
        <label className="runtime-field runtime-field--path"><span>Environment path</span><div><input value={setup.environmentPath} onChange={(event) => update({ environmentPath: event.target.value, pythonPath: '' })} placeholder="Absolute environment directory" /><button onClick={onChooseEnvironmentPath} disabled={!pickerAvailable || probeBusy}>Browse</button></div></label>
        <label className="runtime-field runtime-field--path environment-python"><span>Python executable</span><div><input value={setup.pythonPath} onChange={(event) => update({ pythonPath: event.target.value, environmentPath: '' })} placeholder="python.exe or bin/python" /><button onClick={onChoosePythonPath} disabled={!pickerAvailable || probeBusy}>Browse</button></div></label>
      </div>
      <p className="runtime-helper">For Conda, enter an existing environment name, select a discovered environment, or provide its path. A Python executable takes priority.</p>
      {candidates.length > 0 && <div className="environment-candidates"><span>Detected environments</span><div>{candidates.map((candidate) => <button key={candidate.id} className={setup.pythonPath === candidate.pythonPath ? 'environment-candidate environment-candidate--active' : 'environment-candidate'} onClick={() => update({ environmentMode: 'existing', environment: candidate.provider === 'python' ? 'venv' : candidate.provider, environmentName: candidate.name, environmentPath: candidate.path, pythonPath: candidate.pythonPath })}><strong>{candidate.name}</strong><span>{candidate.provider === 'python' ? 'System Python' : candidate.provider} · {candidate.pythonVersion || 'Python'}</span><code>{candidate.path}</code></button>)}</div></div>}
    </>}
    <div className="environment-actions">
      <button onClick={onRefresh} disabled={!hostAvailable || probeBusy}><RefreshCw size={14} className={probeBusy ? 'spin' : ''} /> Discover environments</button>
      {setup.environmentMode === 'existing' && <button className="environment-validate" onClick={onValidate} disabled={!hostAvailable || probeBusy || !canValidateEnvironment}><ShieldCheck size={14} /> Validate environment</button>}
      <StatusPill label={setup.envReady ? 'Environment detected' : hostAvailable ? 'Not verified' : 'Local host unavailable'} tone={setup.envReady ? 'success' : 'warning'} />
    </div>
  </div>
}

function SetupView({ setup, hostAvailable, pickerAvailable, environmentAvailable, hostConnection, environmentCandidates, probeBusy, onSetup, onRunStep, onChooseRepository, onChooseEnvironmentPath, onChoosePythonPath, onRefreshEnvironments, onValidateEnvironment, onShowToast }: {
  setup: SetupState
  hostAvailable: boolean
  pickerAvailable: boolean
  environmentAvailable: boolean
  hostConnection: HostConnection
  environmentCandidates: EnvironmentCandidate[]
  probeBusy: boolean
  onSetup: (state: SetupState) => void
  onRunStep: (step: HostSetupStep) => void
  onChooseRepository: () => void
  onChooseEnvironmentPath: () => void
  onChoosePythonPath: () => void
  onRefreshEnvironments: () => void
  onValidateEnvironment: () => void
  onShowToast: (message: string) => void
}) {
  const steps: Array<{ id: keyof Pick<SetupState, 'repoReady' | 'envReady' | 'installReady' | 'modelReady'>; number: string; title: string; description: string; icon: typeof FolderGit2 }> = [
    { id: 'repoReady', number: '01', title: 'Project source', description: 'Clone the official repository or attach a local checkout.', icon: FolderGit2 },
    { id: 'envReady', number: '02', title: 'Isolated environment', description: 'Use uv, Conda, or a standard Python virtual environment.', icon: Terminal },
    { id: 'installReady', number: '03', title: 'One-click install', description: 'Install heartlib and the Hugging Face downloader, then verify imports.', icon: ShieldCheck },
    { id: 'modelReady', number: '04', title: 'Model checkpoints', description: 'Validate generator and codec checkpoint layouts.', icon: Database },
  ]
  const environmentPlan = setup.environmentMode === 'existing'
    ? setup.pythonPath ? `use Python: ${setup.pythonPath}` : setup.environmentPath ? `use environment: ${setup.environmentPath}` : setup.environment === 'conda' ? `conda run --name ${setup.environmentName || '<environment-name>'}` : 'select an existing environment path or Python executable'
    : setup.environment === 'uv' ? 'uv venv --python 3.10 .venv' : setup.environment === 'conda' ? 'conda create --prefix .env python=3.10 pip' : 'python -m venv .venv'
  const hostExecutionCopy = hostConnection.kind === 'tauri'
    ? 'The Tauri host executes only this approved setup plan through argument-safe native commands.'
    : hostConnection.kind === 'web'
      ? 'The local web host executes this approved plan on this computer through argument-safe commands.'
      : 'Start the local HeartMuLa web host or Tauri desktop app to validate paths and execute setup.'
  return <div className="setup-page">
    <section className="setup-hero"><div><span className="hero-kicker"><ShieldCheck size={15} /> Guided local setup</span><h2>A quiet path from<br /><span>empty folder to ready.</span></h2><p>Every step is visible, resumable, and designed to keep your checkout and environment under your control.</p></div><div className="setup-score"><span>{[setup.repoReady, setup.envReady, setup.installReady, setup.modelReady].filter(Boolean).length}/4</span><small>workspace checks</small></div></section>
    <section className="setup-steps">{steps.map((step) => {
      const Icon = step.icon
      const complete = setup[step.id]
      return <article className={`setup-step ${complete ? 'setup-step--complete' : ''} ${step.id === 'envReady' ? 'setup-step--environment' : ''}`} key={step.id}>
        <div className="setup-step__number">{complete ? <Check size={18} /> : step.number}</div><div className="setup-step__icon"><Icon size={20} /></div>
        <div className="setup-step__copy"><h3>{step.title}</h3><p>{step.description}</p>
          {step.id === 'repoReady' && <><div className="choice-pills"><button className={setup.source === 'clone' ? 'choice-pill--active' : ''} onClick={() => onSetup({ ...setup, source: 'clone', repositoryPath: '', repoReady: false, envReady: false, installReady: false, modelReady: false })}>Clone official</button><button className={setup.source === 'attach' ? 'choice-pill--active' : ''} onClick={() => onSetup({ ...setup, source: 'attach', repoReady: false, envReady: false, installReady: false, modelReady: false })}>Attach local</button></div>{setup.source === 'attach' && <div className="setup-path"><input value={setup.repositoryPath} onChange={(event) => onSetup({ ...setup, source: 'attach', repositoryPath: event.target.value, repoReady: false, envReady: setup.environmentMode === 'existing' ? setup.envReady : false, installReady: false, modelReady: false })} placeholder="Choose or type the cloned repository path" /><button onClick={onChooseRepository} disabled={!pickerAvailable}>Select folder</button></div>}</>}
          {step.id === 'envReady' && <EnvironmentConfigurator compact setup={setup} candidates={environmentCandidates} probeBusy={probeBusy} hostAvailable={environmentAvailable} pickerAvailable={pickerAvailable} onSetup={onSetup} onChooseEnvironmentPath={onChooseEnvironmentPath} onChoosePythonPath={onChoosePythonPath} onRefresh={onRefreshEnvironments} onValidate={onValidateEnvironment} />}
        </div>
        <button className={complete ? 'step-button step-button--done' : 'step-button'} disabled={!hostAvailable && !complete} title={!hostAvailable && !complete ? 'Local host unavailable' : undefined} onClick={() => complete ? onShowToast(`${step.title} is already healthy.`) : onRunStep(step.id)}>{complete ? <><CheckCircle2 size={16} /> Verified</> : hostAvailable ? <>Run step <ArrowRight size={16} /></> : <>Local host unavailable <Monitor size={16} /></>}</button>
      </article>
    })}</section>
    <section className="setup-terminal"><div><Terminal size={17} /><strong>Plan preview</strong><StatusPill label={hostConnection.label} tone={hostConnection.available ? 'success' : 'warning'} /></div><pre>{setup.source === 'clone' ? 'git clone https://github.com/HeartMuLa/heartlib.git' : `validate: ${setup.repositoryPath || '<heartlib-project-directory>'}`}{`\n`}{environmentPlan}{`\n`}selected-python -m pip install --editable ./heartlib</pre><p>{hostExecutionCopy}</p></section>
  </div>
}

function ModelsView({ setup, hostAvailable, onModelReady, onShowToast }: { setup: SetupState; hostAvailable: boolean; onModelReady: () => void; onShowToast: (message: string) => void }) {
  const models = [
    { name: 'HeartMuLa OSS 3B', kind: 'Generator', source: 'Hugging Face / ModelScope', size: '6.2 GB', status: setup.modelReady ? 'Verified' : 'Missing', icon: WandSparkles, color: '#cba6f7' },
    { name: 'HeartCodec OSS', kind: 'Decoder · 48 kHz', source: 'Hugging Face / ModelScope', size: '1.9 GB', status: setup.modelReady ? 'Verified' : 'Missing', icon: AudioLines, color: '#89b4fa' },
    { name: 'HeartTranscriptor OSS', kind: 'Lyrics transcription', source: 'Not wired in the local host', size: '—', status: 'Unavailable', icon: Mic2, color: '#94e2d5' },
  ]
  return <div className="models-page"><section className="models-hero"><div><span className="hero-kicker"><Database size={15} /> Model manager</span><h2>Every capability,<br /><span>shown honestly.</span></h2><p>Local model files are verified before a control becomes available in the Studio.</p></div><div className="storage-meter"><HardDrive size={22} /><div><strong>8.1 GB</strong><span>required for active set</span></div></div></section><section className="model-grid">{models.map((model) => { const Icon = model.icon; const verified = model.status === 'Verified'; const unavailable = model.status === 'Unavailable'; return <article className="model-card" key={model.name}><div className="model-card__top"><span className="model-icon" style={{ color: model.color, background: `${model.color}22` }}><Icon size={21} /></span><StatusPill label={model.status} tone={verified ? 'success' : unavailable ? 'neutral' : 'warning'} /></div><h3>{model.name}</h3><p>{model.kind}</p><div className="model-meta"><span>{model.size}</span><span>{model.source}</span></div><button disabled={unavailable || (!verified && !hostAvailable)} title={!hostAvailable && !verified ? 'Local host unavailable' : undefined} onClick={() => verified ? onShowToast(`${model.name} passed the last structural validation.`) : onModelReady()}>{verified ? <><CheckCircle2 size={16} /> Inspect</> : unavailable ? <><CircleAlert size={16} /> Host support pending</> : <><Download size={16} /> {hostAvailable ? 'Download & verify' : 'Local host unavailable'}</>}</button></article> })}</section><section className="capability-table section-card"><div className="section-heading"><div><span className="eyebrow">Runtime truth</span><h3>Capability status</h3></div><StatusPill label="Audited baseline" tone="accent" /></div><div className="capability-rows"><Capability label="Lyrics + tag generation" available /><Capability label="HeartTranscriptor lyrics transcription" available={false} detail="Not wired in the local host" /><Capability label="Reference audio conditioning" available={false} detail="Awaiting upstream implementation" /><Capability label="HeartCLAP audio-text retrieval" available={false} detail="No public pipeline in selected repo" /><Capability label="7B model checkpoint" available={false} detail="Not released upstream" /></div></section></div>
}

function Capability({ label, available, detail }: { label: string; available: boolean; detail?: string }) { return <div><span className={available ? 'capability-check' : 'capability-x'}>{available ? <Check size={14} /> : <X size={14} />}</span><strong>{label}</strong><small>{available ? 'Available in this profile' : detail}</small></div> }

function SettingsView({ preferences, customThemeName, customAccent, hostConnection, pickerAvailable, repositoryAvailable, environmentAvailable, setup, environmentCandidates, probeBusy, onSetup, onPreferences, onCustomThemeName, onCustomAccent, onChooseRepository, onValidateRepository, onChooseEnvironmentPath, onChoosePythonPath, onRefreshEnvironments, onValidateEnvironment, onChooseGallery, onShowToast }: {
  preferences: AppPreferences
  customThemeName: string
  customAccent: string
  hostConnection: HostConnection
  pickerAvailable: boolean
  repositoryAvailable: boolean
  environmentAvailable: boolean
  setup: SetupState
  environmentCandidates: EnvironmentCandidate[]
  probeBusy: boolean
  onSetup: (value: SetupState) => void
  onPreferences: (value: AppPreferences) => void
  onCustomThemeName: (value: string) => void
  onCustomAccent: (value: string) => void
  onChooseRepository: () => void
  onValidateRepository: () => void
  onChooseEnvironmentPath: () => void
  onChoosePythonPath: () => void
  onRefreshEnvironments: () => void
  onValidateEnvironment: () => void
  onChooseGallery: () => void
  onShowToast: (message: string) => void
}) {
  const update = (patch: Partial<AppPreferences>) => onPreferences({ ...preferences, ...patch })
  const lightThemes = (Object.keys(themeModes) as ThemeId[]).filter((id) => themeModes[id] === 'light')
  const darkThemes = (Object.keys(themeModes) as ThemeId[]).filter((id) => themeModes[id] === 'dark')
  const updateRepositoryPath = (repositoryPath: string) => onSetup({ ...setup, source: 'attach', repositoryPath, repoReady: false, envReady: setup.environmentMode === 'existing' ? setup.envReady : false, installReady: false, modelReady: false })
  const hostDetailCopy = hostConnection.kind === 'tauri'
    ? 'Connected through the Tauri desktop runtime on this computer.'
    : hostConnection.kind === 'web'
      ? 'Browser mode is connected to the local web runtime; setup, models, generation, pickers, and audio stay on this computer.'
      : 'Start the local HeartMuLa web host on this computer. A remotely hosted static page cannot access local repositories or models by itself.'
  return <div className="settings-page">
    <section className="settings-hero"><div><span className="hero-kicker"><Settings2 size={15} /> Personal workspace</span><h2>Make the room<br /><span>feel like yours.</span></h2><p>Appearance, type, motion, and storage stay local to this computer.</p></div><div className="settings-preview"><Palette size={25} /><span className="preview-spark preview-spark--one" /><span className="preview-spark preview-spark--two" /></div></section>
    <div className="settings-grid">
      <section className="settings-card settings-card--wide runtime-settings-card">
        <div className="settings-card__heading"><FolderGit2 size={18} /><div><h3>HeartMuLa backend</h3><p>Connect this studio to an existing heartlib checkout and Python environment.</p></div><StatusPill label={hostConnection.label} tone={hostConnection.available ? 'success' : 'warning'} /></div>
        <p className="runtime-host-detail"><Monitor size={14} /> {hostDetailCopy}</p>
        <div className="runtime-settings-layout">
          <div className="repository-settings">
            <div className="runtime-subheading"><FolderOpen size={16} /><div><strong>Repository location</strong><span>Existing heartlib project directory</span></div><StatusPill label={setup.repoReady ? 'Repository detected' : 'Not verified'} tone={setup.repoReady ? 'success' : 'warning'} /></div>
            <label className="runtime-field"><span>heartlib project directory</span><input value={setup.repositoryPath} onChange={(event) => updateRepositoryPath(event.target.value)} placeholder="Choose or type the cloned repository path" /></label>
            <div className="repository-actions"><button onClick={onChooseRepository} disabled={!pickerAvailable || probeBusy}><FolderOpen size={14} /> {pickerAvailable ? 'Choose repository' : 'Local host unavailable'}</button><button className="repository-validate" onClick={onValidateRepository} disabled={!repositoryAvailable || probeBusy || !setup.repositoryPath.trim()}><ShieldCheck size={14} /> Validate repository</button></div>
            <p className="runtime-helper">The detector checks the heartlib package, generator entry point, and local checkpoint layout before enabling Studio.</p>
          </div>
          <EnvironmentConfigurator setup={setup} candidates={environmentCandidates} probeBusy={probeBusy} hostAvailable={environmentAvailable} pickerAvailable={pickerAvailable} onSetup={onSetup} onChooseEnvironmentPath={onChooseEnvironmentPath} onChoosePythonPath={onChoosePythonPath} onRefresh={onRefreshEnvironments} onValidate={onValidateEnvironment} />
        </div>
      </section>
      <section className="settings-card"><div className="settings-card__heading"><Palette size={18} /><div><h3>Appearance</h3><p>Choose the right light, dark, or automatic mood.</p></div></div><div className="segmented">{([['light', Sun, 'Light'], ['dark', Moon, 'Dark'], ['system', Monitor, 'System']] as const).map(([value, Icon, label]) => <button key={value} className={preferences.appearance === value ? 'segmented--active' : ''} onClick={() => update({ appearance: value })}><Icon size={16} />{label}</button>)}</div><LanguageSetting value={preferences.language} onChange={(language) => update({ language })} /><SettingSelect label="Light palette" value={preferences.lightTheme} onChange={(value) => update({ lightTheme: value as ThemeId })} options={lightThemes.map((id) => [id, themeNames[id]])} /><SettingSelect label="Dark palette" value={preferences.darkTheme} onChange={(value) => update({ darkTheme: value as ThemeId })} options={darkThemes.map((id) => [id, id === 'custom' ? customThemeName.trim() || themeNames[id] : themeNames[id]])} /></section>
      <section className="settings-card"><div className="settings-card__heading"><Type size={18} /><div><h3>Type & comfort</h3><p>A familiar monospace voice, scaled your way.</p></div></div><label className="runtime-field"><span>Font family</span><input list="font-family-options" value={preferences.fontFamily} onChange={(event) => update({ fontFamily: event.target.value })} placeholder="Type any installed font family" /><datalist id="font-family-options">{['FiraCode Nerd Font', 'Fira Code', 'JetBrains Mono', 'ui-monospace', 'system-ui'].map((value) => <option key={value} value={value} />)}</datalist></label><RangeControl label="Interface size" value={`${preferences.fontSize}px`} min={12} max={22} valueNumber={preferences.fontSize} step={1} onChange={(fontSize) => update({ fontSize })} /><label className="switch-row"><span><strong>Reduce motion</strong><small>Minimize nonessential animation.</small></span><button className={preferences.reducedMotion ? 'switch switch--on' : 'switch'} onClick={() => update({ reducedMotion: !preferences.reducedMotion })} aria-label="Toggle reduced motion"><i /></button></label></section>
      <section className="settings-card settings-card--wide"><div className="settings-card__heading"><Palette size={18} /><div><h3>Theme Studio</h3><p>Build a local semantic variant, then select it as your dark palette.</p></div><StatusPill label="Local JSON" tone="accent" /></div><div className="theme-studio"><div className="theme-preview"><span className="theme-preview__glow" style={{ background: customAccent }} /><div><small>Custom theme</small><strong>{customThemeName || 'Untitled theme'}</strong><p>Semantic tokens keep every surface coherent.</p></div><div className="theme-preview__button" style={{ background: customAccent }}>Generate</div></div><div className="theme-controls"><label>Theme name<input value={customThemeName} onChange={(event) => onCustomThemeName(event.target.value)} /></label><label>Accent<input type="color" value={customAccent} onChange={(event) => onCustomAccent(event.target.value)} /></label><button onClick={() => { update({ darkTheme: 'custom' }); onShowToast(`${customThemeName.trim() || 'Custom Studio'} is saved locally and ready as your dark palette.`) }}>Save & use <ArrowRight size={15} /></button></div></div></section>
      <section className="settings-card settings-card--wide"><div className="settings-card__heading"><FolderOpen size={18} /><div><h3>Gallery location</h3><p>Generated audio, sidecars, and recovery files live here.</p></div></div><div className="path-setting"><input aria-label="Gallery location" value={preferences.galleryPath} onChange={(event) => update({ galleryPath: event.target.value })} placeholder="Gallery or an absolute folder path" /><button onClick={onChooseGallery} disabled={!pickerAvailable}>{pickerAvailable ? 'Choose folder' : 'Local host unavailable'}</button></div><p className="settings-footnote"><ShieldCheck size={14} /> {hostConnection.available ? 'The local host will create new renders and sidecars in this Gallery folder.' : 'Start the local HeartMuLa web host or Tauri desktop app to choose and use a Gallery folder.'}</p></section>
    </div>
  </div>
}

function LanguageSetting({ value, onChange }: { value: Language; onChange: (language: Language) => void }) {
  return <div className="language-setting"><span>Language</span><LanguageMenu value={value} onChange={onChange} wide /></div>
}

function LanguageMenu({ value, onChange, wide = false }: { value: Language; onChange: (language: Language) => void; wide?: boolean }) {
  const [open, setOpen] = useState(false)
  const selected = languageOptions.find(([language]) => language === value) ?? languageOptions[0]
  return <div className={`language-menu ${wide ? 'language-menu--wide' : ''}`} data-i18n-skip><button type="button" className="language-menu__trigger" onClick={() => setOpen((current) => !current)} aria-haspopup="listbox" aria-expanded={open} aria-label="Language"><Languages size={16} /><span>{selected[1]}</span><ChevronDown size={14} className={open ? 'rotate' : ''} /></button>{open && <div className="language-menu__list" role="listbox" aria-label="Language">{languageOptions.map(([language, label]) => <button key={language} type="button" role="option" aria-selected={language === value} className={language === value ? 'language-menu__option language-menu__option--active' : 'language-menu__option'} onClick={() => { onChange(language); setOpen(false) }}><span>{label}</span>{language === value && <Check size={14} />}</button>)}</div>}</div>
}

function SettingSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[][] }) {
  return <label className="setting-select"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}</select></label>
}

function secondsFromDuration(value: string) {
  const [minutes, seconds] = value.split(':').map(Number)
  return Number.isFinite(minutes) && Number.isFinite(seconds) ? minutes * 60 + seconds : 0
}

function formatPlayerTime(value: number) {
  const safeValue = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  return `${String(Math.floor(safeValue / 60)).padStart(2, '0')}:${String(safeValue % 60).padStart(2, '0')}`
}

function Player({ track, galleryPath, playing, onToggle, onEnded, onPlaybackError, onPrevious, onNext, onFavorite }: { track: Track; galleryPath: string; playing: boolean; onToggle: () => void; onEnded: () => void; onPlaybackError: () => void; onPrevious: () => void; onNext: () => void; onFavorite: () => void }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [source, setSource] = useState<{ path: string; url: string } | null>(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(() => secondsFromDuration(track.duration))
  const [volume, setVolume] = useState(0.68)
  const [muted, setMuted] = useState(false)
  const [repeat, setRepeat] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!track.audioPath) return () => { cancelled = true }
    const audioPath = track.audioPath
    void localAudioSource(audioPath, galleryPath)
      .then((url) => { if (!cancelled) setSource({ path: audioPath, url }) })
      .catch(() => { if (!cancelled) onPlaybackError() })
    return () => { cancelled = true }
  }, [galleryPath, onPlaybackError, track.audioPath])

  const activeSource = source && source.path === track.audioPath ? source.url : null

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !activeSource) return
    if (playing) void audio.play().catch(() => onPlaybackError())
    else audio.pause()
  }, [activeSource, onPlaybackError, playing])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = muted ? 0 : volume
  }, [activeSource, muted, volume])

  function seek(value: number) {
    if (audioRef.current) audioRef.current.currentTime = value
    setCurrentTime(value)
  }

  return <footer className="player">
    {activeSource && <audio ref={audioRef} src={activeSource} loop={repeat} onEnded={onEnded} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onLoadedMetadata={(event) => setAudioDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : secondsFromDuration(track.duration))} />}
    <div className="player-track"><div className="player-art" style={{ '--track-color': track.color } as React.CSSProperties}><Music2 size={17} /></div><div><strong>{track.title}</strong><span>{track.tags.slice(0, 2).join(' · ')}</span></div><button className={`favorite-button ${track.favorite ? 'favorite-button--active' : ''}`} onClick={onFavorite} aria-label="Favorite current track"><Heart size={16} fill={track.favorite ? 'currentColor' : 'none'} /></button></div>
    <div className="player-center"><div className="player-controls"><button onClick={onPrevious} aria-label="Previous"><ChevronLeft size={18} /></button><button className="player-main-control" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={17} strokeWidth={2.4} /> : <Play size={17} fill="currentColor" strokeWidth={2.4} />}</button><button onClick={onNext} aria-label="Next"><ChevronRight size={18} /></button></div><div className="player-timeline"><time>{formatPlayerTime(currentTime)}</time><div className="player-progress"><Waveform color={track.color} compact /><input type="range" min={0} max={Math.max(audioDuration, 1)} step={0.1} value={Math.min(currentTime, Math.max(audioDuration, 1))} onChange={(event) => seek(Number(event.target.value))} aria-label="Seek current track" /></div><time>{formatPlayerTime(audioDuration)}</time></div></div>
    <div className="player-extra"><button className={repeat ? 'player-extra--active' : ''} aria-pressed={repeat} onClick={() => setRepeat((current) => !current)} aria-label="Repeat"><Repeat2 size={16} /></button><button className={muted ? 'player-extra--active' : ''} aria-pressed={muted} onClick={() => setMuted((current) => !current)} aria-label="Volume"><Volume2 size={17} /></button><input className="volume-slider" type="range" min={0} max={1} step={0.01} value={volume} onChange={(event) => { setVolume(Number(event.target.value)); setMuted(false) }} aria-label="Volume level" /></div>
  </footer>
}
