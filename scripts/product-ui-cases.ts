import { createApp, h, nextTick, reactive } from 'vue'
import ContextMenu from '../src/components/base/ContextMenu.vue'
import UpdateNotice from '../src/components/base/UpdateNotice.vue'
import SettingsPanel from '../src/components/base/SettingsPanel.vue'
import AboutView from '../src/views/AboutView.vue'
import { i18n } from '../src/locales'
import {
    extractReleaseSummary, readUpdateReminderPreferences, saveUpdateReminderPreferences,
    shouldShowAutomaticUpdateNotice
} from '../src/utils/releaseUpdates'
import { clearCanvasSession, readCanvasSession, saveCanvasSession } from '../src/utils/canvasSession'
import '../src/style.css'

function assert(condition: unknown, label: string): asserts condition {
    if (!condition) throw new Error(label)
}
// Hidden Chromium windows may suppress animation frames. Vue's update queue
// plus a timer covers DOM/focus work without depending on compositor visibility.
const settle = async () => { await nextTick(); await new Promise(resolve => setTimeout(resolve, 40)) }
const key = (value: string) => {
    const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
    window.dispatchEvent(event)
    return event
}
// Dispatch from the focused DOM element so document-level capture listeners
// participate, as they do for real keyboard input in stacked dialogs.
const focusedKey = (value: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key: value, shiftKey, bubbles: true, cancelable: true })
    ;(document.activeElement || document.body).dispatchEvent(event)
    return event
}
const until = async (condition: () => boolean, message: string) => {
    const deadline = Date.now() + 3000
    while (!condition() && Date.now() < deadline) await settle()
    assert(condition(), message)
}

let snapshotApp: ReturnType<typeof createApp> | null = null
export async function showUpdateSnapshot(locale: string, theme: string) {
    snapshotApp?.unmount()
    document.documentElement.setAttribute('data-theme', theme)
    const host = document.createElement('div'); document.body.append(host)
    snapshotApp = createApp(UpdateNotice, { modelValue: true, locale, update: {
        currentVersion: '1.4.2', latestVersion: '1.5.0', publishedAt: '2026-12-01T00:00:00Z',
        summary: locale === 'zh-CN' ? ['• 图片查看器支持缩放、平移和原图缓存。', '• 改善多人文本协作与离线恢复。'] : ['• Zoom, pan and cache original images in the image viewer.', '• Improved collaborative editing and offline recovery.'],
        releaseTag: 'v1.5.0', releaseUrl: 'https://github.com/TiiJeiJ8/Constella/releases/tag/v1.5.0'
    } })
    snapshotApp.mount(host); await settle()
}

export async function run(capture: (name: string) => Promise<void> = async () => {}) {
    document.documentElement.setAttribute('data-theme', 'light')
    const root = document.createElement('div')
    document.body.append(root)
    const menu = reactive({ open: false, x: innerWidth - 1, y: innerHeight - 1 })
    const selections: string[] = []
    let dismissals = 0
    const app = createApp({ render: () => h(ContextMenu, {
        ...menu,
        items: [{ id: 'first', label: 'Copy' }, { id: 'disabled', label: 'Disabled', disabled: true }, { id: 'last', label: 'Delete', danger: true }],
        onSelect: (id: string) => selections.push(id),
        onDismiss: () => { dismissals++; menu.open = false }
    }) })
    app.mount(root)
    await settle()
    for (const value of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape']) {
        assert(!key(value).defaultPrevented, `Closed menu consumed ${value}`)
    }
    assert(!selections.length && dismissals === 0, 'Closed menu activated actions')
    menu.open = true
    await settle()
    const box = document.querySelector('.ct-context-menu')!.getBoundingClientRect()
    assert(box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, 'Menu overflowed screen edge')
    assert(document.activeElement?.textContent?.includes('Copy'), 'Initial menu focus missing')
    await capture('menu-edge-light')
    assert(key('ArrowDown').defaultPrevented, 'Open menu did not handle ArrowDown')
    assert(document.activeElement?.textContent?.includes('Delete'), 'Disabled item was not skipped')
    key('Home'); assert(document.activeElement?.textContent?.includes('Copy'), 'Home focus failed')
    key('End'); key('Enter')
    await settle()
    assert(selections.join(',') === 'last' && !menu.open, 'Enter did not select and close menu')
    menu.open = true; await settle(); key('Escape'); await settle()
    assert(!menu.open && selections.length === 1, 'Escape selected an action')
    menu.open = true; await settle()
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await settle(); assert(!menu.open, 'Outside click did not close menu')
    app.unmount(); root.remove()

    const updateRoot = document.createElement('div'); document.body.append(updateRoot)
    const state = reactive({ modelValue: true, locale: 'zh-CN' })
    const actions: Array<{ action: string; remindTomorrow: boolean; ignoreVersion: boolean; version: string }> = []
    const update = {
        currentVersion: '1.4.2', latestVersion: '1.5.0', publishedAt: '2026-12-01T00:00:00Z',
        summary: ['<img src=x onerror=window.__unsafe=1>', '**literal**'], releaseTag: 'v1.5.0',
        releaseUrl: 'https://github.com/TiiJeiJ8/Constella/releases/tag/v1.5.0'
    }
    const updateApp = createApp({ render: () => h(UpdateNotice, {
        ...state, update,
        onDismiss: (value: object) => { actions.push({ action: 'dismiss', ...value } as typeof actions[number]); state.modelValue = false },
        onOpenRelease: (value: object) => { actions.push({ action: 'release', ...value } as typeof actions[number]); state.modelValue = false }
    }) })
    updateApp.mount(updateRoot); await settle()
    assert(document.querySelector('.update-dialog h2')?.textContent === '发现新版本', 'Chinese update dialog missing')
    assert(document.querySelectorAll('.update-notes img,.update-notes script').length === 0, 'Release text created unsafe HTML')
    await capture('update-zh-light')
    const checks = Array.from(document.querySelectorAll<HTMLInputElement>('.update-reminders input'))
    checks.forEach(input => input.click())
    document.querySelector<HTMLButtonElement>('.update-button.secondary')!.click()
    await settle()
    assert(actions[0]?.remindTomorrow && actions[0]?.ignoreVersion && actions[0]?.version === '1.5.0', 'Reminder choices missing')
    saveUpdateReminderPreferences({ remindAfterDate: '2026-12-01', ignoredVersion: '1.5.0' })
    const persisted = readUpdateReminderPreferences()
    assert(!shouldShowAutomaticUpdateNotice(persisted, '1.5.0', new Date(2026, 11, 2)), 'Ignored release reappeared')
    assert(shouldShowAutomaticUpdateNotice(persisted, '1.5.1', new Date(2026, 11, 2)), 'New release was suppressed')
    state.locale = 'en-US'; state.modelValue = true
    await settle()
    assert(document.querySelector('.update-dialog h2')?.textContent === 'A new version is available', 'English dialog missing')
    document.documentElement.setAttribute('data-theme', 'dark')
    await capture('update-en-dark')
    assert(Array.from(document.querySelectorAll<HTMLInputElement>('.update-reminders input')).every(input => !input.checked), 'Reminder choices leaked into reopened dialog')
    document.querySelector<HTMLButtonElement>('.update-button.primary')!.click()
    await settle(); assert(actions[1]?.action === 'release', 'Full release action missing')

    state.modelValue = true; await settle()
    document.querySelector<HTMLButtonElement>('.update-close')!.click()
    await settle()
    assert(actions[2]?.action === 'dismiss' && !state.modelValue, 'Update close button did not dismiss the dialog')

    state.modelValue = true; await settle()
    key('Escape'); await settle()
    assert(actions[3]?.action === 'dismiss' && !state.modelValue, 'Escape did not dismiss the update dialog')

    state.modelValue = true; await settle()
    document.querySelector<HTMLElement>('.update-overlay')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    assert(actions[4]?.action === 'dismiss' && !state.modelValue, 'Clicking the update overlay did not dismiss the dialog')
    updateApp.unmount(); updateRoot.remove()
    await until(() => !document.querySelector('.update-overlay'), 'Unmounted update fixture did not finish leaving')

    const stackRoot = document.createElement('div'); document.body.append(stackRoot)
    const settingsOpener = document.createElement('button')
    settingsOpener.textContent = 'Open settings fixture'
    document.body.append(settingsOpener)
    const stack = reactive({ settingsOpen: false, updateOpen: false })
    let updateDismissals = 0
    let settingsDismissals = 0
    const stackApp = createApp({ render: () => [
        h(SettingsPanel, {
            modelValue: stack.settingsOpen,
            'onUpdate:modelValue': (visible: boolean) => {
                if (!visible && stack.settingsOpen) settingsDismissals++
                stack.settingsOpen = visible
            }
        }),
        h(UpdateNotice, {
            modelValue: stack.updateOpen, update, locale: 'zh-CN',
            onDismiss: () => { updateDismissals++; stack.updateOpen = false }
        })
    ] })
    stackApp.use(i18n); stackApp.mount(stackRoot); await settle()
    settingsOpener.focus()
    stack.settingsOpen = true; await settle()
    const settingsDialog = document.querySelector<HTMLElement>('.settings-panel')!
    assert(document.activeElement === settingsDialog, 'Production settings focus trap was not activated')
    const updateOpener = settingsDialog.querySelector<HTMLButtonElement>('.nav-item')!
    updateOpener.focus()
    stack.updateOpen = true; await settle()
    const updateDialog = document.querySelector<HTMLElement>('.update-dialog')!
    const updateClose = updateDialog.querySelector<HTMLButtonElement>('.update-close')!
    const updateLast = updateDialog.querySelector<HTMLButtonElement>('.update-button.primary')!
    assert(document.activeElement === updateDialog, 'Update dialog did not receive initial focus above settings')
    assert(getComputedStyle(document.querySelector('.update-overlay')!).getPropertyValue('-webkit-app-region') === 'no-drag', 'Update overlay did not subtract native drag regions')
    assert(getComputedStyle(settingsDialog.querySelector('.settings-header')!).getPropertyValue('-webkit-app-region') === 'drag', 'Stacked fixture did not retain the production settings drag region')
    updateDialog.querySelector<HTMLElement>('.update-notes')!.click(); await settle()
    assert(stack.updateOpen && updateDismissals === 0, 'Clicking update content dismissed the dialog')

    updateClose.focus()
    assert(focusedKey('Tab', true).defaultPrevented && document.activeElement === updateLast, 'Update Shift+Tab escaped into the underlying settings dialog')
    assert(focusedKey('Tab').defaultPrevented && document.activeElement === updateClose, 'Update Tab did not wrap to its first control')
    const updateCheckbox = updateDialog.querySelector<HTMLInputElement>('input')!
    updateCheckbox.focus()
    assert(!focusedKey('Tab').defaultPrevented && document.activeElement === updateCheckbox, 'Underlying settings trapped a Tab between update controls')
    updateOpener.focus()
    assert(focusedKey('Tab').defaultPrevented && document.activeElement === updateClose, 'Update dialog did not recover keyboard focus from the underlying settings')
    assert(focusedKey('Escape').defaultPrevented, 'Update Escape did not consume the key')
    await until(() => !document.querySelector('.update-overlay'), 'Update leave transition did not finish')
    assert(updateDismissals === 1 && stack.settingsOpen && settingsDismissals === 0, 'One Escape closed settings instead of only the top update dialog')
    assert(document.activeElement === updateOpener, 'Closing the update dialog did not restore its settings opener focus')

    stack.updateOpen = true; await settle()
    document.querySelector<HTMLButtonElement>('.update-close')!.click()
    await until(() => !document.querySelector('.update-overlay'), 'Update close-button transition did not finish')
    assert(updateDismissals === 2 && stack.settingsOpen && settingsDismissals === 0, 'Stacked update close button closed the underlying settings')
    assert(document.activeElement === updateOpener, 'Update close button did not restore its opener focus')

    stack.updateOpen = true; await settle()
    document.querySelector<HTMLButtonElement>('.update-close')!.focus()
    document.querySelector<HTMLButtonElement>('.update-close')!.click()
    await settle()
    assert(Boolean(document.querySelector('.update-overlay.overlay-fade-leave-active')), 'Rapid-reopen fixture missed the update leave transition')
    stack.updateOpen = true; await settle()
    assert(document.activeElement === document.querySelector('.update-overlay:not(.overlay-fade-leave-active) .update-dialog'), 'Reopened update dialog did not receive focus')
    document.querySelector<HTMLButtonElement>('.update-close')!.click()
    await until(() => !document.querySelector('.update-overlay'), 'Rapidly reopened update leave transition did not finish')
    assert(document.activeElement === updateOpener, 'Rapidly reopening update during its leave transition lost the original opener focus')
    assert(updateDismissals === 4 && stack.settingsOpen && settingsDismissals === 0, 'Rapid update reopen affected the underlying settings dialog')
    assert(focusedKey('Escape').defaultPrevented, 'Closed update dialog blocked settings Escape handling')
    await until(() => !document.querySelector('.settings-overlay'), 'Settings leave transition did not finish')
    assert(!stack.settingsOpen && settingsDismissals === 1 && updateDismissals === 4, 'Closed update dialog retained keyboard ownership')
    assert(document.activeElement === settingsOpener, 'Settings did not restore its external opener focus')
    for (const value of ['Escape', 'Tab']) {
        assert(!focusedKey(value).defaultPrevented, `Closed update dialog consumed ${value}`)
    }
    stackApp.unmount(); stackRoot.remove(); settingsOpener.remove()

    const assertNoSingletonFeatureRow = (items: Element[], label: string) => {
        const rows = new Map<number, number>()
        items.forEach(item => {
            const rowTop = Math.round(item.getBoundingClientRect().top)
            rows.set(rowTop, (rows.get(rowTop) || 0) + 1)
        })
        assert(Array.from(rows.values()).every(count => count > 1), `${label} has a singleton feature row`)
    }

    const aboutRoot = document.createElement('div'); document.body.append(aboutRoot)
    const aboutApp = createApp(AboutView, { onNavigate: () => {} })
    aboutApp.use(i18n); aboutApp.mount(aboutRoot); await settle()
    const assertAboutFeatures = (locale: string, expected: string) => {
        const items = Array.from(document.querySelectorAll('.about-view .feature-item'))
        assert(items.length === 6, `About view feature count changed for ${locale}`)
        assert(items.length % 2 === 0, `About view feature count is odd for ${locale}`)
        assertNoSingletonFeatureRow(items, `About view (${locale})`)
        assert(items.every(item => item.textContent?.trim()), `About view has an empty feature for ${locale}`)
        assert(document.querySelector('.about-view .feature-graph'), `About view Graph icon missing for ${locale}`)
        assert(!document.body.textContent?.includes(locale === 'zh-CN' ? '资源与快照工作流' : 'Assets and snapshots workflow'), `About view retained replaced feature for ${locale}`)
        assert(document.body.textContent?.includes(expected), `About view Graph label missing for ${locale}`)
    }
    i18n.global.locale.value = 'zh-CN'; await settle(); assertAboutFeatures('zh-CN', 'Graph 图谱视图')
    i18n.global.locale.value = 'en-US'; await new Promise(resolve => setTimeout(resolve, 350)); await settle()
    assertAboutFeatures('en-US', 'Graph view')
    aboutApp.unmount(); aboutRoot.remove()

    const settingsRoot = document.createElement('div'); document.body.append(settingsRoot)
    const settingsState = reactive({ modelValue: true })
    const settingsAboutApp = createApp({ render: () => h(SettingsPanel, {
        modelValue: settingsState.modelValue,
        'onUpdate:modelValue': (visible: boolean) => { settingsState.modelValue = visible }
    }) })
    settingsAboutApp.use(i18n); settingsAboutApp.mount(settingsRoot); await settle()
    const aboutNav = document.querySelector<HTMLButtonElement>('[aria-controls="settings-section-about"]')!
    aboutNav.click(); await settle()
    const assertSettingsFeatures = (locale: string, expected: string) => {
        const items = Array.from(document.querySelectorAll('#settings-section-about .about-feature-item'))
        assert(items.length === 6, `Settings About feature count changed for ${locale}`)
        assert(items.length % 2 === 0, `Settings About feature count is odd for ${locale}`)
        assertNoSingletonFeatureRow(items, `Settings About (${locale})`)
        assert(items.every(item => item.textContent?.trim()), `Settings About has an empty feature for ${locale}`)
        assert(document.body.textContent?.includes(expected), `Settings About Graph label missing for ${locale}`)
        assert(!document.body.textContent?.includes(locale === 'zh-CN' ? '资源与快照工作流' : 'Assets and snapshots workflow'), `Settings About retained replaced feature for ${locale}`)
    }
    i18n.global.locale.value = 'zh-CN'; await settle(); assertSettingsFeatures('zh-CN', 'Graph 图谱视图')
    i18n.global.locale.value = 'en-US'; await settle(); assertSettingsFeatures('en-US', 'Graph view')
    settingsAboutApp.unmount(); settingsRoot.remove(); i18n.global.locale.value = 'zh-CN'

    const scope = { serverUrl: 'https://server.test/', userId: 'test-user' }
    saveCanvasSession(scope, 'offline-room')
    assert(readCanvasSession(scope) === 'offline-room', 'Canvas session not persisted')
    assert(!readCanvasSession({ ...scope, userId: 'another-user' }), 'Canvas session crossed user boundary')
    assert(!readCanvasSession({ ...scope, serverUrl: 'https://other.test' }), 'Canvas session crossed server boundary')
    clearCanvasSession(); assert(!readCanvasSession(scope), 'Canvas session not cleared')
    assert(extractReleaseSummary("## What's changed\n- viewer\n## Downloads\nignored", 'en-US').join() === '• viewer', 'English section extraction failed')
    return { menuKeyboard: true, menuClosedKeyboard: true, menuEdgePosition: true, menuOutsideEscape: true,
        releaseDialogLocales: true, safeReleaseText: true, reminderPersistence: true, manualReopen: true,
        updateCloseButton: true, updateEscapeDismiss: true, updateOverlayDismiss: true,
        updateNoDragRegion: true, stackedUpdateKeyboard: true, updateFocusRestoration: true,
        updateClosedKeyboard: true, updateContentClick: true, updateRapidReopenFocus: true, canvasSessionIsolation: true,
        aboutViewFeatures: true, settingsAboutFeatures: true }
}
