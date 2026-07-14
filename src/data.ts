import type { AppPreferences, CreativeProfile, Job, Playlist, SetupState, ThemeId, Track } from './types'

export const themeNames: Record<ThemeId, string> = {
  latte: 'Catppuccin Latte',
  frappe: 'Catppuccin Frappé',
  macchiato: 'Catppuccin Macchiato',
  mocha: 'Catppuccin Mocha',
  'absolutely-light': 'Absolutely Light',
  'absolutely-dark': 'Absolutely Dark',
  custom: 'Custom Studio',
}

export const themeModes: Record<ThemeId, 'light' | 'dark'> = {
  latte: 'light',
  frappe: 'dark',
  macchiato: 'dark',
  mocha: 'dark',
  'absolutely-light': 'light',
  'absolutely-dark': 'dark',
  custom: 'dark',
}

export const defaultPreferences: AppPreferences = {
  appearance: 'system',
  language: 'en',
  lightTheme: 'latte',
  darkTheme: 'mocha',
  fontSize: 14,
  fontFamily: 'FiraCode Nerd Font',
  reducedMotion: false,
  galleryPath: 'Gallery',
}

export const defaultSetup: SetupState = {
  source: 'clone',
  environment: 'uv',
  environmentMode: 'create',
  environmentName: 'heartmula',
  environmentPath: '',
  pythonPath: '',
  repositoryPath: '',
  repoReady: false,
  envReady: false,
  installReady: false,
  modelReady: false,
}

export const defaultCreativeProfile: CreativeProfile = {
  name: 'Creative profile',
  runtime: 'auto',
}

export const starterTracks: Track[] = []
export const starterPlaylists: Playlist[] = []
export const starterJobs: Job[] = []
