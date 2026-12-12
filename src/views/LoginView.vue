<template>
    <div class="login-view">
        <WindowControls />
        <div class="control-buttons" :class="{ 'no-electron': !isElectron }">
            <button type="button" class="ctrl-btn" @click="toggleLanguage" :title="t('home.controls.language')" :aria-label="t('home.controls.language')">
                <span class="lang-text">{{ currentLocale === 'zh-CN' ? '中' : 'EN' }}</span>
            </button>
            <button type="button" class="ctrl-btn" @click="toggleTheme" :title="t('home.controls.theme')" :aria-label="t('home.controls.theme')">
                <SunnyIcon v-if="isDark" /><MoonIcon v-else />
            </button>
            <button type="button" class="ctrl-btn" @click="goBack" :title="t('login.controls.back')" :aria-label="t('login.controls.back')">
                <ChevronLeftIcon />
            </button>
        </div>
        <main class="main-content">
            <section class="login-card" aria-labelledby="login-title">
                <header class="card-heading">
                    <h1 id="login-title">{{ t('login.title') }}</h1>
                    <div class="connected-server">
                        <span class="connection-status"><span class="status-dot" aria-hidden="true"></span>{{ t('login.serverConnected') }}</span>
                        <span class="server-url" :title="serverUrl">{{ serverUrl }}</span>
                    </div>
                </header>
                <div class="avatar-section">
                    <div class="avatar-wrapper"><img :src="userAvatar" :alt="userIdValue" class="avatar-image" /></div>
                    <div class="user-info">
                        <div class="user-name" :title="userName">{{ userName }}</div>
                        <div class="user-id" :title="userIdValue">{{ userIdValue }}</div>
                    </div>
                </div>
                <form class="login-form" @submit.prevent="handleLogin" :aria-busy="isLoading">
                    <div class="input-group">
                        <label for="login-password" class="input-label">{{ t('login.password') }}</label>
                        <input id="login-password" ref="passwordInputRef" v-model="password" type="password" class="password-input"
                            :class="{ error: errorState?.field === 'password' }" :aria-invalid="errorState?.field === 'password'"
                            aria-describedby="login-status" :placeholder="t('login.passwordPlaceholder')"
                            :autocomplete="needsRegistrationConfirm ? 'new-password' : 'current-password'" :disabled="isLoading || loginSuccess" required />
                    </div>
                    <div v-if="needsRegistrationConfirm" class="input-group confirm-field">
                        <label for="login-confirm-password" class="input-label">{{ t('login.confirmPassword') }}</label>
                        <input id="login-confirm-password" ref="confirmPasswordInputRef" v-model="confirmPassword" type="password" class="password-input"
                            :class="{ error: errorState?.field === 'confirm' }" :aria-invalid="errorState?.field === 'confirm'"
                            aria-describedby="login-status" :placeholder="t('login.confirmPasswordPlaceholder')"
                            autocomplete="new-password" :disabled="isLoading || loginSuccess" required />
                    </div>
                    <div id="login-status" class="form-message" :class="{ 'is-error': !!loginError, 'is-success': loginSuccess }"
                        :role="loginError ? 'alert' : 'status'" aria-atomic="true">
                        <InfoCircleIcon class="message-icon" aria-hidden="true" />
                        <span>{{ loginError || (loginSuccess ? t('login.success') : loginHintText) }}</span>
                    </div>
                    <button type="submit" class="login-btn" :class="{ loading: isLoading, success: loginSuccess }"
                        :disabled="isLoading || !password || (needsRegistrationConfirm && !confirmPassword) || loginSuccess">
                        <span v-if="isLoading" class="loading-spinner" aria-hidden="true"></span>
                        <span>{{ isLoading ? t('login.submitting') : loginSuccess ? t('login.success') : needsRegistrationConfirm ? t('login.createAccount') : t('login.submit') }}</span>
                    </button>
                </form>
            </section>
        </main>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeftIcon, InfoCircleIcon, MoonIcon, SunnyIcon } from '@/components/icons'
import WindowControls from '@/components/base/WindowControls.vue'
import { apiService, type ApiResponse } from '@/services/api'
import { handleApiError } from '@/utils/errorHandler'
import { setAuthTokens, setStoredUser } from '@/utils/storage'
import { getStoredTheme, setTheme } from '@/utils/theme'

const { t, locale } = useI18n()
const emit = defineEmits<{ navigate: [view: string] }>()
const isElectron = !!window.electron
const isDark = ref(false)
const password = ref('')
const confirmPassword = ref('')
const isLoading = ref(false)
const loginSuccess = ref(false)
const needsRegistrationConfirm = ref(false)
const passwordInputRef = ref<HTMLInputElement | null>(null)
const confirmPasswordInputRef = ref<HTMLInputElement | null>(null)
type FieldError = 'password' | 'confirm' | null
const errorState = ref<{ key?: string; response?: ApiResponse; message?: string; field?: FieldError } | null>(null)
const loginError = computed(() => {
    const error = errorState.value
    if (!error) return ''
    return error.key ? t(error.key) : error.response ? handleApiError(error.response) : error.message || t('login.errors.unknown')
})
function readSettings(): Record<string, string> {
    try {
        const value = JSON.parse(localStorage.getItem('settings') || '{}')
        return value && typeof value === 'object' ? value : {}
    } catch { return {} }
}
const settings = readSettings()
const userIdValue = settings.userId || ''
const userAvatar = settings.avatar || ''
const serverUrl = localStorage.getItem('serverUrl') || apiService.getBaseUrl()
const currentLocale = computed(() => locale.value)
const userName = computed(() => settings.lastName && settings.firstName
    ? locale.value === 'zh-CN' ? `${settings.lastName}${settings.firstName}` : `${settings.firstName} ${settings.lastName}`
    : userIdValue)
const loginHintText = computed(() => t(needsRegistrationConfirm.value ? 'login.hintConfirm' : 'login.hint'))
let disposed = false
let successTimer: ReturnType<typeof setTimeout> | undefined

onMounted(() => {
    isDark.value = getStoredTheme() === 'dark'
    const focus = () => { if (!disposed) passwordInputRef.value?.focus({ preventScroll: true }) }
    if (window.__CONSTELLA_STARTUP__) window.__CONSTELLA_STARTUP__.whenRevealed(focus)
    else focus()
})
onBeforeUnmount(() => {
    disposed = true
    clearTimeout(successTimer)
})
function toggleLanguage() {
    locale.value = locale.value === 'zh-CN' ? 'en-US' : 'zh-CN'
    localStorage.setItem('locale', locale.value)
}
function toggleTheme() {
    isDark.value = !isDark.value
    setTheme(isDark.value ? 'dark' : 'light')
}
function goBack() { emit('navigate', 'home') }

async function handleLogin() {
    if (disposed || !password.value || isLoading.value || loginSuccess.value) return
    if (needsRegistrationConfirm.value && !confirmPassword.value) {
        errorState.value = { key: 'login.errors.confirmPasswordRequired', field: 'confirm' }
        return
    }
    if (needsRegistrationConfirm.value && password.value !== confirmPassword.value) {
        errorState.value = { key: 'login.errors.passwordMismatch', field: 'confirm' }
        confirmPasswordInputRef.value?.focus()
        return
    }
    errorState.value = null
    isLoading.value = true
    let focusConfirmation = false
    try {
        const submittedPassword = password.value
        let result = await apiService.login(userIdValue, submittedPassword)
        if (disposed) return
        if (!result.success && result.errorCode === 'AUTH_USER_NOT_FOUND') {
            if (!needsRegistrationConfirm.value) {
                needsRegistrationConfirm.value = true
                confirmPassword.value = ''
                focusConfirmation = true
                return
            }
            result = await apiService.register(userIdValue, settings.email || `${userIdValue}@constella.local`, submittedPassword)
            if (disposed) return
            if (!result.success && result.errorCode === 'AUTH_USERNAME_EXISTS') {
                needsRegistrationConfirm.value = false
                confirmPassword.value = ''
            }
        }
        if (!result.success) {
            const invalidPassword = result.errorCode === 'AUTH_INVALID_CREDENTIALS'
            if (invalidPassword) {
                needsRegistrationConfirm.value = false
                confirmPassword.value = ''
            }
            errorState.value = { response: result, field: invalidPassword ? 'password' : null }
            return
        }
        setAuthTokens({ accessToken: result.data?.access_token, refreshToken: result.data?.refresh_token })
        if (result.data?.user) setStoredUser(result.data.user)
        loginSuccess.value = true
        needsRegistrationConfirm.value = false
        confirmPassword.value = ''
        successTimer = setTimeout(() => { if (!disposed) emit('navigate', 'rooms') }, 1000)
    } catch (error: unknown) {
        if (!disposed) errorState.value = error instanceof Error ? { message: error.message } : { key: 'login.errors.unknown' }
    } finally {
        if (!disposed) {
            isLoading.value = false
            if (focusConfirmation) {
                await nextTick()
                if (!disposed) confirmPasswordInputRef.value?.focus()
            }
        }
    }
}
// Clear errors for user edits immediately. A queued watcher would run after
// finally clears loading, and could erase a new server error when the request
// itself resets the confirmation value (for example AUTH_USERNAME_EXISTS).
watch([password, confirmPassword], () => { if (!isLoading.value) errorState.value = null }, { flush: 'sync' })
</script>

<style scoped>
.login-view {
    width: 100%;
    height: 100%;
    position: relative;
    overflow: hidden;
    border-radius: 12px;
}
.control-buttons {
    position: fixed;
    top: 40px;
    right: 12px;
    display: flex;
    gap: 10px;
    z-index: 1000;
    -webkit-app-region: no-drag;
}
.control-buttons.no-electron {
    top: 12px;
}
.ctrl-btn {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--bg-secondary);
    border: 2px solid var(--border-color);
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: var(--shadow-sm);
    transition:
        background 0.16s,
        border-color 0.16s,
        color 0.16s;
    color: var(--text-primary);
}
.ctrl-btn svg {
    width: 20px;
    height: 20px;
}
.ctrl-btn:hover {
    background: var(--accent-primary);
    border-color: var(--accent-primary);
    color: #fff;
}
.ctrl-btn .lang-text {
    font-size: 13px;
    font-weight: 600;
}
.ctrl-btn:focus-visible,
.login-btn:focus-visible {
    outline: 2px solid var(--accent-primary);
    outline-offset: 3px;
}
.main-content {
    width: 100%;
    height: 100%;
    padding: 88px 20px 24px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
}
.login-card {
    width: min(460px, 100%);
    margin: auto 0;
    padding: 28px;
    border: 1px solid var(--border-light);
    border-radius: 18px;
    background: var(--bg-secondary);
    box-shadow: var(--shadow-lg);
    flex: 0 0 auto;
}
.card-heading {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-width: 0;
}
.card-heading h1 {
    font-size: 34px;
    line-height: 42px;
    letter-spacing: -0.8px;
    font-weight: 650;
    flex-shrink: 0;
    text-align: center;
}
.connected-server {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
}
.connection-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    white-space: nowrap;
    color: var(--text-tertiary);
    font-size: 11px;
    line-height: 15px;
}
.status-dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    background: var(--form-success-color);
    border-radius: 50%;
    flex-shrink: 0;
}
.server-url {
    font-size: 11px;
    line-height: 16px;
    color: var(--accent-primary);
    max-width: 100%;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.avatar-section {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    margin: 18px 0 20px;
    text-align: center;
}
.avatar-wrapper {
    width: 100px;
    height: 100px;
    border: 4px solid var(--accent-primary);
    border-radius: 50%;
    overflow: hidden;
    flex-shrink: 0;
    background: var(--bg-secondary);
    box-shadow: 0 4px 12px #0000001f;
}
.avatar-image {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}
:global([data-theme='dark'] .login-view .avatar-wrapper) {
    box-shadow: 0 4px 12px #00000066;
}
.user-info {
    min-width: 0;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
}
.user-name {
    max-width: 100%;
    font-size: 18px;
    line-height: 24px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.user-id {
    max-width: 100%;
    font-size: 13px;
    line-height: 20px;
    color: var(--text-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.input-label {
    display: block;
    margin-bottom: 6px;
    color: var(--text-secondary);
    font-size: 13px;
    line-height: 18px;
    font-weight: 600;
}
.password-input {
    display: block;
    width: 100%;
    min-width: 0;
    height: 46px;
    border: 1.5px solid var(--border-color);
    border-radius: 10px;
    background: var(--bg-primary);
    color: var(--text-primary);
    padding: 0 14px;
    font-size: 15px;
    transition:
        border-color 0.16s,
        box-shadow 0.16s;
}
.password-input::placeholder {
    color: var(--text-tertiary);
    font-size: 13px;
}
.password-input:focus {
    outline: none;
    border-color: var(--accent-primary);
    box-shadow: 0 0 0 3px rgba(var(--accent-primary-rgb), 0.14);
}
.password-input.error {
    border-color: var(--form-error-color);
}
.password-input.error:focus {
    box-shadow: 0 0 0 3px rgba(var(--form-error-rgb), 0.14);
}
.password-input:disabled {
    opacity: 0.65;
}
.confirm-field {
    margin-top: 12px;
}
.form-message {
    margin-top: 12px;
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--bg-tertiary);
    color: var(--text-secondary);
    font-size: 12px;
    line-height: 18px;
}
.message-icon {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    margin-top: 1px;
    color: var(--text-tertiary);
}
.form-message.is-error {
    background: rgba(var(--form-error-rgb), 0.1);
    color: var(--form-error-color);
}
.form-message.is-error .message-icon {
    color: var(--form-error-color);
}
.form-message.is-success {
    color: var(--form-success-color);
}
.login-btn {
    height: 46px;
    width: 100%;
    margin-top: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    border: 0;
    border-radius: 10px;
    background: var(--accent-primary);
    color: #fff;
    font-size: 14px;
    line-height: 20px;
    font-weight: 600;
    transition:
        background 0.16s,
        opacity 0.16s;
}
.login-btn:hover:not(:disabled) {
    background: var(--accent-hover);
}
.login-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}
.login-btn.success {
    background: var(--form-success-color);
    opacity: 1;
}
.loading-spinner {
    width: 16px;
    height: 16px;
    border: 2px solid #ffffff65;
    border-top-color: #fff;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    flex-shrink: 0;
}
@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}
@media (max-height: 660px) {
    .main-content {
        padding-bottom: 16px;
    }
    .login-card {
        padding: 24px;
    }
    .card-heading h1 {
        font-size: 30px;
        line-height: 36px;
    }
    .avatar-section {
        margin: 12px 0;
        gap: 8px;
    }
    .avatar-wrapper {
        width: 72px;
        height: 72px;
    }
    .user-info {
        gap: 4px;
    }
    .user-name {
        font-size: 16px;
        line-height: 20px;
    }
    .user-id {
        font-size: 12px;
        line-height: 16px;
    }
    .password-input,
    .login-btn {
        height: 44px;
    }
    .confirm-field,
    .form-message {
        margin-top: 8px;
    }
    .form-message,
    .form-message.is-error {
        padding: 0;
        background: transparent;
    }
    .login-btn {
        margin-top: 10px;
    }
}
@media (max-width: 520px) {
    .main-content {
        padding-left: 16px;
        padding-right: 16px;
    }
    .login-card {
        padding: 24px;
    }
    .control-buttons {
        gap: 8px;
    }
    .ctrl-btn {
        width: 36px;
        height: 36px;
    }
    .password-input {
        font-size: 16px;
    }
}
@media (max-width: 360px) {
    .login-card {
        padding: 20px;
    }
    .avatar-section {
        margin-top: 10px;
    }
}
@media (max-width: 360px) and (max-height: 660px) {
    .avatar-wrapper {
        width: 64px;
        height: 64px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .ctrl-btn,
    .password-input,
    .login-btn {
        transition: none;
    }
}
</style>
