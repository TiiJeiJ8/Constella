import { createApp, nextTick } from 'vue'
import HomeView from '../src/views/HomeView.vue'
import { i18n } from '../src/locales'

let app: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null
export const renderingErrors: string[] = []
export async function setLocale(locale: 'zh-CN' | 'en-US') {
    i18n.global.locale.value = locale
    await nextTick()
}
export async function mount() {
    host = document.createElement('div')
    host.id = 'ai-home-fixture'
    host.style.cssText = 'position:fixed;inset:0;z-index:10000;background:var(--bg-primary)'
    document.body.append(host)
    app = createApp(HomeView).use(i18n)
    app.config.errorHandler = error => renderingErrors.push(String(error))
    app.mount(host)
    await nextTick()
}
export function unmount() {
    app?.unmount()
    app = null
    host?.remove()
    host = null
}
