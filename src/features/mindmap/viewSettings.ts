import { DEFAULT_FORCE_SETTINGS, type MindmapViewSettings } from './types.ts'

// A device-wide preference: room, account and API server changes share it.
export const MINDMAP_VIEW_SETTINGS_STORAGE_KEY = 'constella.graph-settings.v1'

export const DEFAULT_MINDMAP_VIEW_SETTINGS: Readonly<MindmapViewSettings> = Object.freeze({
  ...DEFAULT_FORCE_SETTINGS,
  filterText: '',
  showLabels: true,
  showLinks: true,
  physics: true,
  nodeScale: 1,
  linkWidth: 1,
  fontScale: 1,
})

const NUMBER_RANGES = {
  repulsion: [20, 120],
  strength: [10, 100],
  length: [70, 150],
  gravity: [0, 100],
  damping: [0, 1],
  alphaDecay: [0, 1],
  nodeScale: [0.6, 1.8],
  linkWidth: [0.5, 3],
  fontScale: [0.8, 1.35],
} as const

export function createDefaultMindmapViewSettings(): MindmapViewSettings {
  return { ...DEFAULT_MINDMAP_VIEW_SETTINGS }
}

export function normalizeMindmapViewSettings(value: unknown): MindmapViewSettings {
  const settings = createDefaultMindmapViewSettings()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return settings
  const source = value as Record<string, unknown>
  for (const key of ['showLabels', 'showLinks', 'physics'] as const) {
    if (typeof source[key] === 'boolean') settings[key] = source[key]
  }
  for (const key of Object.keys(NUMBER_RANGES) as Array<keyof typeof NUMBER_RANGES>) {
    const candidate = source[key]
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) continue
    const [min, max] = NUMBER_RANGES[key]
    settings[key] = Math.min(max, Math.max(min, candidate))
  }
  if (typeof source.filterText === 'string') settings.filterText = source.filterText
  return settings
}

export function readMindmapViewSettings(): MindmapViewSettings {
  try {
    const raw = localStorage.getItem(MINDMAP_VIEW_SETTINGS_STORAGE_KEY)
    const settings = normalizeMindmapViewSettings(raw ? JSON.parse(raw) : null)
    // A search belongs to the current view, not to every room on this device.
    settings.filterText = ''
    return settings
  } catch {
    return createDefaultMindmapViewSettings()
  }
}

export function saveMindmapViewSettings(settings: MindmapViewSettings): void {
  const { filterText: _filterText, ...preferences } = normalizeMindmapViewSettings(settings)
  try {
    localStorage.setItem(MINDMAP_VIEW_SETTINGS_STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // Storage can be unavailable; in-memory settings must remain usable.
  }
}
