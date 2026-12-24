<template>
    <div class="canvas-topbar">
        <div class="topbar-section topbar-left">
            <button class="circular-btn exit-btn" :title="t(tutorial ? 'canvas.tutorial.exit' : 'canvas.topBar.exitRoom')" @click="$emit('exit')">
                <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M10.25 6.75L5 12l5.25 5.25" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" />
                    <path d="M19 12H5.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9" />
                </svg>
            </button>

            <div class="room-info-card" :class="{ 'tutorial-info': tutorial }">
                <div class="room-title-row">
                    <h1 class="room-title">{{ roomName }}</h1>
                    <span v-if="roleBadgeLabel" class="role-badge" :class="roleBadgeClass">{{ roleBadgeLabel }}</span>
                    <button v-if="!tutorial" class="permission-trigger" :title="permissionTooltip" type="button">
                        <svg class="permission-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8" />
                            <path d="M12 10v6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8" />
                            <circle cx="12" cy="7.5" r="1" fill="currentColor" />
                        </svg>
                    </button>
                </div>

                <div class="room-meta-row">
                    <span v-if="tutorial" class="tutorial-notice">{{ t('canvas.tutorial.temporary') }}</span>
                    <div v-else class="sync-status" :class="connectionStatus" role="status">
                        <span class="status-dot"></span>
                        <span class="status-text">{{ t(`canvas.statusBar.${connectionStatus}`) }}</span>
                    </div>
                </div>
            </div>
            <div class="workspace-mode-switch" role="group" :aria-label="t('mindmap.modeSwitch')">
                <button
                    type="button"
                    class="workspace-mode-option"
                    :class="{ active: workspaceMode === 'canvas' }"
                    :aria-pressed="workspaceMode === 'canvas'"
                    @click="$emit('workspace-mode-change', 'canvas')"
                >{{ t('mindmap.modeCanvas') }}</button>
                <button
                    type="button"
                    class="workspace-mode-option"
                    :class="{ active: workspaceMode === 'mindmap' }"
                    :aria-pressed="workspaceMode === 'mindmap'"
                    @click="$emit('workspace-mode-change', 'mindmap')"
                >{{ t('mindmap.modeMindmap') }}</button>
            </div>
            <TodoPanel v-if="!tutorial" :members="currentUsers" :room-id="roomId" />
        </div>

        <div v-if="!tutorial" class="topbar-section topbar-right">
            <div class="menu-group">
                <Transition name="slide-fade">
                    <div v-if="isMenuExpanded" class="menu-buttons">
                        <button class="circular-btn menu-item" :title="languageToggleTitle" @click="toggleLanguage">
                            <span class="lang-icon">{{ locale === 'zh-CN' ? '中' : 'EN' }}</span>
                        </button>
                        <button class="circular-btn menu-item" :title="themeToggleTitle" @click="toggleTheme">
                            <svg v-if="isDarkTheme" class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M12 3.5v2.2M12 18.3v2.2M20.5 12h-2.2M5.7 12H3.5M17.66 6.34l-1.55 1.55M7.89 16.11l-1.55 1.55M17.66 17.66l-1.55-1.55M7.89 7.89L6.34 6.34" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8" />
                                <circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8" />
                            </svg>
                            <svg v-else class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M18.5 14.75A7.25 7.25 0 0 1 9.25 5.5a7.75 7.75 0 1 0 9.25 9.25Z" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.8" />
                            </svg>
                        </button>
                        <button
                            v-if="canManageRoom"
                            class="circular-btn menu-item"
                            :title="roomSettingsTitle"
                            @click="openRoomSettings"
                        >
                            <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M12 4.75 5.75 7.5v4.42c0 4 2.72 7.7 6.25 8.83 3.53-1.13 6.25-4.83 6.25-8.83V7.5L12 4.75Z" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.6" />
                                <path d="M12 9.25v5.5M9.25 12h5.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.6" />
                            </svg>
                        </button>
                        <button class="circular-btn menu-item" :title="t('settings.title')" @click="openSettings">
                            <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M10.1 3.7h3.8l.55 2.08c.3.09.59.21.87.36l1.97-.92 2.68 2.68-.92 1.97c.15.28.27.57.36.87l2.08.55v3.8l-2.08.55c-.09.3-.21.59-.36.87l.92 1.97-2.68 2.68-1.97-.92c-.28.15-.57.27-.87.36l-.55 2.08h-3.8l-.55-2.08a6.3 6.3 0 0 1-.87-.36l-1.97.92-2.68-2.68.92-1.97a6.3 6.3 0 0 1-.36-.87l-2.08-.55v-3.8l2.08-.55c.09-.3.21-.59.36-.87l-.92-1.97 2.68-2.68 1.97.92c.28-.15.57-.27.87-.36L10.1 3.7Z" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.45" />
                                <circle cx="12" cy="12" r="2.7" fill="none" stroke="currentColor" stroke-width="1.8" />
                            </svg>
                        </button>
                    </div>
                </Transition>

                <button ref="menuToggleRef" class="circular-btn menu-toggle" :class="{ active: isMenuExpanded }" :title="menuToggleTitle" :aria-expanded="isMenuExpanded" @click="toggleMenu">
                    <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M5 6h14M5 12h14M5 18h14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9" />
                    </svg>
                </button>

                <button class="circular-btn action-btn" :class="{ disabled: !canManageSnapshots }" :disabled="!canManageSnapshots" :title="t('canvas.topBar.snapshot')" @click="$emit('create-snapshot')">
                    <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M7 4.75h7l3 3v11.5H7A2.25 2.25 0 0 1 4.75 17V7A2.25 2.25 0 0 1 7 4.75Z" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7" />
                        <path d="M14 4.75V8h3" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7" />
                        <path d="M8.75 13.25h6.5M8.75 16h4.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7" />
                    </svg>
                </button>

                <button class="circular-btn action-btn" :class="{ disabled: !canEditCanvas }" :disabled="!canEditCanvas" :title="t('canvas.topBar.import')" @click="triggerImport">
                    <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 4.5v9.5M8.5 10.5 12 14l3.5-3.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" />
                        <path d="M5.5 17.5h13" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9" />
                    </svg>
                </button>

                <input ref="fileInputRef" type="file" accept=".json,.constella" style="display: none" @change="handleFileImport" />

                <div class="export-dropdown">
                    <button class="circular-btn action-btn" :title="t('canvas.topBar.export')" @click="toggleExportMenu">
                        <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 19.5V10M8.5 13.5 12 10l3.5 3.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" />
                            <path d="M5.5 6.5h13" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9" />
                        </svg>
                    </button>

                    <Transition name="fade">
                        <div v-if="isExportMenuOpen" class="export-menu">
                            <button class="export-option" @click="exportAsJSON">
                                <svg class="option-icon" viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M9.5 6.5 6 12l3.5 5.5M14.5 6.5 18 12l-3.5 5.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" />
                                </svg>
                                <span class="option-text">{{ t('canvas.topBar.exportJSON') }}</span>
                            </button>
                            <div class="export-divider"></div>
                            <button class="export-option" @click="exportAsPNG">
                                <svg class="option-icon" viewBox="0 0 24 24" aria-hidden="true">
                                    <rect x="4.75" y="5.5" width="14.5" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7" />
                                    <circle cx="9" cy="10" r="1.2" fill="currentColor" />
                                    <path d="m8 16 3.2-3.2L14 15l1.8-1.8L17 14.4" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" />
                                </svg>
                                <span class="option-text">{{ t('canvas.topBar.exportPNG') }}</span>
                            </button>
                            <button class="export-option" @click="exportAsSVG">
                                <svg class="option-icon" viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M7 16.5 12 7.5l5 9" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" />
                                    <path d="M9.5 13h5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7" />
                                </svg>
                                <span class="option-text">{{ t('canvas.topBar.exportSVG') }}</span>
                            </button>
                        </div>
                    </Transition>
                </div>

                <button class="circular-btn action-btn members-btn" :title="t('canvas.topBar.members')" @click="$emit('members-click')">
                    <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <circle cx="9" cy="9" r="2.5" fill="none" stroke="currentColor" stroke-width="1.7" />
                        <circle cx="16.5" cy="10.5" r="2" fill="none" stroke="currentColor" stroke-width="1.5" />
                        <path d="M4.75 18.25a4.75 4.75 0 0 1 8.5 0M13.25 18.25a3.6 3.6 0 0 1 6 0" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7" />
                    </svg>
                    <span v-if="showPresence" class="badge">{{ onlineCount }}</span>
                </button>
            </div>
        </div>

        <SettingsPanel v-model="isSettingsPanelOpen" retry-view="canvas" :opener="menuToggleRef" :initial-category="settingsInitialCategory" />
    </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import SettingsPanel from '@/components/base/LazySettingsPanel.vue'
import TodoPanel from './TodoPanel.vue'
import { getStoredTheme, setTheme } from '@/utils/theme'
import { consumeLazySettingsRetry } from '@/utils/lazyModuleRetry'

const ZH = 'zh-CN'
const { t, locale } = useI18n()

const props = defineProps({
    roomId: { type: String, required: true },
    tutorial: Boolean,
    roomName: { type: String, default: 'Untitled Room' },
    roomRole: { type: String, default: '' },
    isSyncing: { type: Boolean, default: false },
    isOffline: { type: Boolean, default: false },
    onlineCount: { type: Number, default: 1 },
    currentUsers: { type: Array, default: () => [] },
    showPresence: { type: Boolean, default: true },
    canEditCanvas: { type: Boolean, default: true },
    canManageSnapshots: { type: Boolean, default: true },
    canManageRoom: { type: Boolean, default: false },
    workspaceMode: { type: String, default: 'canvas' }
})

const emit = defineEmits(['exit', 'export', 'import', 'create-snapshot', 'members-click', 'room-settings-click', 'workspace-mode-change'])

const isMenuExpanded = ref(false)
const retrySettings = consumeLazySettingsRetry()
const isSettingsPanelOpen = ref(false)
const settingsInitialCategory = ref('')
const menuToggleRef = ref(null)
const isExportMenuOpen = ref(false)
const fileInputRef = ref(null)
const isDarkTheme = ref(false)

const connectionStatus = computed(() => {
    if (props.isOffline) return 'offline'
    return props.isSyncing ? 'syncing' : 'synced'
})
const isZh = computed(() => locale.value === ZH)
const languageToggleTitle = computed(() => (isZh.value ? 'Switch to English' : '\u5207\u6362\u5230\u4e2d\u6587'))
const themeToggleTitle = computed(() => (isZh.value ? '\u5207\u6362\u6df1\u6d45\u8272\u4e3b\u9898' : 'Toggle theme'))
const roomSettingsTitle = computed(() => (isZh.value ? '\u623f\u95f4\u8bbe\u7f6e' : 'Room settings'))
const menuToggleTitle = computed(() => (isMenuExpanded.value
    ? (isZh.value ? '\u6536\u8d77\u83dc\u5355' : 'Collapse menu')
    : (isZh.value ? '\u5c55\u5f00\u83dc\u5355' : 'Expand menu')))

const roleBadgeLabel = computed(() => {
    if (!props.roomRole) return ''

    const labels = isZh.value
        ? {
            owner: '\u6240\u6709\u8005',
            admin: '\u7ba1\u7406\u5458',
            editor: '\u53ef\u7f16\u8f91',
            member: '\u53ef\u7f16\u8f91',
            viewer: '\u53ea\u8bfb'
        }
        : {
            owner: 'Owner',
            admin: 'Admin',
            editor: 'Editor',
            member: 'Editor',
            viewer: 'Read only'
        }

    return labels[props.roomRole] || props.roomRole
})

const roleBadgeClass = computed(() => {
    if (props.roomRole === 'owner') return 'role-owner'
    if (props.roomRole === 'admin') return 'role-admin'
    if (props.roomRole === 'viewer') return 'role-viewer'
    return 'role-member'
})

const permissionTooltip = computed(() => {
    if (!props.canEditCanvas) {
        return isZh.value
            ? '\u5f53\u524d\u4e3a\u53ea\u8bfb\u6a21\u5f0f\uff0c\u53ef\u67e5\u770b\u548c\u534f\u4f5c\u611f\u77e5\uff0c\u4f46\u4e0d\u53ef\u4fee\u6539\u5185\u5bb9'
            : 'Read-only mode: you can browse and use presence, but cannot modify content.'
    }

    if (props.canManageSnapshots) {
        return isZh.value
            ? '\u5f53\u524d\u53ef\u7f16\u8f91\u753b\u5e03\uff0c\u5e76\u53ef\u521b\u5efa\u3001\u6062\u590d\u4e0e\u7ba1\u7406\u5feb\u7167'
            : 'Editable mode: you can edit the canvas and manage snapshots.'
    }

    return isZh.value
        ? '\u5f53\u524d\u53ef\u7f16\u8f91\u753b\u5e03\uff0c\u4f46\u4e0d\u53ef\u7ba1\u7406\u5feb\u7167'
        : 'Editable mode: you can edit the canvas, but snapshot management is disabled.'
})

function toggleMenu() {
    isMenuExpanded.value = !isMenuExpanded.value
}

function toggleExportMenu() {
    isExportMenuOpen.value = !isExportMenuOpen.value
}

function closeExportMenu() {
    isExportMenuOpen.value = false
}

function exportAsPNG() {
    emit('export', { format: 'png' })
    closeExportMenu()
}

function exportAsSVG() {
    emit('export', { format: 'svg' })
    closeExportMenu()
}

function exportAsJSON() {
    emit('export', { format: 'json' })
    closeExportMenu()
}

function triggerImport() {
    if (props.canEditCanvas) {
        fileInputRef.value?.click()
    }
}

function handleFileImport(event) {
    const input = event.target
    const file = input?.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = loadEvent => {
        try {
            const content = loadEvent.target?.result
            if (typeof content === 'string') {
                emit('import', JSON.parse(content))
            }
        } catch (error) {
            console.error('Failed to parse import file:', error)
            alert(t('canvas.topBar.importError'))
        }
    }
    reader.readAsText(file)
    input.value = ''
}

function handleClickOutside(event) {
    const target = event.target
    if (isExportMenuOpen.value && target instanceof Element && !target.closest('.export-dropdown')) {
        closeExportMenu()
    }
}

function toggleLanguage() {
    locale.value = locale.value === ZH ? 'en-US' : ZH
    localStorage.setItem('locale', locale.value)
}

function toggleTheme() {
    const nextTheme = isDarkTheme.value ? 'light' : 'dark'
    setTheme(nextTheme)
    isDarkTheme.value = nextTheme === 'dark'
}

function openSettings() {
    settingsInitialCategory.value = ''
    isSettingsPanelOpen.value = true
    isMenuExpanded.value = false
}
function openAiSettings() {
    settingsInitialCategory.value = 'ai'
    isSettingsPanelOpen.value = true
    isMenuExpanded.value = false
}

function openRoomSettings() {
    emit('room-settings-click')
    isMenuExpanded.value = false
}

onMounted(async () => {
    const theme = document.documentElement.getAttribute('data-theme') || getStoredTheme()
    isDarkTheme.value = theme === 'dark'
    document.addEventListener('click', handleClickOutside)
    window.addEventListener('constella-open-ai-settings', openAiSettings)
    if (retrySettings) {
        await nextTick()
        menuToggleRef.value?.focus({ preventScroll: true })
        isSettingsPanelOpen.value = true
    }
})

onUnmounted(() => {
    document.removeEventListener('click', handleClickOutside)
    window.removeEventListener('constella-open-ai-settings', openAiSettings)
})
</script>

<style scoped>
.canvas-topbar {
    position: absolute;
    top: 14px;
    left: 14px;
    right: 14px;
    height: 58px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    pointer-events: none;
    z-index: 100;
    transition: all 0.3s ease;
}
.topbar-section {
    display: flex;
    align-items: center;
    gap: 10px;
    pointer-events: auto;
}
.topbar-left {
    gap: 12px;
}
.workspace-mode-switch {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border: 1px solid var(--border-color);
    border-radius: 14px;
    background: var(--canvas-toolbar-bg);
    box-shadow: var(--shadow-sm);
    backdrop-filter: blur(16px);
}
.workspace-mode-option {
    min-height: 32px;
    padding: 0 11px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition:
        background-color 0.18s ease,
        color 0.18s ease;
}
.workspace-mode-option:hover {
    background: var(--control-hover-bg);
    color: var(--text-primary);
}
.workspace-mode-option.active {
    background: var(--color-primary);
    color: #fff;
}
.workspace-mode-option:focus-visible {
    outline: 2px solid var(--accent-primary);
    outline-offset: 2px;
}
.topbar-right {
    user-select: none;
}
.circular-btn {
    position: relative;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--canvas-toolbar-bg);
    backdrop-filter: blur(20px);
    border: 1px solid var(--border-color);
    color: var(--text-primary);
    transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
    box-shadow: var(--shadow-sm);
}
.circular-btn:hover {
    transform: translateY(-1px);
    box-shadow: var(--shadow-md);
    background: var(--bg-primary);
    border-color: var(--color-primary);
}
.circular-btn:active {
    transform: translateY(0);
}
.circular-btn.disabled,
.circular-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    transform: none;
}
.circular-btn.disabled:hover,
.circular-btn:disabled:hover {
    background: var(--canvas-toolbar-bg);
    border-color: var(--border-color);
    box-shadow: var(--shadow-sm);
    transform: none;
}
.btn-icon {
    width: 18px;
    height: 18px;
    display: block;
}
.lang-icon {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0;
    line-height: 1;
}
.action-btn {
    width: 40px;
    height: 40px;
}
.room-info-card {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 176px;
    max-width: min(288px, 29vw);
    padding: 6px 10px;
    background: var(--canvas-toolbar-bg);
    backdrop-filter: blur(20px);
    border: 1px solid var(--border-color);
    border-radius: 16px;
    box-shadow: var(--shadow-sm);
    transition: all 0.25s ease;
}
.room-info-card:hover {
    box-shadow: var(--shadow-md);
}
.room-info-card.tutorial-info {
    min-width: 0;
    max-width: none;
}
.tutorial-notice {
    font-size: 11px;
    color: var(--text-secondary);
}
.room-title-row {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
}
.room-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.role-badge {
    flex-shrink: 0;
    padding: 2px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.01em;
}
.permission-trigger {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    background: transparent;
    border: none;
    color: var(--text-tertiary);
    cursor: help;
}
.permission-trigger:hover {
    color: var(--color-primary);
}
.permission-icon {
    width: 14px;
    height: 14px;
    display: block;
}
.role-owner {
    background: rgba(245, 158, 11, 0.16);
    color: #b45309;
}
.role-admin {
    background: rgba(59, 130, 246, 0.14);
    color: #1d4ed8;
}
.role-member {
    background: rgba(16, 185, 129, 0.14);
    color: #047857;
}
.role-viewer {
    background: rgba(107, 114, 128, 0.16);
    color: #4b5563;
}
html[data-theme='dark'] .role-owner {
    color: #fbbf24;
}
html[data-theme='dark'] .role-admin {
    color: #93c5fd;
}
html[data-theme='dark'] .role-member {
    color: #6ee7b7;
}
html[data-theme='dark'] .role-viewer {
    color: #d1d5db;
}
.room-meta-row {
    display: flex;
    align-items: center;
}
.sync-status {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 10px;
    color: var(--text-secondary);
}
.status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--status-success);
    transition: all 0.3s ease;
}
.sync-status.offline .status-dot {
    background: var(--status-error);
}
.sync-status.syncing .status-dot {
    background: var(--accent-primary);
    animation: pulse-dot 1.5s ease-in-out infinite;
}
@keyframes pulse-dot {
    0%,
    100% {
        opacity: 1;
    }
    50% {
        opacity: 0.5;
    }
}
.badge {
    position: absolute;
    top: 1px;
    right: 1px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--color-primary);
    color: #fff;
    font-size: 9px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
    pointer-events: none;
}
.menu-group {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
}
.menu-buttons {
    display: flex;
    align-items: center;
    gap: 8px;
}
.menu-toggle {
    position: relative;
    z-index: 2;
}
.menu-toggle.active .btn-icon {
    transform: rotate(90deg);
}
.menu-toggle .btn-icon {
    transition: transform 140ms ease-out;
}
.slide-fade-enter-active,
.slide-fade-leave-active {
    transition:
        opacity 140ms ease-out,
        transform 140ms ease-out;
}
.slide-fade-enter-from,
.slide-fade-leave-to {
    transform: translateX(8px);
    opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
    .menu-toggle .btn-icon,
    .slide-fade-enter-active,
    .slide-fade-leave-active {
        transition: none;
    }
}
.export-dropdown {
    position: relative;
}
.export-menu {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    min-width: 148px;
    background: var(--canvas-toolbar-bg);
    backdrop-filter: blur(20px);
    border: 1px solid var(--border-color);
    border-radius: 12px;
    padding: 8px;
    box-shadow: var(--shadow-lg);
    z-index: 1000;
}
.export-option {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 10px 12px;
    background: transparent;
    border: none;
    border-radius: 8px;
    color: var(--text-primary);
    font-size: 13px;
    cursor: pointer;
    transition: all 0.2s;
}
.export-option:hover {
    background: var(--bg-tertiary);
}
.export-divider {
    height: 1px;
    background: var(--border-color);
    margin: 4px 0;
}
.option-icon {
    width: 16px;
    height: 16px;
    display: block;
    flex-shrink: 0;
}
.option-text {
    flex: 1;
    text-align: left;
}
.fade-enter-active,
.fade-leave-active {
    transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
    opacity: 0;
}
@media (max-width: 768px) {
    .canvas-topbar {
        top: 10px;
        left: 10px;
        right: 10px;
        height: 52px;
    }
    .topbar-section {
        gap: 8px;
    }
    .circular-btn,
    .action-btn {
        width: 38px;
        height: 38px;
    }
    .btn-icon {
        width: 17px;
        height: 17px;
    }
    .room-info-card {
        min-width: 0;
        max-width: calc(100vw - 300px);
        padding: 6px 10px;
        border-radius: 16px;
    }
    .workspace-mode-switch {
        gap: 1px;
        padding: 2px;
    }
    .workspace-mode-option {
        min-height: 30px;
        padding: 0 7px;
        font-size: 11px;
    }
    .room-title-row {
        gap: 5px;
    }
    .room-title {
        font-size: 13px;
    }
    .role-badge {
        padding: 2px 6px;
    }
    .sync-status:not(.offline) {
        display: none;
    }
    .menu-group,
    .menu-buttons {
        gap: 6px;
    }
}
@media (max-width: 540px) {
    .canvas-topbar {
        right: 8px;
        left: 8px;
    }
    .topbar-left {
        gap: 5px;
    }
    .room-info-card {
        max-width: calc(100vw - 252px);
        padding: 5px 7px;
    }
    .workspace-mode-option {
        padding: 0 5px;
        font-size: 10px;
    }
}
</style>
