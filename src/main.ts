import { createApp } from 'vue'
import { i18n } from './locales'
import './style.css'
import App from './App.vue'
import { initializePreferences } from './utils/initialPreferences'

// 创建应用实例
const firstLaunch = initializePreferences()
const app = createApp(App, { firstLaunch })

app.use(i18n)
app.config.errorHandler = error => {
    window.__CONSTELLA_STARTUP__?.fail(error)
    console.error('[Application]', error)
}
try {
    app.mount('#app')
} catch (error) {
    window.__CONSTELLA_STARTUP__?.fail(error)
    throw error
}
