<template>
    <div class="about-view">

        <button class="back-btn" :class="{ 'no-electron': !isElectron }" :title="t('about.backToHome')" @click="goBack">
            <ChevronLeftIcon />
            <span>{{ t('about.backToHome') }}</span>
        </button>

        <main class="main-content">
            <Transition name="fade-slide" mode="out-in">
                <div :key="currentLocale" class="content-wrapper">
                    <div class="header-section">
                        <h1 class="title">{{ t('about.title') }}</h1>
                        <p class="subtitle">{{ t('about.subtitle') }}</p>
                        <p class="version">{{ t('about.version') }}: {{ appVersion }}</p>
                        <p class="release-name">{{ t('about.releaseName') }}: Cetus</p>
                    </div>

                    <div class="description-section">
                        <p class="description">{{ t('about.description') }}</p>
                    </div>

                    <div class="features-section">
                        <h2 class="section-title">{{ t('about.features.title') }}</h2>
                        <div class="features-grid">
                            <div v-for="feature in featureItems" :key="feature.key" class="feature-item">
                                <span class="feature-icon" :class="`feature-${feature.iconKey}`" aria-hidden="true">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                                        <template v-if="feature.iconKey === 'canvas'">
                                            <rect x="4.5" y="4.5" width="6" height="6" rx="1" />
                                            <rect x="13.5" y="4.5" width="6" height="6" rx="1" />
                                            <rect x="4.5" y="13.5" width="6" height="6" rx="1" />
                                            <rect x="13.5" y="13.5" width="6" height="6" rx="1" />
                                        </template>
                                        <template v-else-if="feature.iconKey === 'graph'">
                                            <circle cx="6" cy="7" r="2.2" />
                                            <circle cx="18" cy="6" r="2.2" />
                                            <circle cx="12" cy="18" r="2.2" />
                                            <path d="m8 7 7.8-.8M7.2 9l3.6 7M16.8 8l-3.6 7" />
                                        </template>
                                        <template v-else-if="feature.iconKey === 'collab'">
                                            <circle cx="9" cy="8" r="3" />
                                            <circle cx="17" cy="9" r="2.5" />
                                            <path d="M3.8 19c.5-3 2.3-4.5 5.2-4.5s4.7 1.5 5.2 4.5M14 15c2.9-.3 4.9 1 5.8 3.8" />
                                        </template>
                                        <template v-else-if="feature.iconKey === 'permissions'">
                                            <path d="M12 3.5 19 6v5.3c0 4.3-2.9 7.4-7 9.2-4.1-1.8-7-4.9-7-9.2V6l7-2.5Z" />
                                            <path d="m9 12 2 2 4-4" />
                                        </template>
                                        <template v-else-if="feature.iconKey === 'network'">
                                            <circle cx="12" cy="5.5" r="2.2" />
                                            <circle cx="5.5" cy="17.5" r="2.2" />
                                            <circle cx="18.5" cy="17.5" r="2.2" />
                                            <path d="m10.9 7.5-4.3 8M13.1 7.5l4.3 8M7.8 17.5h8.4" />
                                        </template>
                                        <template v-else-if="feature.iconKey === 'assistant'">
                                            <path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18l-1.8-5.4-5.7-1.8L10.2 9 12 3.5Z" />
                                            <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z" />
                                        </template>
                                        <template v-else>
                                            <path d="M9 4.5v3a2 2 0 1 1-4 0v-3h-1v7h3a2 2 0 1 1 0 4H4v4h7v-3a2 2 0 1 1 4 0v3h5v-7h-3a2 2 0 1 1 0-4h3v-7h-7v3a2 2 0 1 1-4 0v-3H9Z" />
                                        </template>
                                    </svg>
                                </span>
                                <div class="feature-content">
                                    <span class="feature-text">{{ t(`about.features.${feature.key}`) }}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="tech-section">
                        <h2 class="section-title">{{ t('about.tech.title') }}</h2>
                        <div class="tech-list">
                            <p class="tech-item">{{ t('about.tech.frontend') }}</p>
                            <p class="tech-item">{{ t('about.tech.desktop') }}</p>
                            <p class="tech-item">{{ t('about.tech.backend') }}</p>
                            <p class="tech-item">{{ t('about.tech.realtime') }}</p>
                            <p class="tech-item">{{ t('about.tech.ai') }}</p>
                        </div>
                    </div>

                    <div class="authors-section">
                        <h2 class="section-title">{{ t('about.authors.title') }}</h2>
                        <div class="authors-container">
                            <button class="author-item" @click="openAuthorGithub('TiiJeiJ8')">
                                <div class="author-avatar">
                                    <img src="../assets/IMG/Author_TiiJeiJ8.jpg" :alt="t('about.authors.author1')" />
                                </div>
                                <span class="author-name">{{ t('about.authors.author1') }}</span>
                            </button>
                            <span class="author-separator" aria-hidden="true">×</span>
                            <button class="author-item" @click="openAuthorGithub('fkj577')">
                                <div class="author-avatar">
                                    <img src="../assets/IMG/Author_fkj577.jpg" :alt="t('about.authors.author2')" />
                                </div>
                                <span class="author-name">{{ t('about.authors.author2') }}</span>
                            </button>
                        </div>
                    </div>

                    <div class="licenses-section">
                        <h2 class="section-title">{{ t('about.licenses.title') }}</h2>
                        <p class="licenses-intro">{{ t('about.licenses.intro') }}</p>
                        <div class="license-list">
                            <article v-for="item in licenseItems" :key="item.name" class="license-card">
                                <div class="license-card-header">
                                    <span class="license-mark" aria-hidden="true">{{ item.mark }}</span>
                                    <div>
                                        <h3 class="license-name">{{ item.name }}</h3>
                                        <p class="license-type">{{ item.license }}</p>
                                    </div>
                                </div>
                                <p class="license-desc">{{ item.description }}</p>
                                <p class="license-meta">{{ item.meta }}</p>
                            </article>
                        </div>
                    </div>

                    <div class="links-section">
                        <button class="link-btn" @click="openGithub">
                            <LogoGithubIcon />
                            <span>{{ t('about.links.github') }}</span>
                        </button>
                    </div>
                </div>
            </Transition>
        </main>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeftIcon, LogoGithubIcon } from '@/components/icons'
import { ABOUT_FEATURES } from '@/utils/aboutFeatures'

interface LicenseItem {
    mark: string
    name: string
    license: string
    description: string
    meta: string
}

const { t, locale } = useI18n()
const emit = defineEmits(['navigate'])
const appVersion = __APP_VERSION__

const isElectron = ref(!!(window as Window & { electron?: unknown }).electron)
const currentLocale = computed(() => locale.value)

const featureItems = ABOUT_FEATURES

const licenseItems = computed<LicenseItem[]>(() => [
    {
        mark: 'C',
        name: 'Constella',
        license: t('about.licenses.constella.license'),
        description: t('about.licenses.constella.description'),
        meta: t('about.licenses.constella.meta')
    },
    {
        mark: 'M',
        name: 'MarkText / Muya',
        license: t('about.licenses.muya.license'),
        description: t('about.licenses.muya.description'),
        meta: t('about.licenses.muya.meta')
    }
])

function goBack() {
    emit('navigate', 'home')
}

function openGithub() {
    const url = 'https://github.com/TiiJeiJ8/constella'
    const electron = (window as Window & { electron?: { openExternal?: (u: string) => void } }).electron
    if (electron?.openExternal) {
        electron.openExternal(url)
    } else {
        window.open(url, '_blank')
    }
}

function openAuthorGithub(username: string) {
    const url = `https://github.com/${username}`
    const electron = (window as Window & { electron?: { openExternal?: (u: string) => void } }).electron
    if (electron?.openExternal) {
        electron.openExternal(url)
    } else {
        window.open(url, '_blank')
    }
}
</script>

<style scoped src="./AboutView.css"></style>
