/** Isolated real-view fixture. Only import from a dedicated test origin/profile. */
import { createApp, h, nextTick, type App } from 'vue'
import LoginView from '../src/views/LoginView.vue'
import HomeView from '../src/views/HomeView.vue'
import { i18n } from '../src/locales'
import { apiService, type ApiResponse } from '../src/services/api'
import { setTheme } from '../src/utils/theme'
import type { DiscoveredServer } from '../src/utils/discoveredServer'
import type { BackendStatus } from '../src/types/startup'
import '../src/style.css'

type Method = 'login' | 'register' | 'health' | 'discovery'
type Behavior = 'missing' | 'invalid' | 'network' | 'success' | 'deferred' | ApiResponse | DiscoveredServer[]
type Scenario = Behavior | Partial<Record<Method, Behavior>>
interface MountOptions {
    locale?: 'zh-CN' | 'en-US'
    theme?: 'light' | 'dark'
    bridge?: boolean
    scenario?: Scenario
    servers?: DiscoveredServer[]
    serverUrl?: string
    playIntro?: boolean
    settings?: Record<string, unknown>
    backendStatus?: BackendStatus
}

const syntheticAvatar = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" fill="#dbeafe"/><path d="M12 100c1-28 20-39 38-39s37 11 38 39" fill="#667eea"/><circle cx="50" cy="41" r="24" fill="#f4c7a4"/><path d="M25 40C19 7 76 3 76 42L65 24 38 25z" fill="#374151"/><circle cx="42" cy="42" r="2"/><circle cx="58" cy="42" r="2"/><path d="M43 53q7 5 14 0" fill="none" stroke="#8b4a39" stroke-width="2"/></svg>')}`
const exampleServers: DiscoveredServer[] = [
    {
        id: 'fixture-studio', name: 'Constella Studio', url: 'http://192.0.2.20:3000',
        host: 'studio.fixture.local', port: 3000, apiPrefix: '/api/v1', websocketPath: '/ws',
        instanceId: 'fixture-studio-instance', version: '1.4.2', addresses: ['192.0.2.20'],
        discoveredAt: '2026-12-11T00:00:00.000Z'
    },
    {
        id: 'fixture-workshop', name: 'Constella Workshop', url: 'http://192.0.2.21:3000',
        host: 'workshop.fixture.local', port: 3000, apiPrefix: '/api/v1', websocketPath: '/ws',
        instanceId: 'fixture-workshop-instance', version: '1.5.0', addresses: ['192.0.2.21', '2001:db8::21'],
        discoveredAt: '2026-12-11T00:00:00.000Z'
    }
]
const stats = {
    login: [] as Array<{ username: string; password: string }>,
    register: [] as Array<{ username: string; email: string; password: string }>,
    health: [] as string[], discovery: [] as Array<number | undefined>,
    cancel: 0, navigate: [] as string[], external: [] as string[],
    rendererErrors: [] as string[]
}
let app: App | null = null
let host: HTMLElement | null = null
let servers = structuredClone(exampleServers)
let activeScenario: Partial<Record<Method, Behavior>> = {}
let backendListener: ((status: BackendStatus) => void) | undefined
const waiting: Array<{ method: Method; resolve: (result: any) => void }> = []

const success = (): ApiResponse => ({
    success: true, code: 200,
    data: {
        access_token: 'entry-fixture-access', refresh_token: 'entry-fixture-refresh',
        user: { id: 'entry-fixture-user', username: 'constella-ui-fixture', email: 'fixture@example.invalid' }
    }
})
function response(method: Method, value: Behavior = 'success'): ApiResponse | DiscoveredServer[] {
    if (typeof value === 'object') return structuredClone(value)
    if (method === 'discovery') return structuredClone(servers)
    if (value === 'missing') return { success: false, code: 404, errorCode: 'AUTH_USER_NOT_FOUND' }
    if (value === 'invalid') return { success: false, code: 401, errorCode: 'AUTH_INVALID_CREDENTIALS' }
    if (value === 'network') return { success: false, message: 'NetworkError: fixture connection unavailable' }
    return method === 'health' ? { success: true, code: 200 } : success()
}
function invoke(method: Method): Promise<any> {
    const behavior = activeScenario[method] ?? (method === 'login' ? 'missing' : 'success')
    if (behavior === 'deferred') return new Promise(resolve => { waiting.push({ method, resolve }) })
    return Promise.resolve(response(method, behavior))
}
function scenario(value: Scenario) {
    activeScenario = typeof value === 'object' && !Array.isArray(value) && !('success' in value)
        ? { ...value } as Partial<Record<Method, Behavior>>
        : { login: value as Behavior }
}

// Patch the actual singleton methods used by LoginView and HomeView. All
// authentication, status, storage and navigation behavior remains in those views.
apiService.login = async (username: string, password: string) => {
    stats.login.push({ username, password }); return invoke('login')
}
apiService.register = async (username: string, email: string, password: string) => {
    stats.register.push({ username, email, password }); return invoke('register')
}
apiService.healthCheck = async (url: string) => { stats.health.push(url); return invoke('health') }
apiService.cancelRequest = () => { stats.cancel++ }

async function settle() {
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 35))
    await nextTick()
}
function unmount() {
    app?.unmount(); app = null
    backendListener = undefined
    host?.remove(); host = null
}
function resetStats() {
    stats.login.length = stats.register.length = stats.health.length = stats.discovery.length = 0
    stats.navigate.length = stats.external.length = stats.rendererErrors.length = 0
    stats.cancel = 0
}
async function mount(view: 'login' | 'home', options: MountOptions = {}) {
    unmount()
    // This fixture is hosted in an isolated Chromium profile by its runner.
    // Clear only the application's known storage keys for reproducible cases.
    for (const key of ['settings', 'theme', 'locale', 'serverUrl', 'access_token', 'refresh_token', 'user_id', 'username', 'user', 'accessToken', 'refreshToken']) localStorage.removeItem(key)
    resetStats()
    waiting.length = 0
    servers = structuredClone(options.servers ?? exampleServers)
    scenario(options.scenario ?? 'missing')
    const locale = options.locale ?? 'zh-CN'
    const theme = options.theme ?? 'light'
    localStorage.setItem('locale', locale)
    localStorage.setItem('settings', JSON.stringify({
        userId: 'constella-ui-fixture', firstName: '测试', lastName: '星',
        email: 'fixture@example.invalid', avatar: syntheticAvatar, theme, language: locale,
        uiScale: 100, windowSize: { width: 1280, height: 800 },
        ...options.settings
    }))
    const baseUrl = options.serverUrl ?? 'http://192.0.2.20:3000'
    localStorage.setItem('serverUrl', baseUrl)
    apiService.setBaseUrl(baseUrl)
    i18n.global.locale.value = locale
    setTheme(theme)
    const fixtureWindow = window as Window & { electron?: unknown }
    if (options.bridge === false) delete fixtureWindow.electron
    else fixtureWindow.electron = {
        minimize() {}, toggleMaximize() {}, close() {},
        openExternal(url: string) { stats.external.push(url) },
        getBackendStatus() { return Promise.resolve(options.backendStatus ?? { phase: 'disabled', generation: 'fixture', changedAt: 0 }) },
        onBackendStatus(listener: (status: BackendStatus) => void) {
            backendListener = listener
            return () => { if (backendListener === listener) backendListener = undefined }
        },
        discoverLanServers(timeoutMs?: number) { stats.discovery.push(timeoutMs); return invoke('discovery') }
    }
    host = document.createElement('div'); host.id = 'app'; document.body.append(host)
    app = createApp({ render: () => view === 'login'
        ? h(LoginView, { onNavigate: (destination: string) => stats.navigate.push(destination) })
        : h(HomeView, { playIntro: options.playIntro ?? false, onNavigate: (destination: string) => stats.navigate.push(destination) })
    })
    app.config.errorHandler = (error) => {
        stats.rendererErrors.push(error instanceof Error ? error.stack ?? error.message : String(error))
    }
    app.use(i18n); app.mount(host)
    await settle()
    return { view, locale, theme, bridge: options.bridge !== false }
}
async function release(method: Method = 'login', value?: Behavior) {
    const index = waiting.findIndex(entry => entry.method === method)
    if (index < 0) throw new Error(`No pending ${method} request`)
    const item = waiting.splice(index, 1)[0]!
    item.resolve(response(method, value ?? 'success'))
    await settle()
}

const fixture = {
    mount, scenario, release, stats, unmount, settle,
    setServers(value: DiscoveredServer[]) { servers = structuredClone(value) },
    async backendStatus(value: BackendStatus) { backendListener?.(value); await settle() },
    pending() { return waiting.map(entry => entry.method) },
    examples: { servers: exampleServers, avatar: syntheticAvatar }
}
;(window as Window & { __entryTest?: typeof fixture }).__entryTest = fixture
export { fixture }
