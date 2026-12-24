import { generateAvatar, generateChineseName, generateEnglishName, generateUserId } from './accountHelper'
import { applyStoredTheme } from './theme'

let initialized = false

/** Startup must not depend on a hidden settings dialog mounting. */
export function initializePreferences(): boolean {
    if (initialized) return false
    initialized = true
    applyStoredTheme()
    try {
        // Every launch persists these defaults, including versions before the tutorial.
        const saved = localStorage.getItem('settings')
        const firstLaunch = saved === null && !localStorage.getItem('serverUrl')
        let stored: Record<string, any> = {}
        try { stored = JSON.parse(saved || '{}') }
        catch { /* Repair malformed preferences using the same first-launch defaults. */ }
        const settings = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
        const language = localStorage.getItem('locale') || settings.language || 'zh-CN'
        settings.language = language
        localStorage.setItem('locale', language)
        if (!settings.userId) settings.userId = generateUserId()
        if (!settings.firstName || !settings.lastName) {
            const name = language === 'zh-CN' ? generateChineseName() : generateEnglishName()
            settings.firstName ||= name.firstName
            settings.lastName ||= name.lastName
        }
        if (!settings.avatar) settings.avatar = generateAvatar(settings.userId)
        localStorage.setItem('settings', JSON.stringify(settings))
        const scale = Number(settings.uiScale)
        const percent = Number.isFinite(scale) ? Math.max(85, Math.min(115, Math.round(scale / 5) * 5)) : 100
        void window.electron?.setWindowZoomFactor?.(percent / 100).catch(() => undefined)
        const width = Number(settings.windowSize?.width), height = Number(settings.windowSize?.height)
        if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
            void window.electron?.setWindowSize?.(width, height).catch(() => undefined)
        }
        return firstLaunch
    } catch (error) {
        console.warn('[Preferences] Could not initialize persisted preferences:', error)
        return false
    }
}
