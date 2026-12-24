<template>
    <WindowControls />
    <Transition name="slide" mode="out-in">
        <component v-if="activeView" :is="activeView" :key="activeViewKey" :subview="currentView" :room-id="currentView === 'tutorial' ? '' : currentRoomId" @navigate="handleNavigate" @vue:mounted="handleViewMounted" />
        <div v-else class="view-loading">
            <AsyncContentState :error="viewError" :back="true" @retry="retryCurrentView" @back="handleNavigate('home')" />
        </div>
    </Transition>

    <Toast
        :message="toastMessage"
        :type="toastType"
        :show="showToast"
        @update:show="showToast = $event"
    />
    <ToastManager ref="toastManagerRef" />
    <AiTaskNotices @open="openAiRoomTask" />
    <ConfirmDialog
        v-model="showTutorialPrompt"
        :title="t('canvas.tutorial.promptTitle')"
        :message="t('canvas.tutorial.promptMessage')"
        :cancel-text="t('canvas.tutorial.skip')"
        :confirm-text="t('canvas.tutorial.start')"
        @confirm="startCanvasTutorial"
    />
    <UpdateNotice
        :model-value="Boolean(updateNotice) && !showTutorialPrompt && currentView !== 'tutorial'"
        :update="updateNotice || emptyUpdateNotice"
        :locale="currentLocale"
        :opener="updateNoticeOpener"
        @dismiss="handleUpdateDismiss"
        @open-release="handleUpdateOpenRelease"
    />
</template>

<script setup>
import { computed, ref, shallowRef, markRaw, watch, nextTick, onMounted, onUnmounted, provide } from 'vue'
import { useI18n } from 'vue-i18n'
import HomeView from './views/HomeView.vue'
import Toast from './components/base/Toast.vue'
import ToastManager from './components/base/ToastManager.vue'
import ConfirmDialog from './components/base/ConfirmDialog.vue'
import UpdateNotice from './components/base/UpdateNotice.vue'
import { setToastInstance } from './utils/useToast'
import { apiService } from './services/api'
import { imageCacheService } from './services/imageCache'
import { expireAuthStorage, getAccessToken, getAuthRevision, getRefreshToken, getUserId, setAuthTokens } from './utils/storage'
import { clearCanvasSession, readCanvasSession, saveCanvasSession } from './utils/canvasSession'
import { applyStoredTheme } from './utils/theme'
import WindowControls from './components/base/WindowControls.vue'
import AsyncContentState from './components/base/AsyncContentState.vue'
import {
    getLocalCalendarDate,
    readUpdateReminderPreferences,
    saveUpdateReminderPreferences,
    shouldShowAutomaticUpdateNotice
} from './utils/releaseUpdates'
import { consumeLazyModuleRetryView, requestLazyModuleReload } from './utils/lazyModuleRetry'
import AiTaskNotices from './features/ai/AiTaskNotices.vue'

const props = defineProps({ firstLaunch: Boolean })
const currentView = ref('home')
const currentRoomId = ref('')
function openAiRoomTask(roomId, taskId) {
    handleNavigate('canvas', { roomId })
    nextTick(() => window.dispatchEvent(new CustomEvent('constella-open-ai-task', { detail: { roomId, taskId } })))
}
const supportedViews = ['home', 'login', 'rooms', 'recent', 'favorites', 'canvas', 'tutorial', 'about']
const workspaceViews = new Set(['rooms', 'recent', 'favorites'])
const isWorkspaceView = view => workspaceViews.has(view)
const activeViewKey = computed(() => {
    if (isWorkspaceView(currentView.value)) return 'room-workspace'
    if (currentView.value === 'canvas') return `canvas:${currentRoomId.value}`
    return currentView.value
})
// Resolve the remembered target before the first child view mounts.
try {
    const savedServerUrl = localStorage.getItem('serverUrl')
    if (!apiService.getBaseUrl() && savedServerUrl) apiService.setBaseUrl(savedServerUrl)
} catch { /* Storage may be unavailable; keep the normal home flow. */ }
if (getAccessToken() && getUserId()) {
    const lastRoomId = readCanvasSession({ serverUrl: apiService.getBaseUrl(), userId: getUserId() })
    if (lastRoomId) {
        currentRoomId.value = lastRoomId
        currentView.value = 'canvas'
    }
}
let tutorialOrigin = currentView.value
const retriedView = consumeLazyModuleRetryView()
if (retriedView && supportedViews.includes(retriedView)) currentView.value = retriedView

const showTutorialPrompt = ref(false)
function startCanvasTutorial() {
    if (currentView.value === 'tutorial') return
    tutorialOrigin = currentView.value
    handleNavigate('tutorial')
}
provide('startCanvasTutorial', startCanvasTutorial)

const showToast = ref(false)
const toastMessage = ref('')
const toastType = ref('info')
const toastManagerRef = ref(null)
const updateNotice = ref(null)
const updateNoticeOpener = ref(null)
const { t, locale } = useI18n()
const currentLocale = computed(() => locale.value === 'en-US' ? 'en-US' : 'zh-CN')
const emptyUpdateNotice = { currentVersion: '', latestVersion: '', publishedAt: null, summary: [], releaseTag: '', releaseUrl: '' }

const activeView = shallowRef(null)
const viewError = shallowRef(null)
let viewGeneration = 0
let cancelPresentableCheck = () => {}
async function loadCanvasView() {
    await (await import('./plugins/register')).registerPlugins()
    return import('./views/CanvasView.vue')
}
const viewLoaders = {
    login: () => import('./views/LoginView.vue'),
    rooms: () => import('./views/RoomWorkspaceView.vue'),
    recent: () => import('./views/RoomWorkspaceView.vue'),
    favorites: () => import('./views/RoomWorkspaceView.vue'),
    canvas: loadCanvasView,
    tutorial: loadCanvasView,
    about: () => import('./views/AboutView.vue')
}
async function loadCurrentView() {
    cancelPresentableCheck()
    const generation = ++viewGeneration, target = currentView.value
    viewError.value = null
    activeView.value = null
    try {
        const component = target === 'home' ? HomeView : (await viewLoaders[target]()).default
        if (generation === viewGeneration) activeView.value = markRaw(component)
    } catch (error) {
        if (generation !== viewGeneration) return
        viewError.value = error
        window.__CONSTELLA_STARTUP__?.fail(error, retryCurrentView, () => handleNavigate('home'))
    }
}
function retryCurrentView() {
    if (requestLazyModuleReload(currentView.value)) return
    void loadCurrentView()
}
function handleViewMounted() {
    cancelPresentableCheck()
    if (!window.__CONSTELLA_STARTUP__ || document.getElementById('constella-startup')?.hidden) return
    const target = currentView.value, generation = viewGeneration
    let observer, resizeObserver, frame = 0, stopped = false
    const cleanup = () => {
        stopped = true
        observer?.disconnect()
        resizeObserver?.disconnect()
        cancelAnimationFrame(frame)
    }
    cancelPresentableCheck = cleanup
    const check = () => {
        if (stopped) return
        if (generation !== viewGeneration || !activeView.value) return
        const isCanvas = target === 'canvas' || target === 'tutorial'
        const element = document.querySelector(isCanvas ? '.canvas-view' : target === 'home' ? '.home-view' : '#app > *')
        const presentable = !isCanvas || element?.querySelector('.canvas-state-card, .canvas-area canvas, .cmindmap__svg')
        if (presentable && element?.getBoundingClientRect().height) {
            cleanup()
            window.__CONSTELLA_STARTUP__?.targetReady(target)
        }
    }
    const schedule = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => { frame = requestAnimationFrame(check) })
    }
    void nextTick(() => {
        if (stopped) return
        const root = document.getElementById('app')
        if (root) {
            observer = new MutationObserver(schedule)
            observer.observe(root, { childList: true, subtree: true })
            resizeObserver = new ResizeObserver(schedule)
            resizeObserver.observe(root)
        }
        schedule()
    })
}
watch(currentView, (nextView, previousView) => {
    if (isWorkspaceView(nextView) && isWorkspaceView(previousView) && activeView.value) return
    void loadCurrentView()
}, { immediate: true })

let tokenRefreshInterval = null
const TOKEN_REFRESH_INTERVAL = 15 * 60 * 1000

function startTokenRefresh() {
    const accessToken = getAccessToken()
    const refreshToken = getRefreshToken()

    if (!accessToken || !refreshToken) return

    stopTokenRefresh()
    tokenRefreshInterval = setInterval(async () => {
        const currentRefreshToken = getRefreshToken()
        if (!currentRefreshToken) {
            stopTokenRefresh()
            return
        }

        try {
            const authRevision = getAuthRevision()
            const authServer = apiService.getBaseUrl()
            const result = await apiService.refreshToken(currentRefreshToken)
            if (authRevision !== getAuthRevision() || authServer !== apiService.getBaseUrl()) return
            if (result.success && result.data) {
                if (result.data.access_token) {
                    setAuthTokens({ accessToken: result.data.access_token })
                }
                if (result.data.refresh_token) {
                    setAuthTokens({ refreshToken: result.data.refresh_token })
                }
            } else if (result.code === 401 || result.code === 403) {
                expireAuthStorage()
            }
        } catch (error) {
            console.error('[Token] Auto refresh error:', error)
        }
    }, TOKEN_REFRESH_INTERVAL)
}

function stopTokenRefresh() {
    if (tokenRefreshInterval) {
        clearInterval(tokenRefreshInterval)
        tokenRefreshInterval = null
    }
}

function handleTokenExpired() {
    const expiredRevision = getAuthRevision()
    stopTokenRefresh()
    clearCanvasSession()
    void imageCacheService.clearCurrentUser().catch(() => undefined)
    toastMessage.value = '登录状态已过期，请重新登录'
    toastType.value = 'warning'
    showToast.value = true

    window.setTimeout(() => {
        if (expiredRevision === getAuthRevision() && !getAccessToken()) currentView.value = 'login'
    }, 1500)
}

async function checkForUpdates({ manual = false } = {}) {
    if (!window.electron?.checkForUpdates) return
    try {
        const result = await window.electron.checkForUpdates(currentLocale.value)
        if (result.status !== 'update-available' || !result.update) return result

        if (manual || shouldShowAutomaticUpdateNotice(
            readUpdateReminderPreferences(),
            result.update.latestVersion
        )) {
            updateNotice.value = result.update
        }
        return result
    } catch (error) {
        console.warn('[Updates] Update check failed:', error)
        return { status: 'unavailable', update: null }
    }
}

function applyUpdateReminderChoices(payload) {
    if (!payload?.remindTomorrow && !payload?.ignoreVersion) return
    const preferences = readUpdateReminderPreferences()
    if (payload.remindTomorrow) preferences.remindAfterDate = getLocalCalendarDate()
    if (payload.ignoreVersion && payload.version) preferences.ignoredVersion = payload.version
    saveUpdateReminderPreferences(preferences)
}

function handleUpdateDismiss(payload) {
    applyUpdateReminderChoices(payload)
    updateNotice.value = null
    updateNoticeOpener.value = null
}

async function handleUpdateOpenRelease(payload) {
    applyUpdateReminderChoices(payload)
    const releaseTag = updateNotice.value?.releaseTag
    updateNotice.value = null
    updateNoticeOpener.value = null
    if (releaseTag && window.electron?.openRelease) {
        try {
            await window.electron.openRelease(releaseTag)
        } catch (error) {
            console.error('[Updates] Failed to open release page:', error)
        }
    }
}

function handleManualUpdateCheck() {
    void checkForUpdates({ manual: true })
}

function handleManualUpdateAvailable(event) {
    const detail = event?.detail
    const update = detail?.update || detail
    if (update && typeof update.releaseTag === 'string') {
        updateNoticeOpener.value = detail?.opener instanceof HTMLElement && detail.opener.isConnected
            ? detail.opener
            : null
        updateNotice.value = update
    }
}

function handleNavigate(view, params) {
    if (!supportedViews.includes(view)) {
        const featureNames = {
            recent: '最近',
            favorites: '收藏',
            notifications: '通知'
        }
        toastMessage.value = `${featureNames[view] || view} 功能暂未开放`
        toastType.value = 'info'
        showToast.value = true
        return
    }

    const leavingTutorial = currentView.value === 'tutorial'
    if (leavingTutorial && view === 'home') view = tutorialOrigin
    currentView.value = view

    if (view === 'canvas' && params?.roomId) {
        currentRoomId.value = params.roomId
        saveCanvasSession({ serverUrl: apiService.getBaseUrl(), userId: getUserId() || '' }, params.roomId)
    } else if (view !== 'tutorial' && !leavingTutorial) {
        clearCanvasSession()
    }

    if (view === 'login' || view === 'home') {
        stopTokenRefresh()
    } else if (view === 'rooms' || view === 'recent' || view === 'favorites') {
        startTokenRefresh()
    }
}

function onStartupRevealed() {
    showTutorialPrompt.value = props.firstLaunch && currentView.value === 'home' && !retriedView
    void checkForUpdates()
}

onMounted(() => {
    applyStoredTheme()
    if (toastManagerRef.value) {
        setToastInstance(toastManagerRef.value)
    }
    startTokenRefresh()
    window.addEventListener('constella-check-updates', handleManualUpdateCheck)
    window.addEventListener('constella-update-available', handleManualUpdateAvailable)
    window.addEventListener('auth-expired', handleTokenExpired)
    if (window.__CONSTELLA_STARTUP__) window.__CONSTELLA_STARTUP__.whenRevealed(onStartupRevealed)
    else onStartupRevealed()
})

onUnmounted(() => {
    cancelPresentableCheck()
    stopTokenRefresh()
    window.removeEventListener('constella-check-updates', handleManualUpdateCheck)
    window.removeEventListener('constella-update-available', handleManualUpdateAvailable)
    window.removeEventListener('auth-expired', handleTokenExpired)
})
</script>

<style scoped>
.view-loading {
    width: 100%;
    height: 100%;
    display: grid;
    place-content: center;
    background: var(--bg-primary);
}
.slide-enter-active,
.slide-leave-active {
    transition: all 0.4s ease;
}

.slide-enter-from {
    opacity: 0;
    transform: translateX(30px);
}

.slide-leave-to {
    opacity: 0;
    transform: translateX(-30px);
}
</style>
