import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import VueKonva from 'vue-konva'
import CanvasView from '../src/views/CanvasView.vue'
import SettingsPanel from '../src/components/base/SettingsPanel.vue'
import { i18n } from '../src/locales'
import { pluginRegistry } from '../src/plugins'
import { registerPlugins, reloadPlugins } from '../src/plugins/register'
import { installPluginPackage, addDevelopmentPlugin, setInstalledPluginEnabled, setDevelopmentPluginEnabled } from '../src/plugins/installed'
import { fixtureRooms, useCanvasRoom as fixtureRoom } from './validate-hover-preview-view-room'
import { apiService } from '../src/services/api'
import { setAuthTokens, setStoredUser } from '../src/utils/storage'
import { ensureAiRuntime, getAiProviderStore } from '../src/features/ai/runtime'
import { currentAiIdentity } from '../src/features/ai/identity'
import { aiRoomTasks } from '../src/features/ai/roomTasksRuntime'
import '../src/style.css'

export function useCanvasRoom(options: any) {
    const room = fixtureRoom(options)
    Object.assign(room.awareness, { updateViewMode() {}, updateHoveredNode() {} })
    room.refreshRoomPermissions = async () => true
    return room
}

function assert(value: unknown, message: string): asserts value {
    if (!value) throw Error(message)
}
async function settle() {
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}
async function until(check: () => unknown, label: string) {
    const end = Date.now() + 20000
    while (Date.now() < end) {
        if (check()) return
        await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw Error('Provider UI timeout: ' + label)
}
function revealControl(element: Element): void {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) parent.open = true
}
function button(text: string, parent: ParentNode = document): HTMLButtonElement {
    const result = [...parent.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.textContent?.trim() === text || item.getAttribute('aria-label') === text))
    assert(result, 'Expected visible button: ' + text)
    revealControl(result)
    return result
}
function change(selector: string, value: string) {
    const input = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)
    assert(input, 'Expected formal input: ' + selector)
    revealControl(input)
    input.value = value
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}
function pane(): HTMLElement {
    const result = [...document.querySelectorAll<HTMLElement>('.ai-workspace-pane')].find(item => item.getBoundingClientRect().width > 0)
    assert(result, 'Expected visible formal AI pane')
    return result
}

let mounted: ReturnType<typeof createApp> | null = null
let view: any
let room: any
const settingsOpen = ref(false)
const roomId = 'ai-provider-ui-fixture'
const renderingErrors: string[] = []
let writes = 0

export async function setup(origin: string) {
    localStorage.setItem('settings', JSON.stringify({ developerMode: true, language: 'zh-CN', theme: 'light', userId: 'synthetic-user', firstName: 'Synthetic', lastName: 'Test', avatar: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="%23667eea"/></svg>') }))
    localStorage.setItem('serverUrl', origin)
    apiService.setBaseUrl(origin)
    setStoredUser({ id: 'provider-ui-user', username: 'synthetic-user' })
    setAuthTokens({ accessToken: 'synthetic-auth-provider-ui-user' })
    await ensureAiRuntime()
    assert(currentAiIdentity.value?.userId === 'provider-ui-user', 'Runtime must verify authenticated identity through actual HTTP')
    assert(getAiProviderStore(), 'Runtime must open the actual desktop or Web bridge')
    i18n.global.locale.value = 'zh-CN'
    await registerPlugins()
    const host = document.createElement('div')
    host.style.cssText = 'position:absolute;inset:0'
    document.body.append(host)
    const Root = defineComponent({ setup: () => () => [
        h(CanvasView, { ref: (value: unknown) => { view = value }, roomId }),
        h(SettingsPanel, { modelValue: settingsOpen.value, initialCategory: 'ai', 'onUpdate:modelValue': (value: boolean) => { settingsOpen.value = value } })
    ] })
    mounted = createApp(Root).use(i18n).use(VueKonva)
    mounted.config.errorHandler = error => renderingErrors.push(String(error))
    mounted.mount(host)
    room = fixtureRooms.get(roomId)
    assert(room, 'Formal Canvas must create the synthetic Y.Doc room')
    room.doc.transact(() => {
        for (const [id, kind, data, x, y] of [
            ['first', 'text', '合成材料：发布前核对登录与断网恢复。', 130, 180],
            ['second', 'markdown', '# 合成进展\n\n登录已验证，断网恢复待验证。', 490, 180],
            ['card', 'notice-card', '外部通知内容不得进入生成材料。', 130, 430]
        ] as const) room.nodes.createNode({ id, x, y, width: 265, height: 155, fill: '#f4f5fa', stroke: '#aab3ce', content: { kind, data, displayMode: 'full', ...(id === 'card' ? { metadata: { title: '器材提醒', tone: 'info', hostOnly: true } } : {}) } })
        room.edges.createEdge({ sourceId: 'first', targetId: 'second', label: '上线前核对', type: 'straight', color: '#667eea', strokeWidth: 2, startArrow: 'none', endArrow: 'arrow', relationKind: 'parent-child' })
    })
    room.doc.getMap('nodes').observeDeep(() => writes++)
    room.doc.getMap('edges').observeDeep(() => writes++)
    await settle()
    assert(renderingErrors.length === 0, 'Formal components must mount without exceptions: ' + renderingErrors.join(';'))
    return { actualCanvas: true, actualSettings: true, identityVerified: true, desktop: Boolean(window.electron?.aiClient) }
}
export async function openSettings() {
    settingsOpen.value = true
    await settle()
    await until(() => document.querySelector('.ai-provider-settings [name="connection-name"]'), 'formal provider settings')
}
export async function closeSettings() {
    document.querySelector<HTMLButtonElement>('.settings-panel .close-btn')!.click()
    await settle()
    await until(() => !document.querySelector('.settings-overlay'), 'settings close')
}
export async function saveConnection(name: string, baseUrl: string, key: string) {
    document.querySelector<HTMLButtonElement>('.ai-add-connection')!.click()
    await nextTick()
    change('[name="connection-name"]', name)
    change('[name="base-url"]', baseUrl)
    change('[name="api-key"]', key)
    await nextTick()
    const save = document.querySelector<HTMLButtonElement>('.ai-save-connection')
    assert(save && !save.disabled, 'Formal connection must be ready to save')
    save.click()
    await until(() => getAiProviderStore()?.connections.value.find(item => item.name === name)?.catalogState === 'complete', 'saved connection complete catalog')
    await settle()
    const connection = getAiProviderStore()!.connections.value.find(item => item.name === name)!
    assert(document.querySelector<HTMLInputElement>('[name="api-key"]')?.value === '', 'Plaintext key input must clear after saving')
    assert(connection.models.length === 2 && connection.models.every(model => !model.enabled), 'Catalog adds candidates without enabling them')
    return { id: connection.id, modelCount: connection.models.length, keyInputCleared: true, persistence: connection.persistence }
}
export async function selectConnection(id: string) {
    document.querySelector<HTMLButtonElement>('.ai-connection-card[data-connection-id="' + id + '"]')!.click()
    await settle()
}
export async function enableModel(modelId: string, makeDefault = false) {
    const row = document.querySelector<HTMLElement>('.ai-model-row[data-model-id="' + modelId + '"]')
    assert(row, 'Expected model from the actual catalog')
    const checkbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    if (!checkbox.checked) checkbox.click()
    await nextTick()
    if (makeDefault) row.querySelector<HTMLButtonElement>('.ai-default-model')!.click()
    await settle()
}
export async function prepareTest(modelId: string) {
    const control = document.querySelector<HTMLButtonElement>('.ai-model-row[data-model-id="' + modelId + '"] .ai-test-model')!
    revealControl(control)
    control.click()
    await settle()
    assert(document.querySelector('.ai-provider-test-confirm'), 'Formal test must show cost and full-message preview before sending')
}
export async function cancelTest() {
    document.querySelector<HTMLButtonElement>('.ai-cancel-test')!.click()
    await settle()
}
export async function confirmTest() {
    const confirm = document.querySelector<HTMLButtonElement>('.ai-confirm-test')!
    confirm.click()
    confirm.click()
    await until(() => document.querySelector('.ai-model-row')?.textContent?.includes('文字测试通过'), 'single confirmed model test')
    return { oneVersionConfirmedTwice: true, passed: true }
}
function fire(id: string, type: string, shiftKey = false) {
    const stage = view.$refs.canvasStageRef.getStage()
    const node = stage.findOne((item: any) => item.getAttr('nodeId') === id)
    assert(node, 'Expected formal canvas node: ' + id)
    node.fire(type, { evt: new MouseEvent(type, { button: 0, shiftKey }) })
}
export async function beginTask() {
    for (const [index, id] of ['first', 'second', 'card'].entries()) fire(id, 'click', index > 0)
    await settle()
    const tab = document.querySelector<HTMLButtonElement>('.canvas-assistant-orb')
    assert(tab, 'Formal AI tab must exist')
    tab.click()
    await until(() => [...document.querySelectorAll<HTMLElement>('.ai-workspace-pane')].some(item => item.getBoundingClientRect().width > 0), 'AI tab transition')
    const workspace = aiRoomTasks.workspace(roomId)!
    await workspace.createTask(['first', 'second', 'card'].map(nodeId => ({ nodeId })), 'canvas', { task: '整理所选材料' })
    change('.ai-instruction', workspace.activeTask()!.taskText)
    await settle()
    const body = workspace.activeTask()!.preview!.request.body
    const request = JSON.parse(body)
    const input = JSON.parse(request.messages[1].content)
    assert(input.materials.length === 2, 'Mixed selection must exclude the external notice card')
    assert(!body.includes('外部通知内容'), 'External card content must not enter the real network body')
    assert(pane().dataset.activeTaskId === workspace.activeTask()!.id, 'The prepared task is visible in the assistant')
    return { body, taskId: pane().dataset.activeTaskId, model: request.model }
}
export async function confirmTask() {
    const confirm = pane().querySelector<HTMLButtonElement>('.ai-send-button')!
    confirm.click()
    confirm.click()
    await until(() => pane().textContent?.includes('host-private-generated'), 'real HTTP stream initial body')
}
export async function finishTask(expectedId: string) {
    await until(() => pane().textContent?.includes('host-private-generated-draft-complete'), 'real HTTP stream complete body')
    assert(pane().dataset.activeTaskId === expectedId, 'Plugin operations must preserve the original AI task')
    assert(!pane().textContent?.includes('本地演示 · 模拟结果'), 'Formal task must use configured client HTTP rather than demo transport')
    return { completed: true, taskPreserved: true }
}
export async function beginEditorTask(kind: 'text' | 'markdown') {
    const id = kind === 'text' ? 'first' : 'second'
    for (const type of ['click', 'click', 'dblclick']) fire(id, type)
    const prefix = kind === 'text' ? '.text-next' : '.md-next'
    await until(() => document.querySelector(prefix + '-layer'), 'formal ' + kind + ' editor')
    await until(() => { const target = document.querySelector<HTMLButtonElement>(prefix + '-ai-ask'); return target && !target.disabled }, 'editor full text ready')
    const target = document.querySelector<HTMLButtonElement>(prefix + '-ai-ask')!
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }))
    target.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, bubbles: true }))
    await until(() => document.querySelector('.canvas-assistant')?.getAttribute('data-motion-state') === 'open', 'editor companion open')
    const workspace = aiRoomTasks.workspace(roomId)!
    await until(() => workspace.activeTask()?.phase === 'ready', 'editor internally prepared request')
    change('.ai-instruction', workspace.activeTask()!.taskText)
    await settle()
    assert(document.querySelector('.canvas-assistant.editor-companion'), 'Editor must show the shared floating workspace')
    const body = workspace.activeTask()!.preview!.request.body
    const request = JSON.parse(body)
    const input = JSON.parse(request.messages[1].content)
    const expectedText = kind === 'text' ? '合成材料：发布前核对登录与断网恢复。' : '合成进展\n\n登录已验证，断网恢复待验证。'
    assert(input.materials.length === 1 && input.materials[0].text.trim() === expectedText, 'Editor must preview the visible text of only its full current source')
    assert(pane().dataset.activeTaskId === workspace.activeTask()!.id, 'The prepared editor task is visible in the assistant')
    return { body, taskId: pane().dataset.activeTaskId, actualEditor: kind, ...(kind === 'markdown' ? { actualMuya: Boolean(document.querySelector('.md-next-editor .mu-content')) } : {}) }
}
export async function stopTask(taskId: string) {
    assert(pane().dataset.activeTaskId === taskId, 'The running editor task must remain selected')
    button('停止', pane()).click()
    await until(() => pane().querySelector('.ai-result-status')?.textContent?.includes('生成未完成'), 'actual stopped stream state')
    await settle()
    return taskResult()
}
export function taskResult() {
    return { taskId: pane().dataset.activeTaskId, status: pane().querySelector('.ai-result-status')?.textContent, body: pane().querySelector('.ai-draft-body')?.textContent?.trim() || '' }
}
export async function closeEditor(kind: 'text' | 'markdown') {
    const prefix = kind === 'text' ? '.text-next' : '.md-next'
    document.querySelector<HTMLButtonElement>(prefix + '-close')!.click()
    await until(() => !document.querySelector(prefix + '-layer'), 'formal editor close')
    await settle()
}
let previousRenderer: unknown
export function captureRenderer() { previousRenderer = pluginRegistry.get('notice-card')?.renderer }
export async function waitRendererReload() {
    await until(() => pluginRegistry.get('notice-card')?.renderer !== previousRenderer && document.querySelector('iframe[data-plugin-view="renderer"]'), 'real development watch reload')
    await settle()
}
export async function loadPlugin(source: 'installed' | 'development', location: string) {
    const record = await (source === 'installed' ? installPluginPackage(location) : addDevelopmentPlugin(location))
    await reloadPlugins()
    await until(() => document.querySelector('iframe[data-plugin-view="renderer"]'), 'actual original plugin renderer')
    return record
}
export async function enablePlugin(source: 'installed' | 'development', enabled: boolean) {
    await (source === 'installed' ? setInstalledPluginEnabled('dev.constella.notice-card', enabled) : setDevelopmentPluginEnabled('dev.constella.notice-card', enabled))
    await reloadPlugins()
    await settle()
}
export async function reload() { await reloadPlugins(); await settle() }
export async function openCard() {
    for (const type of ['click', 'click', 'dblclick']) fire('card', type)
    await until(() => document.querySelector('iframe[data-plugin-view="editor"]'), 'actual plugin editor')
}
export async function closeCard() {
    document.querySelector<HTMLButtonElement>('.external-plugin-editor > button')?.click()
    await settle()
}
export function snapshot() {
    const store = getAiProviderStore()
    const card = JSON.parse(JSON.stringify(room.nodes.getNode('card')?.content || null))
    return { writes, renderingErrors, defaultKey: store?.defaultModelKey.value, connections: store?.connections.value.map(connection => ({ id: connection.id, name: connection.name, hasKey: connection.hasKey, persistence: connection.persistence, models: connection.models.map(model => ({ id: model.id, enabled: model.enabled, available: model.available })) })), card, iframeCount: document.querySelectorAll('iframe[data-plugin-view]').length }
}
