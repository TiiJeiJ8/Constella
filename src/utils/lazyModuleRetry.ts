const RETRY_VIEW_KEY = 'constella.lazy-module-retry.view'
const RETRY_SETTINGS_KEY = 'constella.lazy-module-retry.settings'

export function requestLazyModuleReload(view: string, reopenSettings = false): boolean {
    try {
        sessionStorage.setItem(RETRY_VIEW_KEY, view)
        if (reopenSettings) sessionStorage.setItem(RETRY_SETTINGS_KEY, '1')
        else sessionStorage.removeItem(RETRY_SETTINGS_KEY)
        window.location.reload()
        return true
    } catch {
        return false
    }
}

export function consumeLazyModuleRetryView(): string | null {
    try {
        const view = sessionStorage.getItem(RETRY_VIEW_KEY)
        sessionStorage.removeItem(RETRY_VIEW_KEY)
        return view
    } catch {
        return null
    }
}

export function consumeLazySettingsRetry(): boolean {
    try {
        const shouldReopen = sessionStorage.getItem(RETRY_SETTINGS_KEY) === '1'
        sessionStorage.removeItem(RETRY_SETTINGS_KEY)
        return shouldReopen
    } catch {
        return false
    }
}
