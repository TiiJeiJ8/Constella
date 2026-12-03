import { reactive } from 'vue'
import type { MindmapViewSettings } from './types.ts'
import {
  createDefaultMindmapViewSettings,
  normalizeMindmapViewSettings,
  readMindmapViewSettings,
  saveMindmapViewSettings,
} from './viewSettings.ts'

export function useMindmapViewSettings() {
  const settings = reactive(readMindmapViewSettings())

  function updateSetting(key: keyof MindmapViewSettings, value: string | number | boolean): void {
    Object.assign(settings, normalizeMindmapViewSettings({ ...settings, [key]: value }))
    if (key !== 'filterText') saveMindmapViewSettings(settings)
  }

  function resetSettings(): void {
    Object.assign(settings, createDefaultMindmapViewSettings())
    saveMindmapViewSettings(settings)
  }

  return { settings, updateSetting, resetSettings }
}
