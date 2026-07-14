import type { View } from './types'

export const routeForView: Record<View, string> = {
  studio: '/studio',
  gallery: '/gallery',
  playlists: '/playlists',
  jobs: '/jobs',
  setup: '/setup',
  models: '/models',
  settings: '/settings',
}

export function viewFromPath(pathname: string): View {
  return (Object.entries(routeForView).find(([, path]) => path === pathname)?.[0] as View | undefined) ?? 'studio'
}
