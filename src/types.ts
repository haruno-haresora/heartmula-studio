export type View = 'studio' | 'gallery' | 'playlists' | 'jobs' | 'setup' | 'models' | 'settings'

export type JobStage =
  | 'queued'
  | 'preflight'
  | 'loading'
  | 'running'
  | 'decoding'
  | 'finalizing'
  | 'succeeded'
  | 'failed'

export type Track = {
  id: string
  title: string
  tags: string[]
  duration: string
  createdAt: string
  mood: string
  color: string
  favorite: boolean
  playing?: boolean
  lyrics: string
  model: string
  status: 'ready' | 'processing'
  audioPath?: string
  sourcePath?: string
}

export type Playlist = {
  id: string
  name: string
  description: string
  accent: string
  trackIds: string[]
}

export type Job = {
  id: string
  title: string
  type: 'Generate' | 'Transcribe' | 'Install' | 'Download'
  stage: JobStage
  progress: number
  startedAt: string
  detail: string
  trackId?: string
}

export type ThemeId = 'latte' | 'frappe' | 'macchiato' | 'mocha' | 'absolutely-light' | 'absolutely-dark' | 'custom'
export type Appearance = 'light' | 'dark' | 'system'
export type Language = 'en' | 'zh-CN' | 'zh-TW' | 'ja'
export type RuntimeTarget = 'auto' | 'cuda-0' | 'cpu'
export type GenerationPreset = 'balanced' | 'low-vram' | 'split-gpu' | 'custom'
export type EnvironmentMode = 'create' | 'existing'

export type EnvironmentCandidate = {
  id: string
  name: string
  provider: 'uv' | 'conda' | 'venv' | 'python'
  path: string
  pythonPath: string
  pythonVersion?: string
}

export type CreativeProfile = {
  name: string
  runtime: RuntimeTarget
}

export type AppPreferences = {
  appearance: Appearance
  language: Language
  lightTheme: ThemeId
  darkTheme: ThemeId
  fontSize: number
  fontFamily: string
  reducedMotion: boolean
  galleryPath: string
}

export type SetupState = {
  source: 'clone' | 'attach'
  environment: 'uv' | 'conda' | 'venv'
  environmentMode: EnvironmentMode
  environmentName: string
  environmentPath: string
  pythonPath: string
  repositoryPath: string
  repoReady: boolean
  envReady: boolean
  installReady: boolean
  modelReady: boolean
}
