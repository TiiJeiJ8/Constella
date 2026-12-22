import { createApp } from 'vue'
import VueKonva from 'vue-konva'
import { i18n } from '../../src/locales'
import { pluginRegistry } from '../../src/plugins'
import { blankPlugin } from '../../src/plugins/blank'
import { textPlugin } from '../../src/plugins/text'
import { markdownPlugin } from '../../src/plugins/markdown'
import { configureBuiltinAiAdapters } from '../../src/plugins/aiRegistry'
import { setTheme } from '../../src/utils/theme'
import PrototypeHost from './PrototypeHost.vue'
import '../../src/style.css'
import './prototype.css'

const parameters = new URLSearchParams(location.search)
i18n.global.locale.value = 'zh-CN'
localStorage.setItem('user_id', 'prototype-user')
localStorage.setItem('serverUrl', location.origin)
localStorage.setItem(
    'settings',
    JSON.stringify({
        userId: 'prototype-user',
        firstName: '交互',
        lastName: '演示',
        language: 'zh-CN',
        theme: parameters.get('theme') === 'light' ? 'light' : 'dark',
        avatar:
            'data:image/svg+xml,' +
            encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="40" fill="#8b7dd6"/></svg>'
            )
    })
)
setTheme(parameters.get('theme') === 'light' ? 'light' : 'dark')
for (const plugin of [blankPlugin, textPlugin, markdownPlugin])
    pluginRegistry.register(plugin)
pluginRegistry.setBuiltinKinds(['blank', 'text', 'markdown'])
pluginRegistry.setFallback(blankPlugin)
configureBuiltinAiAdapters([
    { kind: 'text', load: () => import('../../src/plugins/text/ai') },
    { kind: 'markdown', load: () => import('../../src/plugins/markdown/ai') }
])

const app = createApp(PrototypeHost).use(i18n).use(VueKonva)
app.config.errorHandler = (error) => {
    console.error(error)
    ;(window as any).prototypeErrors.push(
        error instanceof Error ? error.stack : String(error)
    )
}
;(window as any).prototypeErrors = []
app.provide('ai-chat-transport', {
    async *stream() {
        yield new Uint8Array()
    }
})
app.mount('#prototype-root')
