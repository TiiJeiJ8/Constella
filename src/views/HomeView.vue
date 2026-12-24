<template>
    <div class="home-view">

        <div class="control-buttons" :class="{ 'no-electron': !isElectron }">
            <button class="ctrl-btn github-btn" @click="openGithub" :title="t('home.footer.github')">
                <LogoGithubIcon />
            </button>
            <button
                class="ctrl-btn theme-btn"
                @click="toggleTheme"
                :title="isDark ? t('theme.light') : t('theme.dark')"
            >
                <SunnyIcon v-if="isDark" />
                <MoonIcon v-else />
            </button>
            <button class="ctrl-btn language-btn" @click="toggleLanguage" :title="t('language.switch')">
                <span class="lang-text">{{ currentLocale === 'zh-CN' ? '中' : 'EN' }}</span>
            </button>
            <button class="ctrl-btn info-btn" @click="showInfo" :title="t('home.footer.info')">
                <HelpCircleIcon />
            </button>
            <button ref="settingsButtonRef" class="ctrl-btn settings-btn" @click="openSettings" :title="t('settings.title')">
                <SettingIcon />
            </button>
        </div>

        <main class="main-content" >
            <Transition name="lang-fade" mode="out-in">
                <div :key="currentLocale" class="content-wrapper">
                    <div class="header-section">
                        <h1 class="title" style="user-select: none;">{{ t('home.title') }}</h1>
                        <p class="subtitle" style="user-select: none;">{{ t('home.subtitle') }}</p>
                    </div>

                    <div v-if="localBackendError" class="error-message local-backend-error" role="alert">
                        <div>
                            <strong>{{ t('home.localBackend.failed') }}</strong>
                            <p>{{ t('home.localBackend.detail') }}</p>
                        </div>
                        <div class="local-backend-actions">
                            <button type="button" :disabled="localBackendBusy" @click="retryLocalBackend">
                                {{ t('home.localBackend.retry') }}
                            </button>
                            <button type="button" :disabled="localBackendBusy" @click="resetLocalBackendSecret">
                                {{ t('home.localBackend.reset') }}
                            </button>
                        </div>
                    </div>

                    <div class="server-shell">
                        <div class="server-card">
                            <label class="input-label" for="home-server-url">{{ t('home.serverInput.label') }}</label>
                            <div class="input-group">
                                <input
                                    id="home-server-url"
                                    v-model="serverUrl"
                                    type="text"
                                    class="server-input"
                                    :class="{
                                        error: Boolean(connectionError),
                                        success: connectionSuccess,
                                        disabled: isConnecting
                                    }"
                                    :placeholder="t('home.serverInput.placeholder')"
                                    :disabled="isConnecting || connectionSuccess"
                                    @keyup.enter="connectToServer()"
                                />
                                <button
                                    class="connect-btn"
                                    :class="{ connecting: isConnecting, success: connectionSuccess }"
                                    @click="isConnecting ? cancelConnection() : connectToServer()"
                                    :disabled="connectionSuccess"
                                >
                                    <span v-if="isConnecting" class="loading-spinner"></span>
                                    {{
                                        isConnecting
                                            ? t('home.serverInput.cancel')
                                            : connectionSuccess
                                                ? t('home.serverInput.success')
                                                : t('home.serverInput.connect')
                                    }}
                                </button>
                            </div>

                            <Transition name="fade">
                                <div v-if="connectionError" class="error-message">
                                    {{ connectionError }}
                                </div>
                            </Transition>

                            <Transition name="fade">
                                <div v-if="connectionSuccess" class="success-message">
                                    {{ t('home.serverInput.success') }}
                                </div>
                            </Transition>
                        </div>

                        <div class="discovery-ribbon">
                            <div class="discovery-ribbon-header">
                                <div class="discovery-ribbon-title">
                                    <span class="discovery-label-group">
                                        <span class="discovery-label">{{ discoveryText.label }}</span>
                                        <button
                                            class="discovery-inline-icon"
                                            :title="discoveryText.hintTitle"
                                            :aria-label="discoveryText.hintTitle"
                                            type="button"
                                        >
                                            <HelpCircleIcon />
                                        </button>
                                    </span>
                                    <span class="discovery-summary">{{ discoveryCountText }}</span>
                                </div>

                                <button
                                    v-if="supportsLanDiscovery"
                                    class="discovery-icon-btn refresh-icon-btn"
                                    :disabled="isDiscovering || isConnecting || connectionSuccess"
                                    :title="isDiscovering ? discoveryText.searching : discoveryText.refresh"
                                    @click="refreshDiscoveredServers"
                                    type="button"
                                >
                                    <span v-if="isDiscovering" class="loading-spinner small"></span>
                                    <RefreshIcon v-else />
                                </button>
                            </div>

                            <Transition name="fade">
                                <div v-if="discoveryError" class="error-message compact-message">
                                    {{ discoveryError }}
                                </div>
                            </Transition>

                            <template v-if="supportsLanDiscovery && discoveredServers.length > 0">
                                <div class="discovery-lane">
                                    <button
                                        v-for="server in discoveredServers"
                                        :key="server.id"
                                        class="discovery-pill"
                                        :data-server-id="server.id"
                                        :class="{ active: normalizedInputUrl === server.url.replace(/\/$/, '') }"
                                        :aria-pressed="normalizedInputUrl === server.url.replace(/\/$/, '')"
                                        :aria-describedby="previewServer?.id === server.id ? previewPopupId : undefined"
                                        :disabled="isConnecting || connectionSuccess"
                                        @pointerenter="onPreviewPointerEnter(server, $event)"
                                        @pointerleave="onPreviewPointerLeave"
                                        @focus="onPreviewFocus(server, $event)"
                                        @blur="onPreviewBlur"
                                        @click="selectDiscoveredServer(server, $event)"
                                        @dblclick="connectDiscoveredServer(server)"
                                    >
                                        <span class="discovery-pill-name">{{ server.name }}</span>
                                        <span v-if="server.version" class="discovery-pill-version">{{ server.version }}</span>
                                    </button>
                                </div>
                            </template>

                            <div v-else class="discovery-empty">
                                {{ discoveryEmptyText }}
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </main>

        <ServerDiscoveryPopover
            :id="previewPopupId"
            :server="previewServer"
            :anchor="previewAnchor"
            :labels="discoveryText"
            @enter="onPreviewPopupEnter"
            @leave="onPreviewPopupLeave"
        />
        <SettingsPanel v-model="showSettings" retry-view="home" :opener="settingsButtonRef" />
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
    SettingIcon,
    MoonIcon,
    SunnyIcon,
    HelpCircleIcon,
    LogoGithubIcon,
    RefreshIcon
} from '@/components/icons'
import SettingsPanel from '../components/base/LazySettingsPanel.vue'
import ServerDiscoveryPopover from '../components/base/ServerDiscoveryPopover.vue'
import { useServerDiscoveryPreview } from '../composables/useServerDiscoveryPreview'
import { apiService } from '../services/api'
import { handleApiError } from '../utils/errorHandler'
import { getStoredTheme, setTheme } from '../utils/theme'
import { consumeLazySettingsRetry } from '../utils/lazyModuleRetry'
import type { DiscoveredServer } from '../utils/discoveredServer'
import type { BackendStatus } from '../types/startup'

interface DiscoveryText {
    refresh: string
    searching: string
    empty: string
    desktopOnly: string
    failed: string
    label: string
    countSuffix: string
    hintTitle: string
    address: string
    host: string
    instanceId: string
}

interface ElectronApi {
    getBackendStatus: () => Promise<BackendStatus>
    retryBackend: () => Promise<BackendStatus>
    resetBackendSecret: (locale: 'zh-CN' | 'en-US') => Promise<BackendStatus>
    onBackendStatus: (listener: (status: BackendStatus) => void) => () => void
    minimize: () => void
    toggleMaximize: () => void
    close: () => void
    openExternal: (url: string) => void
    discoverLanServers: (timeoutMs?: number) => Promise<DiscoveredServer[]>
}

const DISCOVERY_TIMEOUT_MS = 1800

const ZH_DISCOVERY_TEXT: DiscoveryText = {
    refresh: '刷新',
    searching: '正在搜索附近服务器...',
    empty: '暂未在当前局域网中发现可用的 Constella 服务器。',
    desktopOnly: '局域网自动发现仅在桌面端可用，你仍然可以手动输入服务器地址连接。',
    failed: '扫描局域网失败，请稍后重试。',
    label: '局域网发现',
    countSuffix: '台服务器',
    hintTitle: '悬停查看详情，单击填入，双击连接',
    address: '地址',
    host: '主机',
    instanceId: '实例 ID'
}

const EN_DISCOVERY_TEXT: DiscoveryText = {
    refresh: 'Refresh',
    searching: 'Searching nearby servers...',
    empty: 'No Constella servers were found on this local network yet.',
    desktopOnly: 'LAN auto-discovery is available in the desktop app. You can still connect manually here.',
    failed: 'Failed to scan the local network. Please try again.',
    label: 'LAN Discovery',
    countSuffix: 'servers',
    hintTitle: 'Hover for details, click to fill, double-click to connect',
    address: 'Address',
    host: 'Host',
    instanceId: 'Instance ID'
}

const { t, locale } = useI18n()
const emit = defineEmits<{
    (event: 'navigate', view: string): void
    (event: 'intro-finished'): void
}>()

let navigationTimer: number | null = null
let disposed = false
let discoveryRequest = 0
let connectionRequest = 0
let unsubscribeBackend: (() => void) | undefined
let localBackend: DiscoveredServer | null = null
let lanServers: DiscoveredServer[] = []
const serverUrl = ref('')
const isDark = ref(false)
const localBackendError = ref(false)
const localBackendBusy = ref(false)
const retrySettings = consumeLazySettingsRetry()
const showSettings = ref(false)
const settingsButtonRef = ref<HTMLButtonElement | null>(null)
const isConnecting = ref(false)
const connectionError = ref('')
const connectionSuccess = ref(false)
const discoveredServers = ref<DiscoveredServer[]>([])
const isDiscovering = ref(false)
const discoveryError = ref('')

const electronApi = (window as Window & { electron?: ElectronApi }).electron

const currentLocale = computed(() => locale.value)
const isElectron = computed(() => Boolean(electronApi))
const supportsLanDiscovery = computed(() => Boolean(electronApi?.discoverLanServers))
const normalizedInputUrl = computed(() => serverUrl.value.trim().replace(/\/$/, ''))
const discoveryText = computed<DiscoveryText>(() =>
    locale.value === 'zh-CN' ? ZH_DISCOVERY_TEXT : EN_DISCOVERY_TEXT
)
const discoveryEmptyText = computed(() => {
    if (!supportsLanDiscovery.value) return discoveryText.value.desktopOnly
    if (isDiscovering.value) return discoveryText.value.searching
    return discoveryText.value.empty
})
const discoveryCountText = computed(() => {
    if (!supportsLanDiscovery.value) return discoveryText.value.desktopOnly
    if (isDiscovering.value) return discoveryText.value.searching
    if (discoveredServers.value.length === 0) return discoveryText.value.empty

    return locale.value === 'zh-CN'
        ? `已发现 ${discoveredServers.value.length} ${discoveryText.value.countSuffix}`
        : `${discoveredServers.value.length} ${discoveryText.value.countSuffix} found`
})
const previewBlocked = computed(() =>
    isConnecting.value || connectionSuccess.value || isDiscovering.value || showSettings.value
)
const {
    popupId: previewPopupId,
    previewServer,
    previewAnchor,
    close: closeDiscoveryPreview,
    onPointerEnter: onPreviewPointerEnter,
    onPointerLeave: onPreviewPointerLeave,
    onFocus: onPreviewFocus,
    onBlur: onPreviewBlur,
    onClick: onPreviewClick,
    onPopupEnter: onPreviewPopupEnter,
    onPopupLeave: onPreviewPopupLeave
} = useServerDiscoveryPreview(discoveredServers, previewBlocked)

watch(locale, closeDiscoveryPreview)

onMounted(async () => {
    // Subscribe before taking the snapshot so a quick ready event cannot be missed.
    unsubscribeBackend = window.electron?.onBackendStatus?.(mergeBackend)
    void window.electron?.getBackendStatus?.().then(mergeBackend).catch(() => undefined)
    isDark.value = getStoredTheme() === 'dark'

    const savedServerUrl = localStorage.getItem('serverUrl')
    if (savedServerUrl) {
        serverUrl.value = savedServerUrl
    }

    if (supportsLanDiscovery.value) {
        void refreshDiscoveredServers()
    }
    if (retrySettings) {
        await nextTick()
        settingsButtonRef.value?.focus({ preventScroll: true })
        showSettings.value = true
    }
})

onUnmounted(() => {
    unsubscribeBackend?.()
    disposed = true
    discoveryRequest += 1
    connectionRequest += 1
    if (navigationTimer !== null) window.clearTimeout(navigationTimer)
    if (isConnecting.value) apiService.cancelRequest()
})

function mergeBackend(status: BackendStatus) {
    if (disposed) return
    localBackendError.value = status.phase === 'failed' && Boolean(status.code?.startsWith('JWT_'))
    if (status.phase !== 'ready' || !status.port) {
        localBackend = null
        updateDiscoveredServers()
        return
    }
    const instanceId = status.instanceId || `embedded-${status.generation}`
    localBackend = {
        id: instanceId, name: status.serverName || 'Constella', host: status.host || '127.0.0.1', port: status.port,
        url: `http://127.0.0.1:${status.port}`, apiPrefix: status.apiPrefix || '/api/v1', websocketPath: status.websocketPath || '/ws',
        instanceId, version: status.version || __APP_VERSION__.replace(/^v/, ''), addresses: ['127.0.0.1'], discoveredAt: new Date().toISOString()
    }
    updateDiscoveredServers()
}

async function retryLocalBackend() {
    if (!electronApi?.retryBackend || localBackendBusy.value) return
    localBackendBusy.value = true
    try { mergeBackend(await electronApi.retryBackend()) }
    finally { localBackendBusy.value = false }
}

async function resetLocalBackendSecret() {
    if (!electronApi?.resetBackendSecret || localBackendBusy.value) return
    localBackendBusy.value = true
    try { mergeBackend(await electronApi.resetBackendSecret(locale.value === 'en-US' ? 'en-US' : 'zh-CN')) }
    finally { localBackendBusy.value = false }
}

function updateDiscoveredServers() {
    if (!localBackend) {
        discoveredServers.value = lanServers
        return
    }
    const local = localBackend
    const matchesLocal = (server: DiscoveredServer) => server.instanceId === local.instanceId || server.url === local.url
    const aliases = lanServers.filter(matchesLocal)
    discoveredServers.value = [{
        ...local,
        addresses: [...new Set([...local.addresses, ...aliases.flatMap(server => server.addresses)])]
    }, ...lanServers.filter(server => !matchesLocal(server))]
}

function openSettings() {
    showSettings.value = true
}

function toggleLanguage() {
    const newLocale = locale.value === 'zh-CN' ? 'en-US' : 'zh-CN'
    locale.value = newLocale
    localStorage.setItem('locale', newLocale)
}

function toggleTheme() {
    closeDiscoveryPreview()
    isDark.value = !isDark.value
    setTheme(isDark.value ? 'dark' : 'light')
}

function openGithub() {
    closeDiscoveryPreview()
    const url = 'https://github.com/TiiJeiJ8/constella'

    if (electronApi?.openExternal) {
        electronApi.openExternal(url)
        return
    }

    window.open(url, '_blank')
}

async function refreshDiscoveredServers() {
    if (!electronApi?.discoverLanServers || isDiscovering.value || isConnecting.value || connectionSuccess.value) {
        return
    }

    closeDiscoveryPreview()
    const request = ++discoveryRequest
    discoveryError.value = ''
    isDiscovering.value = true

    try {
        const servers = await electronApi.discoverLanServers(DISCOVERY_TIMEOUT_MS)
        if (disposed || request !== discoveryRequest) return
        lanServers = servers
        updateDiscoveredServers()
    } catch (error) {
        if (disposed || request !== discoveryRequest) return
        console.error('Failed to discover LAN servers:', error)
        discoveryError.value = discoveryText.value.failed
        lanServers = []
        updateDiscoveredServers()
    } finally {
        if (!disposed && request === discoveryRequest) isDiscovering.value = false
    }
}

function selectDiscoveredServer(server: DiscoveredServer, event: MouseEvent) {
    if (isConnecting.value || connectionSuccess.value) return
    serverUrl.value = server.url
    onPreviewClick(server, event)
}

async function connectDiscoveredServer(server: DiscoveredServer) {
    if (isConnecting.value || connectionSuccess.value) return
    serverUrl.value = server.url
    await connectToServer(server.url)
}

async function connectToServer(targetUrl?: string) {
    if (disposed || isConnecting.value || connectionSuccess.value) return
    closeDiscoveryPreview()
    const rawInput = (targetUrl ?? serverUrl.value).trim()

    if (!rawInput) {
        connectionError.value = t('home.serverInput.errors.empty')
        return
    }

    connectionError.value = ''
    connectionSuccess.value = false
    isConnecting.value = true
    const request = ++connectionRequest

    try {
        let normalizedUrl = rawInput

        if (!normalizedUrl.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//)) {
            const protocol = window.location?.protocol || 'http:'
            normalizedUrl = `${protocol}//${normalizedUrl.replace(/^\/+/, '')}`
        }

        try {
            normalizedUrl = new URL(normalizedUrl).origin
        } catch {
            connectionError.value = t('home.serverInput.errors.invalid')
            return
        }

        const result = await apiService.healthCheck(normalizedUrl)
        if (disposed || request !== connectionRequest) return

        if (result.success) {
            connectionSuccess.value = true
            serverUrl.value = normalizedUrl
            apiService.setBaseUrl(normalizedUrl)
            localStorage.setItem('serverUrl', normalizedUrl)

            navigationTimer = window.setTimeout(() => {
                if (disposed || request !== connectionRequest) return
                navigationTimer = null
                connectionSuccess.value = false
                closeDiscoveryPreview()
                emit('navigate', 'login')
            }, 1500)
            return
        }

        if (result.errorCode) {
            connectionError.value = handleApiError(result)
        } else if (result.message?.includes('timeout') || result.message?.includes('Timeout')) {
            connectionError.value = t('home.serverInput.errors.timeout')
        } else if (
            result.message?.includes('reach') ||
            result.message?.includes('fetch') ||
            result.message?.includes('NetworkError')
        ) {
            connectionError.value = t('home.serverInput.errors.unreachable')
        } else if (result.message?.includes('cancelled')) {
            connectionError.value = t('home.serverInput.errors.cancelled')
        } else {
            connectionError.value = result.message || t('home.serverInput.errors.unknown')
        }
    } catch (error) {
        if (disposed || request !== connectionRequest) return
        console.error('Connection error:', error)
        connectionError.value =
            error instanceof Error ? error.message : t('home.serverInput.errors.unknown')
    } finally {
        if (!disposed && request === connectionRequest) isConnecting.value = false
    }
}

function cancelConnection() {
    connectionRequest += 1
    apiService.cancelRequest()
    isConnecting.value = false
    connectionError.value = t('home.serverInput.errors.cancelled')
}

function showInfo() {
    closeDiscoveryPreview()
    emit('navigate', 'about')
}
</script>

<style scoped src="./HomeView.css"></style>
