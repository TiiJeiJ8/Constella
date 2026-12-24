<template>
    <Teleport to="body">
        <Transition name="settings-window" @after-leave="restoreOpenerFocus">
            <div v-if="isOpen" class="settings-overlay" @click.self="handleOverlayClick">
                <section
                    ref="settingsDialogRef"
                    class="settings-panel"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="settings-dialog-title"
                    tabindex="-1"
                >
                <!-- 顶部标题栏 -->
                <div class="settings-header">
                    <div class="settings-heading">
                        <h2 id="settings-dialog-title" class="settings-title">{{ t('settings.title') }}</h2>
                        <span class="settings-active-category">{{ getCategoryLabel(activeCategory) }}</span>
                    </div>
                    <button class="close-btn" @click="closePanel" :title="t('settings.close')">
                        <CloseIcon />
                    </button>
                </div>

                <div class="settings-content">
                    <!-- 左侧分类导航 -->
                    <nav class="settings-nav" :aria-label="t('settings.title')" @keydown="handleCategoryKeydown">
                        <button
                            v-for="category in categories"
                            :key="category.key"
                            :ref="element => setCategoryButtonRef(category.key, element)"
                            class="nav-item"
                            :class="{ active: activeCategory === category.key }"
                            type="button"
                            :aria-current="activeCategory === category.key ? 'page' : undefined"
                            :aria-controls="`settings-section-${category.key}`"
                            @click="activeCategory = category.key"
                        >
                            <component :is="category.icon" class="nav-icon" />
                            <span class="nav-text">{{ getCategoryLabel(category.key) }}</span>
                        </button>
                    </nav>

                    <!-- 右侧设置项 -->
                    <div id="settings-main-content" class="settings-main" tabindex="-1">
                        <!-- 账户设置 -->
                        <div id="settings-section-account" v-show="activeCategory === 'account'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.account.title') }}</h3>

                            <!-- 头像 -->
                            <div class="setting-item avatar-item">
                                <label class="setting-label">{{ t('settings.account.avatar') }}</label>
                                <div class="avatar-controls">
                                    <div class="avatar-preview">
                                        <img v-if="activeCategory === 'account'" :src="settingsData.avatar" :alt="settingsData.userId" />
                                    </div>
                                    <button class="change-avatar-btn" @click="changeAvatar">
                                        {{ t('settings.account.changeAvatar') }}
                                    </button>
                                </div>
                            </div>

                            <!-- 用户 ID -->
                            <div class="setting-item userid-item">
                                <div class="label-with-help">
                                    <label class="setting-label">{{ t('settings.account.userId') }}</label>
                                    <div class="help-icon-wrapper" :title="userIdHelpTitle">
                                        <HelpCircleIcon class="help-icon" />
                                    </div>
                                </div>
                                <div class="input-with-button">
                                    <input
                                        v-model="settingsData.userId"
                                        type="text"
                                        class="setting-input"
                                        :class="{ 'error': userIdError }"
                                        :placeholder="t('settings.account.userIdPlaceholder')"
                                        @blur="checkUserId"
                                    />
                                    <button class="icon-btn" @click="regenerateUserId" :title="t('settings.account.regenerateId')">
                                        <RefreshIcon />
                                    </button>
                                </div>
                                <div v-if="userIdError" class="error-text">{{ userIdError }}</div>
                            </div>

                            <!-- 姓名 -->
                            <div class="setting-item name-group">
                                <label class="setting-label">{{ t('settings.account.name') }}</label>
                                <div class="name-inputs">
                                    <div class="name-field">
                                        <input
                                            v-model="settingsData.lastName"
                                            type="text"
                                            class="setting-input"
                                            :placeholder="t('settings.account.lastName')"
                                        />
                                    </div>
                                    <div class="name-field">
                                        <input
                                            v-model="settingsData.firstName"
                                            type="text"
                                            class="setting-input"
                                            :placeholder="t('settings.account.firstName')"
                                        />
                                    </div>
                                    <button class="icon-btn" @click="regenerateName" :title="t('settings.account.regenerateName')">
                                        <RefreshIcon />
                                    </button>
                                </div>
                            </div>

                            <!-- 邮箱 -->
                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.account.email') }}</label>
                                <input
                                    v-model="settingsData.email"
                                    type="email"
                                    class="setting-input"
                                    :placeholder="t('settings.account.emailPlaceholder')"
                                />
                            </div>

                        </div>

                        <!-- 通用设置 -->
                        <div id="settings-section-general" v-show="activeCategory === 'general'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.general.title') }}</h3>

                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.general.language') }}</label>
                                <select v-model="settingsData.language" class="setting-select">
                                    <option value="zh-CN">简体中文</option>
                                    <option value="en-US">English</option>
                                </select>
                            </div>

                            <div v-if="startCanvasTutorial" class="setting-item">
                                <div class="setting-label">
                                    <span>{{ t('settings.general.tutorial') }}</span>
                                    <span class="setting-subtext">{{ t('canvas.tutorial.temporary') }}</span>
                                </div>
                                <button type="button" class="secondary-btn" @click="openTutorial">
                                    {{ t('canvas.tutorial.start') }}
                                </button>
                            </div>
                        </div>

                        <!-- 外观设置 -->
                        <div id="settings-section-appearance" v-show="activeCategory === 'appearance'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.appearance.title') }}</h3>

                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.appearance.theme') }}</label>
                                <select v-model="settingsData.theme" class="setting-select">
                                    <option value="light">{{ t('theme.light') }}</option>
                                    <option value="dark">{{ t('theme.dark') }}</option>
                                </select>
                            </div>

                            <div v-if="activeCategory === 'appearance'" class="setting-item startup-setting">
                                <div class="setting-label">
                                    <span id="startup-animation-label">{{ t('settings.appearance.startupAnimation') }}</span>
                                    <span id="startup-animation-hint" class="setting-subtext">{{ t('settings.appearance.startupAnimationHint') }}</span>
                                </div>
                                <div class="startup-options" role="radiogroup" aria-labelledby="startup-animation-label" aria-describedby="startup-animation-hint">
                                    <StartupAnimationOption
                                        v-for="variant in ['stars', 'cards']"
                                        :key="variant + settingsData.theme"
                                        v-model="settingsData.startupAnimation"
                                        :variant="variant"
                                    >{{ t(`settings.appearance.${variant}`) }}</StartupAnimationOption>
                                </div>
                            </div>

                            <div class="setting-item setting-item-column">
                                <label class="setting-label">
                                    <span>{{ locale === 'zh-CN' ? '界面缩放' : 'Interface Scale' }}</span>
                                    <span class="setting-subtext">
                                        {{ locale === 'zh-CN'
                                            ? '适配不同尺寸屏幕。较小屏幕建议 90%-95%，大屏可使用 100%-110%。'
                                            : 'Adjusts the UI for different screen sizes. Smaller screens usually work best at 90%-95%.' }}
                                    </span>
                                </label>
                                <div class="scale-presets">
                                    <button
                                        v-for="preset in uiScalePresets"
                                        :key="preset.value"
                                        type="button"
                                        class="scale-preset-btn"
                                        :class="{ active: settingsData.uiScale === preset.value }"
                                        @click="settingsData.uiScale = preset.value"
                                    >
                                        {{ preset.label }}
                                    </button>
                                </div>
                                <div class="scale-slider-row">
                                    <input
                                        v-model.number="settingsData.uiScale"
                                        type="range"
                                        min="85"
                                        max="115"
                                        step="5"
                                        class="scale-slider"
                                    />
                                    <span class="scale-value">{{ settingsData.uiScale }}%</span>
                                </div>
                            </div>

                            <div v-if="supportsNativeWindowControls" class="setting-item setting-item-column">
                                <label class="setting-label">
                                    <span>{{ locale === 'zh-CN' ? '窗口尺寸' : 'Window Size' }}</span>
                                    <span class="setting-subtext">
                                        {{ locale === 'zh-CN'
                                            ? `会根据当前屏幕可用区域生成更多推荐尺寸。当前屏幕可用区域：${displayState.width} x ${displayState.height}。`
                                            : `Recommended window sizes are generated from your current display work area. Current resolution: ${displayState.nativeWidth} x ${displayState.nativeHeight}; work area: ${displayState.workAreaWidth} x ${displayState.workAreaHeight}.` }}
                                    </span>
                                </label>
                                <select
                                    :value="selectedWindowSizeKey"
                                    class="setting-select window-size-select"
                                    @change="handleWindowSizeSelect"
                                >
                                    <option
                                        v-for="preset in windowSizePresets"
                                        :key="preset.key"
                                        :value="preset.key"
                                    >
                                        {{ preset.label }}
                                    </option>
                                </select>
                                <p class="setting-hint">
                                    {{ locale === 'zh-CN'
                                        ? '应用后会自动退出最大化状态，并立即调整窗口大小。'
                                        : 'Applying a size exits maximized mode and resizes the window immediately.' }}
                                </p>
                            </div>

                            <div class="setting-item setting-item-column">
                                <label class="setting-label">{{ t('settings.appearance.markdownLodThreshold') }}</label>
                                <input
                                    v-model.number="settingsData.performance.markdownLodScaleThreshold"
                                    type="number"
                                    class="setting-input"
                                    min="0.1"
                                    max="3"
                                    step="0.05"
                                />
                                <p class="setting-hint">{{ t('settings.appearance.markdownLodThresholdHint') }}</p>
                            </div>
                        </div>

                        <!-- 编辑器设置 -->
                        <div id="settings-section-about" v-show="activeCategory === 'about'" class="settings-section">
                            <div class="about-section-head">
                                <h3 class="section-title">{{ locale === 'zh-CN' ? '关于' : 'About' }}</h3>
                                <button class="secondary-btn" @click="openRepository">
                                    {{ locale === 'zh-CN' ? '打开仓库' : 'Open Repository' }}
                                </button>
                            </div>

                            <div class="about-overview-card">
                                <img class="about-app-icon" :src="appIconSrc" alt="" aria-hidden="true" />
                                <div class="about-overview-copy">
                                    <div class="about-badge">Constella</div>
                                    <p class="about-description">{{ t('about.description') }}</p>
                                </div>
                            </div>

                            <div class="about-meta-grid">
                                <article v-for="card in aboutCards" :key="card.key" class="about-meta-card">
                                    <span class="about-meta-label">{{ card.label }}</span>
                                    <strong class="about-meta-value">{{ card.value }}</strong>
                                </article>
                            </div>

                            <div v-if="supportsUpdateCheck" class="setting-item update-check-setting">
                                <div>
                                    <label class="setting-label">{{ t('settings.updates.title') }}</label>
                                    <p v-if="updateCheckMessage" class="setting-hint" role="status">{{ updateCheckMessage }}</p>
                                </div>
                                <button class="secondary-btn" :disabled="isCheckingUpdates" @click="checkForUpdatesManually">
                                    {{ isCheckingUpdates ? t('settings.updates.checking') : t('settings.updates.check') }}
                                </button>
                            </div>

                            <div class="about-feature-block">
                                <h4 class="about-block-title">{{ t('about.features.title') }}</h4>
                                <div class="about-feature-list">
                                    <div
                                        v-for="featureKey in aboutFeatureKeys"
                                        :key="featureKey"
                                        class="about-feature-item"
                                    >
                                        <span class="about-feature-dot"></span>
                                        <span>{{ t(`about.features.${featureKey}`) }}</span>
                                    </div>
                                </div>
                            </div>

                            <div class="about-feature-block">
                                <h4 class="about-block-title">{{ t('about.tech.title') }}</h4>
                                <div class="about-tech-list">
                                    <p class="about-tech-item">{{ t('about.tech.frontend') }}</p>
                                    <p class="about-tech-item">{{ t('about.tech.desktop') }}</p>
                                    <p class="about-tech-item">{{ t('about.tech.backend') }}</p>
                                    <p class="about-tech-item">{{ t('about.tech.realtime') }}</p>
                                    <p class="about-tech-item">{{ t('about.tech.ai') }}</p>
                                </div>
                            </div>
                        </div>

                        <div id="settings-section-editor" v-show="activeCategory === 'editor'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.editor.title') }}</h3>

                            <div class="setting-item setting-item-column">
                                <label class="setting-label">
                                    <span>{{ t('settings.editor.defaultFormat') }}</span>
                                    <span class="setting-subtext">{{ t('settings.editor.defaultFormatHint') }}</span>
                                </label>
                                <select v-model="settingsData.defaultFormat" class="setting-select">
                                    <option value="markdown">{{ t('settings.editor.markdownFormat') }}</option>
                                    <option value="text">{{ t('settings.editor.textFormat') }}</option>
                                </select>
                            </div>

                            <div class="setting-item">
                                <label class="setting-label">
                                    <span>{{ t('settings.editor.spellCheck') }}</span>
                                    <span class="setting-subtext">{{ t('settings.editor.spellCheckHint') }}</span>
                                </label>
                                <label class="toggle-switch">
                                    <input type="checkbox" v-model="settingsData.spellCheck" />
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                        </div>

                        <!-- 协作设置 -->
                        <div id="settings-section-collaboration" v-show="activeCategory === 'collaboration'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.collaboration.title') }}</h3>

                            <div class="setting-item">
                                <label class="setting-label">
                                    <span>{{ t('settings.collaboration.showCursors') }}</span>
                                    <span class="setting-subtext">{{ t('settings.collaboration.showCursorsHint') }}</span>
                                </label>
                                <label class="toggle-switch">
                                    <input type="checkbox" v-model="settingsData.showCursors" />
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>

                            <div class="setting-item">
                                <label class="setting-label">
                                    <span>{{ t('settings.collaboration.showPresence') }}</span>
                                    <span class="setting-subtext">{{ t('settings.collaboration.showPresenceHint') }}</span>
                                </label>
                                <label class="toggle-switch">
                                    <input type="checkbox" v-model="settingsData.showPresence" />
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                        </div>

                        <!-- 高级设置 -->
                        <div id="settings-section-advanced" v-show="activeCategory === 'advanced'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.advanced.title') }}</h3>

                            <p class="settings-info-note" role="note">{{ t('settings.advanced.debugModeHint') }}</p>

                            <div class="setting-item">
                                <div>
                                    <label class="setting-label">{{ t('settings.advanced.imageCache') }}</label>
                                    <p class="setting-hint" role="status">
                                        {{ t('settings.advanced.imageCacheUsage', {
                                            usage: formatImageCacheBytes(imageCacheStats.totalBytes),
                                            limit: formatImageCacheBytes(imageCacheStats.maxBytes),
                                            entries: imageCacheStats.entries
                                        }) }}
                                    </p>
                                </div>
                                <button class="danger-btn" :disabled="clearingImageCache || !hasImageCacheUser" @click="clearImageCache">
                                    {{ clearingImageCache ? t('settings.advanced.imageCacheClearing') : t('settings.advanced.imageCacheClear') }}
                                </button>
                            </div>
                            <p v-if="imageCacheMessage" class="setting-hint" role="status">{{ imageCacheMessage }}</p>

                        </div>

                        <div id="settings-section-developer" v-show="activeCategory === 'developer'" class="settings-section">
                            <h3 class="section-title">{{ locale === 'zh-CN' ? '开发者设置' : 'Developer Settings' }}</h3>

                            <div class="setting-item">
                                <label class="setting-label">
                                    <span>{{ locale === 'zh-CN' ? '开发者模式' : 'Developer Mode' }}</span>
                                    <span class="setting-subtext">
                                        {{ locale === 'zh-CN'
                                            ? '开启后显示开发插件目录加载入口与开发插件列表。'
                                            : 'Show development plugin loading entry points and development plugin lists.' }}
                                    </span>
                                </label>
                                <label class="toggle-switch">
                                    <input type="checkbox" v-model="settingsData.developerMode" />
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>

                            <div v-if="settingsData.developerMode" class="setting-item">
                                <label class="setting-label">
                                    <span>{{ t('settings.appearance.performancePanel') }}</span>
                                    <span class="setting-subtext">
                                        {{ locale === 'zh-CN'
                                            ? '控制画布性能面板显示；需同时开启开发者模式。'
                                            : 'Controls the canvas performance panel. Developer mode must also be enabled.' }}
                                    </span>
                                </label>
                                <label class="toggle-switch">
                                    <input type="checkbox" v-model="settingsData.performance.showCanvasPerformancePanel" />
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                        </div>

                        <!-- 插件设置 -->
                        <div id="settings-section-plugins" v-show="activeCategory === 'plugins'" class="settings-section">
                            <PluginCatalogPane v-if="activeCategory === 'plugins'" />
                        </div>
                        <div id="settings-section-ai" v-show="activeCategory === 'ai'" class="settings-section">
                            <AiProviderSettings v-if="isOpen && activeCategory === 'ai'" />
                        </div>

                        <div id="settings-section-shortcuts" v-show="activeCategory === 'shortcuts'" class="settings-section">
                            <h3 class="section-title">{{ t('settings.shortcuts.title') }}</h3>

                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.shortcuts.select') }}</label>
                                <input v-model="settingsData.shortcuts.select" class="setting-input" placeholder="V" />
                            </div>

                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.shortcuts.pan') }}</label>
                                <input v-model="settingsData.shortcuts.pan" class="setting-input" placeholder="P" />
                            </div>

                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.shortcuts.node') }}</label>
                                <input v-model="settingsData.shortcuts.node" class="setting-input" placeholder="N" />
                            </div>

                            <div class="setting-item">
                                <label class="setting-label">{{ t('settings.shortcuts.edge') }}</label>
                                <input v-model="settingsData.shortcuts.edge" class="setting-input" placeholder="E" />
                            </div>

                            <div class="setting-item">
                                <button class="full-width-btn" @click="resetShortcuts">{{ t('settings.shortcuts.reset') }}</button>
                            </div>
                        </div>
                    </div>
                </div>
                </section>
            </div>
        </Transition>

        <ConfirmDialog
            v-model="showRegenerateUserIdConfirm"
            :title="t('settings.account.regenerateIdConfirm.title')"
            :message="t('settings.account.regenerateIdConfirm.message')"
            :confirm-text="t('settings.account.regenerateIdConfirm.confirm')"
            @confirm="confirmRegenerateUserId"
        />
    </Teleport>
</template>

<script setup>
import { ref, reactive, watch, computed, nextTick, onMounted, onUnmounted, defineAsyncComponent, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { ABOUT_FEATURES } from '@/utils/aboutFeatures'
import {
    UserIcon,
    SettingIcon,
    PaletteIcon,
    CloseIcon,
    HelpCircleIcon,
    InfoCircleIcon,
    RefreshIcon,
    CodeIcon,
    AddIcon,
    KeyboardIcon
} from '@/components/icons'
import ConfirmDialog from '@/components/base/ConfirmDialog.vue'
const PluginCatalogPane = defineAsyncComponent(() => import('@/components/plugins/PluginCatalogPane.vue'))
const AiProviderSettings = defineAsyncComponent(() => import('@/features/ai/AiProviderSettings.vue'))
import {
    generateUserId,
    generateChineseName,
    generateEnglishName,
    generateAvatar,
    validateUserId
} from '@/utils/accountHelper'
import {
    installPluginPackage,
    refreshInstalledPluginsCatalog,
    removeInstalledPlugin,
    setInstalledPluginEnabled
} from '@/plugins/installed'
const reloadPlugins = () => import('@/plugins/register').then(module => module.reloadPlugins())
import { getStoredTheme, setTheme } from '@/utils/theme'
import StartupAnimationOption from './StartupAnimationOption.vue'
import { imageCacheService, IMAGE_CACHE_LIMIT_BYTES } from '@/services/imageCache'
import { getUserId } from '@/utils/storage'

const { t, locale } = useI18n()
const startCanvasTutorial = inject('startCanvasTutorial', null)

const props = defineProps({
    initialCategory: { type: String, default: '' },
    opener: { default: null },
    modelValue: {
        type: Boolean,
        default: false
    }
})

const emit = defineEmits(['update:modelValue'])

const isOpen = ref(props.modelValue)
const settingsDialogRef = ref(null)
const activeCategory = ref(props.initialCategory || 'general')
const categoryButtonRefs = new Map()
let openerElement = props.opener
const lastAppliedDeveloperMode = ref(false)
const isSyncingSettings = ref(false)
const appVersion = __APP_VERSION__
const appIconSrc = `${import.meta.env.BASE_URL}icon/favicon.png`
const appRepositoryUrl = 'https://github.com/TiiJeiJ8/constella'
const supportsUpdateCheck = typeof window !== 'undefined' && Boolean(window.electron?.checkForUpdates)
const isCheckingUpdates = ref(false)
const updateCheckMessage = ref('')
const imageCacheStats = ref({ entries: 0, totalBytes: 0, maxBytes: IMAGE_CACHE_LIMIT_BYTES })
const clearingImageCache = ref(false)
const imageCacheMessage = ref('')
const hasImageCacheUser = computed(() => Boolean(getUserId()))

// 分类列表
const categories = [
    { key: 'account', icon: UserIcon },
    { key: 'general', icon: SettingIcon },
    { key: 'appearance', icon: PaletteIcon },
    { key: 'editor', icon: CodeIcon },
    { key: 'collaboration', icon: UserIcon },
    { key: 'ai', icon: AddIcon },
    { key: 'advanced', icon: SettingIcon },
    { key: 'plugins', icon: AddIcon },
    { key: 'developer', icon: CodeIcon },
    { key: 'shortcuts', icon: KeyboardIcon },
    { key: 'about', icon: InfoCircleIcon }
]

const aboutCards = computed(() => [
    {
        key: 'version',
        label: t('about.version'),
        value: appVersion
    },
    {
        key: 'releaseName',
        label: t('about.releaseName'),
        value: 'Cetus'
    },
    {
        key: 'license',
        label: 'License',
        value: 'MIT'
    },
    {
        key: 'authors',
        label: t('about.authors.title'),
        value: `${t('about.authors.author1')} / ${t('about.authors.author2')}`
    }
])

const aboutFeatureKeys = ABOUT_FEATURES.map(feature => feature.key)

const defaultShortcuts = {
    select: 'v',
    pan: 'p',
    node: 'n',
    edge: 'e'
}

const defaultPerformanceSettings = {
    showCanvasPerformancePanel: true,
    markdownLodScaleThreshold: 0.6
}
const TARGET_MIN_NATIVE_WINDOW_WIDTH = 1100
const TARGET_MIN_NATIVE_WINDOW_HEIGHT = 700
const MIN_LAYOUT_WINDOW_WIDTH = 900
const MIN_LAYOUT_WINDOW_HEIGHT = 600
const DEFAULT_WINDOW_WIDTH = 1280
const DEFAULT_WINDOW_HEIGHT = 800
const COMMON_WINDOW_PRESETS = [
    [1024, 768],
    [1280, 720],
    [1280, 800],
    [1366, 768],
    [1440, 900],
    [1600, 900],
    [1600, 1000],
    [1680, 1050],
    [1920, 1080],
    [1920, 1200],
    [2048, 1280],
    [2560, 1440],
    [2560, 1600],
    [2560, 1920],
    [2880, 1800],
    [3200, 1800],
    [3840, 2160]
]

function resolveFixedWindowSize(width, height) {
    const numericWidth = Number(width)
    const numericHeight = Number(height)

    if (Number.isFinite(numericWidth) && Number.isFinite(numericHeight)) {
        const exactMatch = COMMON_WINDOW_PRESETS.find(([presetWidth, presetHeight]) =>
            presetWidth === numericWidth && presetHeight === numericHeight
        )

        if (exactMatch) {
            return {
                width: exactMatch[0],
                height: exactMatch[1]
            }
        }
    }

    const fallback = [DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT]
    let bestPreset = fallback
    let bestScore = Number.POSITIVE_INFINITY

    for (const [presetWidth, presetHeight] of COMMON_WINDOW_PRESETS) {
        const score = Number.isFinite(numericWidth) && Number.isFinite(numericHeight)
            ? Math.abs(presetWidth - numericWidth) + Math.abs(presetHeight - numericHeight)
            : Math.abs(presetWidth - fallback[0]) + Math.abs(presetHeight - fallback[1])

        if (score < bestScore) {
            bestScore = score
            bestPreset = [presetWidth, presetHeight]
        }
    }

    return {
        width: bestPreset[0],
        height: bestPreset[1]
    }
}

function normalizeMarkdownLodScaleThreshold(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return defaultPerformanceSettings.markdownLodScaleThreshold
    return Math.max(0.1, Math.min(3, n))
}

function normalizeUiScale(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return 100
    return Math.max(85, Math.min(115, Math.round(n / 5) * 5))
}

function normalizeWindowDimension(value, min, max, fallback) {
    const n = Number(value)
    if (!Number.isFinite(n)) return fallback
    if (!Number.isFinite(max) || max <= 0) return fallback
    const effectiveMin = Math.min(min, max)
    return Math.max(effectiveMin, Math.min(max, Math.round(n)))
}

function buildNormalizedSettingsSnapshot(source = settingsData) {
    const fixedWindowSize = resolveFixedWindowSize(source.windowSize?.width, source.windowSize?.height)

    return {
        ...source,
        uiScale: normalizeUiScale(source.uiScale),
        shortcuts: {
            ...defaultShortcuts,
            ...(source.shortcuts || {})
        },
        performance: {
            ...defaultPerformanceSettings,
            ...(source.performance || {}),
            markdownLodScaleThreshold: normalizeMarkdownLodScaleThreshold(source.performance?.markdownLodScaleThreshold),
            showCanvasPerformancePanel: source.performance?.showCanvasPerformancePanel !== false
        },
        windowSize: fixedWindowSize
    }
}

// 设置数据（仅保留必要项）
const settingsData = reactive({
    // 账户信息
    userId: '',
    firstName: '',
    lastName: '',
    avatar: '',
    email: '',
    // 通用设置
    language: 'zh-CN',
    developerMode: false,
    // 外观设置
    theme: getStoredTheme(),
    startupAnimation: 'stars',
    uiScale: 100,
    windowSize: {
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT
    },
    // 编辑器和协作显示偏好
    defaultFormat: 'markdown',
    spellCheck: true,
    showCursors: true,
    showPresence: true,
    // 快捷键
    shortcuts: { ...defaultShortcuts },
    // 性能相关
    performance: { ...defaultPerformanceSettings }
})

// 验证错误
const userIdError = ref('')
const showRegenerateUserIdConfirm = ref(false)
const installedPlugins = ref([])
const pluginBusy = ref(false)
const pluginError = ref('')
const supportsPluginManagement = computed(() => Boolean(window.electron?.listInstalledPlugins))
const supportsNativeWindowControls = computed(() => Boolean(
    window.electron?.getWindowState &&
    window.electron?.setWindowSize &&
    window.electron?.setWindowZoomFactor
))
const displayState = reactive({
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    workAreaWidth: DEFAULT_WINDOW_WIDTH,
    workAreaHeight: DEFAULT_WINDOW_HEIGHT,
    nativeWidth: DEFAULT_WINDOW_WIDTH,
    nativeHeight: DEFAULT_WINDOW_HEIGHT,
    scaleFactor: 1
})
const windowConstraintState = computed(() => ({
    minWidth: Math.min(
        Math.max(MIN_LAYOUT_WINDOW_WIDTH, Math.round(TARGET_MIN_NATIVE_WINDOW_WIDTH / displayState.scaleFactor)),
        displayState.workAreaWidth
    ),
    minHeight: Math.min(
        Math.max(MIN_LAYOUT_WINDOW_HEIGHT, Math.round(TARGET_MIN_NATIVE_WINDOW_HEIGHT / displayState.scaleFactor)),
        displayState.workAreaHeight
    ),
    maxWidth: displayState.workAreaWidth,
    maxHeight: displayState.workAreaHeight
}))
const uiScalePresets = computed(() => locale.value === 'zh-CN'
    ? [
        { value: 90, label: '紧凑 90%' },
        { value: 100, label: '标准 100%' },
        { value: 110, label: '宽松 110%' }
    ]
    : [
        { value: 90, label: 'Compact 90%' },
        { value: 100, label: 'Default 100%' },
        { value: 110, label: 'Large 110%' }
    ]
)
const windowSizePresets = computed(() => {
    return COMMON_WINDOW_PRESETS.map(([width, height]) => {
        const isDefaultPreset = width === DEFAULT_WINDOW_WIDTH && height === DEFAULT_WINDOW_HEIGHT

        return {
            key: `${width}x${height}`,
            width,
            height,
            label: isDefaultPreset ? `${width} x ${height}（默认）` : `${width} x ${height}`
        }
    })
})
const selectedWindowSizeKey = computed(() => `${settingsData.windowSize.width}x${settingsData.windowSize.height}`)
const userIdHelpTitle = computed(() => `${t('settings.account.userIdHint')}\n${t('settings.account.userIdRules')}`)
const settingsCopy = computed(() => ({
    uiScaleTitle: locale.value === 'zh-CN' ? '界面缩放' : 'Interface Scale',
    uiScaleHint: locale.value === 'zh-CN'
        ? '适配不同尺寸屏幕。较小屏幕建议 90%-95%，大屏可使用 100%-110%。'
        : 'Adjusts the UI for different screen sizes. Smaller screens usually work best at 90%-95%.',
    aboutTitle: locale.value === 'zh-CN' ? '关于' : 'About',
    openRepository: locale.value === 'zh-CN' ? '打开仓库' : 'Open Repository',
    developerTitle: locale.value === 'zh-CN' ? '开发者设置' : 'Developer Settings',
    developerModeTitle: locale.value === 'zh-CN' ? '开发者模式' : 'Developer Mode',
    developerModeHint: locale.value === 'zh-CN'
        ? '开启后显示开发插件目录加载入口与开发插件列表。'
        : 'Show development plugin loading entry points and development plugin lists.',
    performancePanelHint: locale.value === 'zh-CN'
        ? '控制画布性能面板显示；需同时开启开发者模式。'
        : 'Controls the canvas performance panel. Developer mode must also be enabled.',
    developerCategory: locale.value === 'zh-CN' ? '开发者' : 'Developer',
    pluginsCategory: locale.value === 'zh-CN' ? '插件' : 'Plugins',
    aboutCategory: locale.value === 'zh-CN' ? '关于' : 'About',
    removePluginConfirm: (pluginName) => locale.value === 'zh-CN'
        ? `确定删除插件“${pluginName}”吗？`
        : `Remove plugin "${pluginName}"?`
}))

const pluginText = computed(() => {
    if (locale.value === 'zh-CN') {
        return {
            title: '插件管理',
            description: '可在此安装、启用、停用与删除运行时插件。变更后会重载应用，以刷新节点类型列表。',
            install: '安装插件',
            refresh: '刷新',
            reloadApp: '重载应用',
            desktopOnly: '插件管理仅在 Electron 桌面版中可用。',
            empty: '尚未安装任何插件。',
            installedCount: (count) => `已安装 ${count} 个插件`,
            remove: '删除',
            author: '作者',
            source: '来源',
            installedAt: '安装时间',
            nodeKinds: '节点类型'
        }
    }

    return {
        title: 'Plugin Management',
        description: 'Install, enable, disable, and remove runtime plugins. Changes reload the app to refresh the active node catalog.',
        install: 'Install Plugin',
        refresh: 'Refresh',
        reloadApp: 'Reload App',
        desktopOnly: 'Plugin management is only available in the Electron desktop app.',
        empty: 'No plugins installed yet.',
        installedCount: (count) => `${count} plugin(s) installed`,
        remove: 'Remove',
        author: 'Author',
        source: 'Source',
        installedAt: 'Installed',
        nodeKinds: 'Node kinds'
    }
})

// 监听 modelValue 变化
watch(() => props.modelValue, async (newVal) => {
    if (newVal && !isOpen.value) {
        openerElement = props.opener || (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    }
    isOpen.value = newVal
    // 面板打开时重新加载设置，确保同步外部更改
    if (newVal) {
        if (props.initialCategory) activeCategory.value = props.initialCategory
        loadSettings()
        void refreshPluginCatalog()
        void refreshImageCacheStats()
        await nextTick()
        activateSettingsDialog()
    }
})

// 监听 isOpen 变化
watch(isOpen, (newVal) => {
    emit('update:modelValue', newVal)
    if (!newVal) {
        document.removeEventListener('keydown', handleSettingsKeydown, true)
    }
})

function getFocusableSettingsElements() {
    const dialog = settingsDialogRef.value
    if (!dialog) return []
    return Array.from(dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(element => !element.hidden && element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0)
}

function activateSettingsDialog() {
    const dialog = settingsDialogRef.value
    if (!dialog) return
    document.removeEventListener('keydown', handleSettingsKeydown, true)
    document.addEventListener('keydown', handleSettingsKeydown, true)
    dialog.focus({ preventScroll: true })
}

function handleSettingsKeydown(event) {
    if (!isOpen.value) return
    // The account-confirmation dialog is rendered above this window; let it
    // keep keyboard ownership while it is visible.
    if (document.querySelector('.dialog-overlay')) return
    if (event.key === 'Escape') {
        // Chrome's native customizable select owns Escape while its picker is open.
        if (CSS.supports('selector(:open)') &&
            settingsDialogRef.value?.querySelector('select:open')) return
        event.preventDefault()
        event.stopPropagation()
        closePanel()
        return
    }
    if (event.key !== 'Tab') return

    const focusable = getFocusableSettingsElements()
    if (!focusable.length) {
        event.preventDefault()
        settingsDialogRef.value?.focus({ preventScroll: true })
        return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === first || active === settingsDialogRef.value || !settingsDialogRef.value?.contains(active))) {
        event.preventDefault()
        last.focus()
    } else if (!event.shiftKey && (active === last || !settingsDialogRef.value?.contains(active))) {
        event.preventDefault()
        first.focus()
    }
}

function setCategoryButtonRef(categoryKey, element) {
    if (element) categoryButtonRefs.set(categoryKey, element)
    else categoryButtonRefs.delete(categoryKey)
}

function handleCategoryKeydown(event) {
    const isNarrow = window.matchMedia?.('(max-width: 760px)').matches
    const forwardKey = isNarrow ? 'ArrowRight' : 'ArrowDown'
    const backwardKey = isNarrow ? 'ArrowLeft' : 'ArrowUp'
    const currentIndex = categories.findIndex(category => category.key === activeCategory.value)
    let nextIndex = currentIndex
    if (event.key === forwardKey) nextIndex = (currentIndex + 1) % categories.length
    else if (event.key === backwardKey) nextIndex = (currentIndex - 1 + categories.length) % categories.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = categories.length - 1
    else return

    event.preventDefault()
    const category = categories[nextIndex]
    activeCategory.value = category.key
    categoryButtonRefs.get(category.key)?.focus()
}

function restoreOpenerFocus() {
    if (openerElement?.isConnected && typeof openerElement.focus === 'function') {
        openerElement.focus({ preventScroll: true })
    }
    openerElement = null
}

onMounted(() => {
    loadSettings()
    if (isOpen.value) {
        openerElement = props.opener || openerElement
        void refreshPluginCatalog()
        void refreshImageCacheStats()
        void nextTick(activateSettingsDialog)
    }
})

onUnmounted(() => {
    document.removeEventListener('keydown', handleSettingsKeydown, true)
})

// 加载保存的设置
const loadSettings = () => {
    let parsed = {}
    const saved = localStorage.getItem('settings')
    if (saved) {
        try {
            parsed = JSON.parse(saved)
            Object.assign(settingsData, parsed)
        } catch (error) {
            console.warn('Failed to parse saved settings, fallback to defaults', error)
        }
    }

    // LaTeX 不是独立节点类型；旧值回退到支持公式语法的 Markdown。
    if (settingsData.defaultFormat !== 'text' && settingsData.defaultFormat !== 'markdown') {
        settingsData.defaultFormat = 'markdown'
    }
    settingsData.startupAnimation = parsed.startupAnimation === 'cards' ? 'cards' : 'stars'
    settingsData.spellCheck = parsed.spellCheck !== false
    settingsData.showCursors = parsed.showCursors !== false
    settingsData.showPresence = parsed.showPresence !== false
    delete settingsData.debugMode

    settingsData.shortcuts = {
        ...defaultShortcuts,
        ...(parsed.shortcuts || {})
    }

    settingsData.performance = {
        ...defaultPerformanceSettings,
        ...(parsed.performance || {})
    }
    settingsData.performance.markdownLodScaleThreshold = normalizeMarkdownLodScaleThreshold(
        settingsData.performance.markdownLodScaleThreshold
    )
    settingsData.uiScale = normalizeUiScale(parsed.uiScale ?? settingsData.uiScale)
    settingsData.windowSize = resolveFixedWindowSize(
        parsed.windowSize?.width ?? settingsData.windowSize.width,
        parsed.windowSize?.height ?? settingsData.windowSize.height
    )

    // 优先使用 localStorage 中的 theme 和 locale 值
    const savedTheme = getStoredTheme()
    if (savedTheme) {
        settingsData.theme = savedTheme
    }
    const savedLocale = localStorage.getItem('locale')
    if (savedLocale) {
        settingsData.language = savedLocale
    }

    lastAppliedDeveloperMode.value = settingsData.developerMode === true

    // 初始化账户信息（如果没有）
    initializeAccount()
}

// 初始化账户信息
const initializeAccount = () => {
    if (!settingsData.userId) {
        settingsData.userId = generateUserId()
    }

    if (!settingsData.firstName || !settingsData.lastName) {
        const name = settingsData.language === 'zh-CN'
            ? generateChineseName()
            : generateEnglishName()
        settingsData.firstName = name.firstName
        settingsData.lastName = name.lastName
    }

    if (!settingsData.avatar) {
        settingsData.avatar = generateAvatar(settingsData.userId)
    }
}

// 保存设置
const saveSettings = () => {
    const payload = JSON.stringify(buildNormalizedSettingsSnapshot())
    localStorage.setItem('settings', payload)
    try {
        // 广播设置更新，方便其他组件实时响应
        window.dispatchEvent(new CustomEvent('settings-updated', { detail: JSON.parse(payload) }))
    } catch (e) {
        console.warn('Failed to dispatch settings-updated event', e)
    }
}

// 监听设置变化并自动保存
watch(settingsData, () => {
    if (isSyncingSettings.value) return
    saveSettings()
    applySettings({ syncWindowSize: false })
}, { deep: true })

// 应用设置
const applySettings = ({ syncWindowSize = true } = {}) => {
    const normalized = buildNormalizedSettingsSnapshot()
    // 应用语言设置
    if (normalized.language !== locale.value) {
        locale.value = normalized.language
        localStorage.setItem('locale', normalized.language)
    }

    // 应用主题设置
    if (normalized.theme) {
        setTheme(normalized.theme)
    }

    if (window.electron?.setWindowZoomFactor) {
        void window.electron.setWindowZoomFactor(normalized.uiScale / 100)
    }

    if (syncWindowSize && window.electron?.setWindowSize) {
        void window.electron.setWindowSize(normalized.windowSize.width, normalized.windowSize.height)
    }

    if (normalized.developerMode !== lastAppliedDeveloperMode.value) {
        lastAppliedDeveloperMode.value = normalized.developerMode === true
        void reloadPlugins()
    }

    // 移除字体设置（不再管理字体大小）
}

// 关闭面板
const closePanel = () => {
    isOpen.value = false
}

function openTutorial() {
    closePanel()
    startCanvasTutorial()
}

const refreshPluginCatalog = async () => {
    if (!supportsPluginManagement.value) {
        installedPlugins.value = []
        return
    }

    pluginError.value = ''
    try {
        installedPlugins.value = await refreshInstalledPluginsCatalog()
    } catch (error) {
        console.error('[Plugins] Failed to refresh plugin catalog:', error)
        pluginError.value = error instanceof Error ? error.message : String(error)
    }
}

async function refreshImageCacheStats() {
    const userId = getUserId()
    if (!userId) {
        imageCacheStats.value = { entries: 0, totalBytes: 0, maxBytes: IMAGE_CACHE_LIMIT_BYTES }
        return
    }
    imageCacheStats.value = await imageCacheService.getStats({ userId })
}

function formatImageCacheBytes(value) {
    if (value < 1024) return `${value} B`
    const units = ['KiB', 'MiB', 'GiB']
    let amount = value / 1024
    let unitIndex = 0
    while (amount >= 1024 && unitIndex < units.length - 1) {
        amount /= 1024
        unitIndex += 1
    }
    return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[unitIndex]}`
}

async function clearImageCache() {
    if (clearingImageCache.value || !getUserId()) return
    const accepted = window.confirm(t('settings.advanced.imageCacheConfirm'))
    if (!accepted) return

    clearingImageCache.value = true
    imageCacheMessage.value = ''
    try {
        await imageCacheService.clearCurrentUser()
        await refreshImageCacheStats()
        imageCacheMessage.value = t('settings.advanced.imageCacheCleared')
    } catch (error) {
        console.warn('[Image Cache] Failed to clear current-user image cache:', error)
        imageCacheMessage.value = t('settings.advanced.imageCacheFailed')
    } finally {
        clearingImageCache.value = false
    }
}

function formatInstalledTime(value) {
    if (!value) return '-'
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function reloadApplication() {
    window.location.reload()
}

function openRepository() {
    if (window.electron?.openExternal) {
        window.electron.openExternal(appRepositoryUrl)
        return
    }

    window.open(appRepositoryUrl, '_blank')
}

async function checkForUpdatesManually() {
    if (!window.electron?.checkForUpdates || isCheckingUpdates.value) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    isCheckingUpdates.value = true
    updateCheckMessage.value = ''
    try {
        const result = await window.electron.checkForUpdates(locale.value === 'en-US' ? 'en-US' : 'zh-CN')
        if (result.status === 'up-to-date') {
            updateCheckMessage.value = t('settings.updates.upToDate', { version: result.currentVersion })
        } else if (result.status === 'update-available' && result.update) {
            updateCheckMessage.value = t('settings.updates.available', { version: result.update.latestVersion })
            window.dispatchEvent(new CustomEvent('constella-update-available', { detail: { update: result.update, opener } }))
        } else {
            updateCheckMessage.value = t('settings.updates.failed')
        }
    } catch (error) {
        console.warn('[Updates] Manual update check failed:', error)
        updateCheckMessage.value = t('settings.updates.failed')
    } finally {
        isCheckingUpdates.value = false
    }
}

async function syncWindowState() {
    if (!window.electron?.getWindowState) return

    try {
        const state = await window.electron.getWindowState()
        displayState.width = state.display.width
        displayState.height = state.display.height
        displayState.workAreaWidth = state.display.workAreaWidth
        displayState.workAreaHeight = state.display.workAreaHeight
        displayState.nativeWidth = state.display.nativeWidth
        displayState.nativeHeight = state.display.nativeHeight
        displayState.scaleFactor = state.display.scaleFactor

        if (!localStorage.getItem('settings')) {
            settingsData.windowSize = resolveFixedWindowSize(
                state.width || DEFAULT_WINDOW_WIDTH,
                state.height || DEFAULT_WINDOW_HEIGHT
            )
            settingsData.uiScale = normalizeUiScale((state.zoomFactor || 1) * 100)
            return
        }

        settingsData.windowSize = resolveFixedWindowSize(
            settingsData.windowSize.width || state.width,
            settingsData.windowSize.height || state.height
        )
    } catch (error) {
        console.warn('Failed to query native window state', error)
    }
}

function selectWindowSizePreset(preset) {
    settingsData.windowSize = {
        width: preset.width,
        height: preset.height
    }
    if (window.electron?.setWindowSize) {
        void window.electron.setWindowSize(preset.width, preset.height)
    }
}

function handleWindowSizeSelect(event) {
    const value = event?.target?.value
    const preset = windowSizePresets.value.find(item => item.key === value)
    if (!preset) return
    selectWindowSizePreset(preset)
}

async function handleInstallPlugin() {
    if (!supportsPluginManagement.value) return

    pluginBusy.value = true
    pluginError.value = ''
    try {
        await installPluginPackage()
        await refreshPluginCatalog()
        reloadApplication()
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (!/cancel/i.test(message)) {
            pluginError.value = message
        }
    } finally {
        pluginBusy.value = false
    }
}

async function handleTogglePlugin(pluginId, enabled) {
    if (!supportsPluginManagement.value) return

    pluginBusy.value = true
    pluginError.value = ''
    try {
        await setInstalledPluginEnabled(pluginId, enabled)
        await refreshPluginCatalog()
        reloadApplication()
    } catch (error) {
        pluginError.value = error instanceof Error ? error.message : String(error)
    } finally {
        pluginBusy.value = false
    }
}

async function handleRemovePlugin(pluginId, pluginName) {
    const confirmed = confirm(
        locale.value === 'zh-CN'
            ? `确定删除插件“${pluginName}”吗？`
            : `Remove plugin "${pluginName}"?`
    )

    if (!confirmed) return

    pluginBusy.value = true
    pluginError.value = ''
    try {
        await removeInstalledPlugin(pluginId)
        await refreshPluginCatalog()
        reloadApplication()
    } catch (error) {
        pluginError.value = error instanceof Error ? error.message : String(error)
    } finally {
        pluginBusy.value = false
    }
}

function getCategoryLabel(categoryKey) {
    if (categoryKey === 'ai') return locale.value === 'zh-CN' ? 'AI 供应商' : 'AI providers'
    if (categoryKey === 'developer') {
        return locale.value === 'zh-CN' ? '开发者' : 'Developer'
    }

    if (categoryKey === 'plugins') {
        return locale.value === 'zh-CN' ? '插件' : 'Plugins'
    }

    if (categoryKey === 'about') {
        return locale.value === 'zh-CN' ? '关于' : 'About'
    }

    return t(`settings.categories.${categoryKey}`)
}

// 点击遮罩层关闭
const handleOverlayClick = () => {
    closePanel()
}

const resetShortcuts = () => {
    settingsData.shortcuts = { ...defaultShortcuts }
}

// 重新生成用户 ID
const regenerateUserId = () => {
    showRegenerateUserIdConfirm.value = true
}

const confirmRegenerateUserId = () => {
    settingsData.userId = generateUserId()
    settingsData.avatar = generateAvatar(settingsData.userId)
    userIdError.value = ''
}

// 重新生成姓名
const regenerateName = () => {
    const name = settingsData.language === 'zh-CN'
        ? generateChineseName()
        : generateEnglishName()
    settingsData.firstName = name.firstName
    settingsData.lastName = name.lastName
}

// 更换头像
const changeAvatar = () => {
    // 使用时间戳作为 seed 生成新头像
    const seed = `${settingsData.userId}-${Date.now()}`
    settingsData.avatar = generateAvatar(seed)
}

// 验证用户 ID
const checkUserId = () => {
    if (!settingsData.userId) {
        userIdError.value = ''
        return
    }

    if (!validateUserId(settingsData.userId)) {
        userIdError.value = t('settings.account.errors.invalidUserId')
    } else {
        userIdError.value = ''
    }
}

// 初始化时加载设置
isSyncingSettings.value = true
void syncWindowState().finally(() => {
    loadSettings()
    applySettings({ syncWindowSize: false })
    isSyncingSettings.value = false
})
</script>

<style scoped src="./SettingsPanel.css"></style>
