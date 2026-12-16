<template>
    <div ref="workspaceRef" class="room-workspace-view">

        <SettingsPanel v-model="showSettings" :retry-view="subview" :opener="settingsOpener" />
        <PluginPanel v-model="showPlugins" />

        <ConfirmDialog
            v-model="showLogoutDialog"
            :title="t('dock.logoutConfirm.title')"
            :message="`${t('dock.logoutConfirm.message')} ${aiExitImpact}`"
            :confirm-text="t('dock.logoutConfirm.confirm')"
            type="danger"
            @confirm="confirmLogout"
        />

        <ConfirmDialog
            v-model="showDisconnectDialog"
            :title="t('dock.disconnectConfirm.title')"
            :message="`${t('dock.disconnectConfirm.message')} ${aiExitImpact}`"
            :confirm-text="t('dock.disconnectConfirm.confirm')"
            type="danger"
            @confirm="confirmDisconnect"
        />

        <div class="topbar-container">
            <TopBar
                :mode="topbarMode"
                :title="topbarTitle"
                :search-value="searchQuery"
                :active-tab="roomsTab"
                @createRoom="handleCreateRoom"
                @directJoin="handleDirectJoin"
                @search="handleSearch"
                @tabChange="handleTabChange"
            />
        </div>

        <div class="content-shell">
            <Transition name="room-content" mode="out-in">
                <component
                    :is="currentSubviewComponent"
                    :key="subview"
                    :search-query="searchQuery"
                    :active-tab="roomsTab"
                    :create-room-signal="createRoomSignal"
                    :direct-join-signal="directJoinSignal"
                    @navigate="handleNavigate"
                />
            </Transition>
        </div>

        <div class="dock-container">
            <Dock
                :current-view="subview"
                @navigate="handleNavigate"
                @openSettings="showSettings = true"
                @openPlugins="showPlugins = true"
                @logout="handleLogout"
                @disconnect="handleDisconnect"
            />
        </div>
    </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Dock from '@/components/base/Dock.vue'
import TopBar from '@/components/base/TopBar.vue'
import SettingsPanel from '@/components/base/LazySettingsPanel.vue'
import PluginPanel from '@/components/plugins/PluginPanel.vue'
import ConfirmDialog from '@/components/base/ConfirmDialog.vue'
import RoomsView from '@/views/RoomsView.vue'
import RecentView from '@/views/RecentView.vue'
import FavoritesView from '@/views/FavoritesView.vue'
import { clearAuthStorage } from '@/utils/storage'
import { imageCacheService } from '@/services/imageCache'
import { consumeLazySettingsRetry } from '@/utils/lazyModuleRetry'

const { t, locale } = useI18n()
const aiExitImpact = computed(() => locale.value === 'zh-CN'
    ? '本客户端所有房间的 AI 生成都会停止，未采纳的草稿和待核对进度会丢失。待核对的结果可能已写入画布。已保存的 AI 配置、个人模板和画布节点会保留。'
    : 'AI generation in all rooms on this client will stop. Unadopted drafts and verification progress will be lost. Results awaiting verification may already exist on the canvas. Saved AI settings, personal templates and canvas nodes will remain.')

const props = defineProps({
    subview: {
        type: String,
        required: true
    }
})

const emit = defineEmits(['navigate'])

const retrySettings = consumeLazySettingsRetry()
const showSettings = ref(false)
const workspaceRef = ref(null)
const settingsOpener = shallowRef(null)
const showPlugins = ref(false)
const showLogoutDialog = ref(false)
const showDisconnectDialog = ref(false)
const searchQuery = ref('')
const roomsTab = ref('all')
const createRoomSignal = ref(0)
const directJoinSignal = ref(0)

onMounted(async () => {
    await nextTick()
    settingsOpener.value = workspaceRef.value?.querySelector('.dock .settings-btn') || null
    if (retrySettings) {
        settingsOpener.value?.focus({ preventScroll: true })
        showSettings.value = true
    }
})

const currentSubviewComponent = computed(() => {
    if (props.subview === 'recent') return RecentView
    if (props.subview === 'favorites') return FavoritesView
    return RoomsView
})

const topbarMode = computed(() => {
    if (props.subview === 'recent') return 'recent'
    if (props.subview === 'favorites') return 'favorites'
    return 'rooms'
})

const topbarTitle = computed(() => {
    if (props.subview === 'recent') return t('recent.title')
    if (props.subview === 'favorites') return t('favorites.title')
    return ''
})

watch(() => props.subview, nextSubview => {
    searchQuery.value = ''
    if (nextSubview !== 'rooms') {
        roomsTab.value = 'all'
    }
})

function handleNavigate(view, params) {
    emit('navigate', view, params)
}

function handleSearch(value) {
    searchQuery.value = value
}

function handleTabChange(tab) {
    roomsTab.value = tab
}

function handleCreateRoom() {
    if (props.subview !== 'rooms') return
    createRoomSignal.value += 1
}

function handleDirectJoin() {
    if (props.subview !== 'rooms') return
    directJoinSignal.value += 1
}

function handleLogout() {
    showLogoutDialog.value = true
}

function handleDisconnect() {
    showDisconnectDialog.value = true
}

function confirmLogout() {
    void imageCacheService.clearCurrentUser().catch(() => undefined)
    clearAuthStorage()
    emit('navigate', 'login')
}

function confirmDisconnect() {
    void imageCacheService.clearCurrentUser().catch(() => undefined)
    localStorage.removeItem('serverUrl')
    clearAuthStorage()
    emit('navigate', 'home')
}
</script>

<style scoped>
.room-workspace-view {
    width: 100%;
    height: 100%;
    background: var(--bg-primary);
    position: relative;
    overflow: hidden;
    transition:
        background-color 0.3s ease,
        color 0.3s ease;
}

.topbar-container {
    position: fixed;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 99;
}

.content-shell {
    position: absolute;
    top: 88px;
    left: 16px;
    right: 16px;
    bottom: 96px;
    overflow: hidden;
}

.dock-container {
    position: fixed;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 100;
}

.room-content-enter-active,
.room-content-leave-active {
    transition: opacity 0.24s ease;
}

.room-content-enter-from {
    opacity: 0;
}

.room-content-leave-to {
    opacity: 0;
}

@media (max-width: 768px) {
    .content-shell {
        top: 80px;
        bottom: 88px;
    }
}
</style>
