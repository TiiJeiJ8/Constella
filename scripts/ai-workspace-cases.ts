import { createApp, nextTick } from 'vue'
import VueKonva from 'vue-konva'
import CanvasView from '../src/views/CanvasView.vue'
import { i18n } from '../src/locales'
import { pluginRegistry } from '../src/plugins'
import { blankPlugin } from '../src/plugins/blank'
import { textPlugin } from '../src/plugins/text'
import { markdownPlugin } from '../src/plugins/markdown'
import { configureBuiltinAiAdapters } from '../src/plugins/aiRegistry'
import { clearAiSessionTemplates } from '../src/features/ai/templates'
import { fixtureRooms, useCanvasRoom as useFixtureRoom } from './validate-hover-preview-view-room'
import type { AiChatTransport } from '../src/features/ai/workspace'
import type { PreparedGeneration } from '../src/features/ai/request'
import '../src/style.css'

export const scenarios = ['canvas-entry', 'canvas-confirm-preview', 'canvas-source-race', 'canvas-template-scope', 'text-editor-workspace', 'markdown-editor-workspace', 'canvas-instruction-focus', 'canvas-stop-preflight', 'canvas-stop-stream', 'canvas-permission-lock', 'canvas-bare-response', 'canvas-empty-response', 'canvas-stream-disconnect', 'canvas-stream-service-error', 'canvas-stop-malformed', 'canvas-finish-unknown', 'canvas-finish-conflict', 'canvas-markdown-literal', 'canvas-markdown-partial', 'text-shared-confirmation', 'text-selection-stale', 'canvas-menu-multiple', 'graph-menu-multiple']

interface FixtureConfiguration {
    checks: number
    check?: (room: any, count: number) => boolean | void | Promise<boolean | void>
}

let configuration: FixtureConfiguration | null = null

export function useCanvasRoom(options: any) {
    const room = useFixtureRoom(options)
    const current = configuration
    Object.assign(room.awareness, { updateViewMode() {}, updateHoveredNode() {} })
    room.refreshRoomPermissions = async () => {
        if (current) return await current.check?.(room, ++current.checks) !== false
        return true
    }
    return room
}

function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw Error(message)
}

async function settle() {
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

async function waitFor(check: () => unknown, label: string) {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
        if (check()) return
        await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw Error('AI workspace timeout: ' + label)
}

function button(text: string, scope: ParentNode = document): HTMLButtonElement {
    const found = [...scope.querySelectorAll<HTMLButtonElement>('button')]
        .find(item => item.textContent?.trim() === text && item.getBoundingClientRect().width > 0)
    assert(found, 'Expected visible button: ' + text)
    return found
}

function pane(): HTMLElement {
    const found = [...document.querySelectorAll<HTMLElement>('.ai-workspace-pane')]
        .find(item => item.getBoundingClientRect().width > 0 && getComputedStyle(item).visibility !== 'hidden')
    assert(found, 'The formal CanvasView must render the real AI workspace pane')
    return found
}

function taskIdentity(): string {
    const picker = pane().querySelector<HTMLSelectElement>('.ai-task-picker select')
    assert(picker?.value, 'The task picker must identify the active task')
    return picker.value
}

function previewBody(): string {
    const details = pane().querySelector('.ai-request-details')
    const body = details?.querySelectorAll('pre')
    const content = body?.[body.length - 1]?.textContent
    assert(content, 'The complete request body must be visible as read-only text')
    return JSON.stringify(JSON.parse(content))
}

async function beginCanvasTask(session: Awaited<ReturnType<typeof mount>>, ids: string[]) {
    await session.select(ids)
    const tab = document.querySelector<HTMLButtonElement>('.right-panel .tab-btn[title="AI"]')
    assert(tab, 'Formal CanvasView must offer the AI panel tab')
    tab.click()
    await waitFor(() => document.querySelector('.ai-workspace-pane'), 'AI panel transition')
    button('新建任务', pane()).click()
    await settle()
    await waitFor(() => document.querySelector('.ai-request-details'), 'prepared request preview')
}

async function readyPreview() {
    await waitFor(() => {
        const confirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')
        return confirm && !confirm.disabled
    }, 'ready request preview')
    return JSON.parse(previewBody())
}

function changeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
    element.value = value
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

function templateContext(request: any): string {
    const input = JSON.parse(request.messages[1].content)
    return JSON.stringify({ materials: input.materials, relations: input.relations, focusRef: input.focusRef, format: input.format, model: request.model, output: request.max_tokens })
}

async function selectMarkdownText(text: string, start: number, end: number) {
    const editor = document.querySelector<HTMLElement>('.md-next-editor')
    assert(editor, 'The actual centered Markdown editor and Muya content surface must mount')
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    let node: Node | null
    while ((node = walker.nextNode())) nodes.push(node as Text)
    const fullText = nodes.map(item => item.textContent || '').join('')
    const textStart = fullText.indexOf(text)
    if (textStart < 0) throw Error('Expected visible Muya text; found: ' + fullText.slice(0, 180))
    function locate(offset: number): [Text, number] {
        let remaining = offset
        for (const textNode of nodes) {
            const length = textNode.textContent?.length || 0
            if (remaining <= length) return [textNode, remaining]
            remaining -= length
        }
        const last = nodes[nodes.length - 1]
        assert(last, 'Muya must expose visible text nodes')
        return [last, last.textContent?.length || 0]
    }
    const [anchor, anchorOffset] = locate(textStart + start)
    const [head, headOffset] = locate(textStart + end)
    const selection = window.getSelection()!
    selection.setBaseAndExtent(anchor, anchorOffset, head, headOffset)
    document.dispatchEvent(new Event('selectionchange'))
    await settle()
}

function chunk(content: string, reason: string | null = null): Uint8Array {
    return new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: reason }] }) + '\n\n')
}

function delayedTransport() {
    let release: (() => void) | undefined
    const delayed = new Promise<void>(resolve => { release = resolve })
    return {
        release: () => release?.(),
        async *stream() {
            yield chunk('{"body":"已收到首段')
            await delayed
            yield chunk('，迟到尾段"}', 'stop')
            yield new TextEncoder().encode('data: [DONE]\n\n')
        }
    }
}

async function mount(options: { check?: FixtureConfiguration['check']; documents?: Record<string, string>; stream?: AiChatTransport['stream'] } = {}) {
    clearAiSessionTemplates()
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem('user_id', 'ai-fixture-user')
    localStorage.setItem('serverUrl', 'https://ai-fixture.invalid')
    i18n.global.locale.value = 'zh-CN'
    pluginRegistry.clear()
    for (const plugin of [blankPlugin, textPlugin, markdownPlugin]) pluginRegistry.register(plugin)
    pluginRegistry.setBuiltinKinds(['blank', 'text', 'markdown'])
    pluginRegistry.setFallback(blankPlugin)
    configureBuiltinAiAdapters([
        { kind: 'text', load: () => import('../src/plugins/text/ai') },
        { kind: 'markdown', load: () => import('../src/plugins/markdown/ai') }
    ])
    configuration = { checks: 0, check: options.check }
    const requests: { request: PreparedGeneration; signal: AbortSignal }[] = []
    const transport: AiChatTransport = { async *stream(request, signal) {
        requests.push({ request: JSON.parse(JSON.stringify(request)), signal })
        if (options.stream) { yield* options.stream(request, signal); return }
        const message = chunk(JSON.stringify({ body: '已整理合成材料。' }), 'stop')
        for (let offset = 0; offset < message.length; offset += 7) yield message.slice(offset, offset + 7)
        yield new TextEncoder().encode('data: [DONE]\n\n')
    } }
    const roomId = 'ai-workspace-fixture'
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;inset:0'
    document.body.append(host)
    const app = createApp(CanvasView, { roomId }).use(i18n).use(VueKonva).provide('ai-chat-transport', transport)
    const renderingErrors: string[] = []
    app.config.errorHandler = error => renderingErrors.push(String(error))
    const view = app.mount(host)
    const room = fixtureRooms.get(roomId)
    assert(room, 'Formal CanvasView must create the synthetic Yjs room through the room seam')
    const edgeId = 'release-relation'
    room.doc.transact(() => {
        for (const [id, kind, data, x, y] of [
            ['first', 'text', '周五发布。Alpha beta gamma', 130, 180],
            ['second', 'text', '断网恢复尚未验证。', 470, 180],
            ['markdown', 'markdown', '# 进展\n\nAlpha beta gamma\n\n请看[验收清单](https://example.invalid/hidden?synthetic=1)。\n', 130, 410],
            ['external', 'notice-card', 'Synthetic external plugin content stays local.', 470, 410]
        ] as const) {
            room.nodes.createNode({ id, x, y, width: 260, height: 155, fill: '#f4f5fa', stroke: '#aab3ce',
                content: { kind, data: options.documents?.[id] ?? data, displayMode: 'full', metadata: { fixture: true } } })
        }
        room.edges.createEdge({ id: edgeId, sourceId: 'first', targetId: 'second', label: '上线前必须通过',
            type: 'straight', color: '#667eea', strokeWidth: 2, startArrow: 'none', endArrow: 'arrow', relationKind: 'parent-child' })
    })
    await settle()
    assert(renderingErrors.length === 0, 'CanvasView must mount without rendering errors: ' + renderingErrors.join('; '))
    const graph = () => JSON.stringify({ nodes: room.doc.getMap('nodes').toJSON(), edges: room.doc.getMap('edges').toJSON() })
    const seededGraph = graph()
    const graphTransactions = new Set<unknown>()
    const recordGraphTransaction = (_events: unknown, transaction: unknown) => graphTransactions.add(transaction)
    room.doc.getMap('nodes').observeDeep(recordGraphTransaction)
    room.doc.getMap('edges').observeDeep(recordGraphTransaction)
    function fire(nodeId: string, type: string, shiftKey = false) {
        const stage = (view.$refs.canvasStageRef as any)?.getStage()
        const node = stage?.findOne((item: any) => item.getAttr('nodeId') === nodeId)
        assert(node, 'Expected a visible formal canvas node: ' + nodeId)
        node.fire(type, { evt: new MouseEvent(type, { button: 0, shiftKey }) })
    }
    return {
        room, requests, edgeId, graph, seededGraph, renderingErrors,
        graphWrites: () => graphTransactions.size,
        async select(ids: string[]) {
            ids.forEach((id, index) => fire(id, 'click', index > 0))
            await settle()
        },
        async open(nodeId: string) {
            for (const type of ['click', 'click', 'dblclick']) fire(nodeId, type)
            await settle()
        },
        async context(nodeId: string) {
            const stage = (view.$refs.canvasStageRef as any)?.getStage()
            const node = stage?.findOne((item: any) => item.getAttr('nodeId') === nodeId)
            assert(node, 'Expected the real context-menu node')
            node.fire('contextmenu', { evt: new MouseEvent('contextmenu', { button: 2, clientX: 370, clientY: 220 }) })
            await settle()
        },
        async close() {
            app.unmount()
            host.remove()
            configureBuiltinAiAdapters([])
            pluginRegistry.clear()
            configuration = null
            await settle()
            assert(renderingErrors.length === 0, 'Canvas and editors must have no rendering errors: ' + renderingErrors.join('; '))
        }
    }
}

let instructionSession: Awaited<ReturnType<typeof mount>> | null = null
export async function prepareInstructionCase() {
    instructionSession = await mount()
    await beginCanvasTask(instructionSession, ['first', 'second'])
}
export function instructionSnapshot() {
    return { focused: document.activeElement === document.querySelector('.ai-instruction'),
        value: document.querySelector<HTMLTextAreaElement>('.ai-instruction')?.value,
        requests: instructionSession?.requests.length, writes: instructionSession?.graphWrites() }
}
export async function closeInstructionCase() {
    await instructionSession?.close()
    instructionSession = null
}

let graphSession: Awaited<ReturnType<typeof mount>> | null = null
export async function prepareGraphCase() {
    graphSession = await mount()
    button('图谱').click()
    await waitFor(() => document.querySelector('.cmindmap__node[data-node-id="second"]'), 'actual graph-mode nodes')
}
export async function finishGraphCase() {
    assert(graphSession, 'The graph-mode fixture must remain active')
    assert(document.querySelectorAll('.cmindmap__node.is-selected').length === 3, 'Graph mode must retain the shift-selected nodes before its context menu')
    button('使用 AI 生成', document.querySelector('.ct-context-menu')!).click()
    await waitFor(() => document.querySelector('.ai-request-details'), 'AI task from Graph node menu')
    const input = JSON.parse((await readyPreview()).messages[1].content)
    assert(pane().querySelectorAll('.ai-material-card').length === 3 && input.materials.length === 2, 'Graph context generation must retain all selected sources and exclude unsupported material')
    assert(input.relations.length === 1 && input.relations[0].label === '上线前必须通过', 'Graph mode must use actual stored relation direction and label')
    assert(graphSession.requests.length === 0 && graphSession.graphWrites() === 0, 'Graph selection and task creation must not generate or mutate the graph')
    graphSession.room.roomCapabilities.value = { ...graphSession.room.roomCapabilities.value, can_edit: false }
    graphSession.room.yjs.writeEnabled.value = false
    await settle()
}
export async function completeGraphCase() {
    assert(!document.querySelector('.ct-context-menu')?.textContent?.includes('使用 AI 生成'), 'Graph read-only context menus must not offer generation')
    return { scenario: 'graph-menu-multiple', passed: true, realCdpInput: true, actualGraphMode: true, selectedSources: 3, includedMaterials: 2, readonlyActionHidden: true, generationRequests: 0, graphWrites: 0 }
}
export async function closeGraphCase() {
    await graphSession?.close()
    graphSession = null
}

interface ResultCase {
    fragments: { content: string; finish?: string }[]
    done?: boolean
    serviceError?: boolean
    statusText: string
    body?: string
    copyBody?: boolean
    copyRaw?: boolean
    textPreview?: string
    transportIncomplete?: boolean
}
const resultCases: Record<string, ResultCase> = {
    'canvas-empty-response': { fragments: [{ content: '', finish: 'stop' }], done: true, statusText: '返回格式不符合要求' },
    'canvas-stream-disconnect': { fragments: [{ content: '{"body":"保留有效前缀' }], statusText: '生成未完成', body: '保留有效前缀', copyBody: true, transportIncomplete: true },
    'canvas-stream-service-error': { fragments: [{ content: '{"body":"保留服务故障前的文字' }], serviceError: true, statusText: '生成未完成', body: '保留服务故障前的文字', copyBody: true, transportIncomplete: true },
    'canvas-stop-malformed': { fragments: [{ content: '{"body":"不完整对象', finish: 'stop' }], statusText: '返回格式不符合要求', copyRaw: true, transportIncomplete: true },
    'canvas-finish-unknown': { fragments: [{ content: '{"body":"无法确认的文字"}', finish: 'mystery' }], done: true, statusText: '无法确认返回结果' },
    'canvas-finish-conflict': { fragments: [{ content: '{"body":"冲突的结束状态"}', finish: 'stop' }, { content: '', finish: 'length' }], done: true, statusText: '无法确认返回结果' },
    'canvas-markdown-literal': { fragments: [{ content: '{"body":"![合成图](https://example.invalid/blocked.png)"}', finish: 'stop' }], done: true, statusText: '暂不支持的 Markdown', copyBody: true, textPreview: '![合成图](https://example.invalid/blocked.png)' },
    'canvas-markdown-partial': { fragments: [{ content: '{"body":"![合成图](https://example.invalid/blocked.png)' }], statusText: '生成未完成', copyBody: true, transportIncomplete: true }
}

export async function run(scenario: string) {
    const resultCase = resultCases[scenario]
    if (resultCase) {
        const session = await mount({ stream: async function*() {
            for (const fragment of resultCase.fragments) yield chunk(fragment.content, fragment.finish || null)
            if (resultCase.serviceError) yield new TextEncoder().encode('data: {"error":{"status":503}}\n\n')
            if (resultCase.done) yield new TextEncoder().encode('data: [DONE]\n\n')
        } })
        try {
            await beginCanvasTask(session, ['first'])
            pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
            await waitFor(() => pane().querySelector('.ai-result-status')?.textContent?.includes(resultCase.statusText), 'observable result: ' + scenario)
            const result = pane().querySelector<HTMLElement>('.ai-result-section')!
            const labels = [...result.querySelectorAll('button')].map(item => item.textContent?.trim())
            assert(labels.includes('复制正文') === Boolean(resultCase.copyBody), 'The body copy action must follow the verified response state: ' + scenario)
            assert(labels.includes('复制原始消息') === Boolean(resultCase.copyRaw), 'The raw copy action must follow the verified response state: ' + scenario)
            assert(labels.includes('字面 Text 预览') === Boolean(resultCase.textPreview), 'Text fallback must require a complete valid body object and unsupported Markdown: ' + scenario)
            assert((result.querySelector('.ai-draft-body')?.textContent || '') === (resultCase.body || ''), 'Only the verified literal body may be shown as a draft: ' + scenario)
            assert(Boolean(result.textContent?.includes('传输收尾不完整')) === Boolean(resultCase.transportIncomplete), 'Transport completion must be disclosed independently of result format: ' + scenario)
            if (resultCase.textPreview) {
                assert(!result.querySelector('.ai-literal-preview'), 'Unsupported Markdown must not silently choose Text preview')
                button('字面 Text 预览', result).click()
                await settle()
                assert(result.querySelector('.ai-literal-preview pre')?.textContent === resultCase.textPreview, 'The user-selected Text preview must keep the exact body literal')
            }
            assert(!result.querySelector('img, iframe, video, audio, svg, a'), 'Result presentation must not load external images, links or executable content')
            assert(session.requests.length === 1 && session.graphWrites() === 0, 'Result errors, interruption and Text preview must not retry or write graph content')
            return { scenario, passed: true, expectedResult: resultCase.statusText, copyBody: Boolean(resultCase.copyBody), copyRaw: Boolean(resultCase.copyRaw), textPreview: Boolean(resultCase.textPreview), generationRequests: 1, graphWrites: 0 }
        } finally { await session.close() }
    }
    if (scenario === 'canvas-entry') {
        const session = await mount()
        try {
            const tab = document.querySelector<HTMLButtonElement>('.right-panel .tab-btn[title="AI"]')
            assert(tab, 'Formal CanvasView must offer the AI panel tab')
            await session.select(['first', 'second'])
            tab.click()
            await waitFor(() => document.querySelector('.ai-workspace-pane'), 'AI panel transition')
            button('新建任务', pane()).click()
            await waitFor(() => document.querySelector('.ai-request-details'), 'first AI request preview')
            const identity = taskIdentity()
            assert(session.requests.length === 0, 'Creating and reviewing a task must not generate')
            assert(JSON.parse(previewBody()).messages.length === 2, 'Preview must expose the complete ordered request messages')
            assert(session.graph() === session.seededGraph, 'Task creation and preview must not write the collaborative graph')
            button('放弃', pane()).click()
            await settle()
            button('确认放弃', pane()).click()
            await settle()
            assert(!pane().querySelector('.ai-instruction') && session.requests.length === 0 && session.graphWrites() === 0, 'Discarding an unconfirmed task must produce zero requests and zero graph writes')
            return { scenario, passed: true, taskCreated: Boolean(identity), discardedBeforeConfirmation: true, requestsBeforeConfirmation: 0, graphWrites: 0 }
        } finally { await session.close() }
    }
    if (scenario === 'canvas-menu-multiple') {
        const session = await mount()
        try {
            await session.select(['first', 'second', 'external'])
            await session.context('second')
            const menu = document.querySelector<HTMLElement>('.ct-context-menu')
            assert(menu, 'The real canvas node context menu must open')
            button('使用 AI 生成', menu).click()
            await waitFor(() => document.querySelector('.ai-request-details'), 'AI task from selected-node menu')
            const input = JSON.parse((await readyPreview()).messages[1].content)
            assert(pane().querySelectorAll('.ai-material-card').length === 3, 'Using an already selected node menu must preserve the full multi-selection')
            assert(input.materials.length === 2 && input.relations[0].label === '上线前必须通过', 'The node menu task must use the same material and relation rules as the panel entry')
            assert(session.requests.length === 0 && session.graphWrites() === 0, 'Opening from the context menu must not generate or write the graph')
            session.room.roomCapabilities.value = { ...session.room.roomCapabilities.value, can_edit: false }
            session.room.yjs.writeEnabled.value = false
            await settle()
            await session.context('second')
            const readonlyMenu = document.querySelector<HTMLElement>('.ct-context-menu')!
            assert(!readonlyMenu.textContent?.includes('使用 AI 生成'), 'Read-only context menus must not offer generation')
            return { scenario, passed: true, selectedSources: 3, includedMaterials: 2, readonlyActionHidden: true, generationRequests: 0, graphWrites: 0 }
        } finally { await session.close() }
    }
    if (scenario === 'text-shared-confirmation' || scenario === 'text-selection-stale') {
        const delayed = delayedTransport()
        const session = await mount({ stream: scenario === 'text-shared-confirmation' ? delayed.stream : undefined })
        try {
            await session.open('first')
            await waitFor(() => document.querySelector('.text-next-textarea'), 'centered Text editor')
            const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
            textarea.focus()
            textarea.setSelectionRange(11, 15)
            textarea.dispatchEvent(new Event('select', { bubbles: true }))
            await settle()
            document.querySelector<HTMLButtonElement>('.text-next-ai-selection')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            await waitFor(() => document.querySelector('.ai-request-details'), 'selected Text task')
            const identity = taskIdentity()
            const originalBody = previewBody()
            button('展开', pane()).click()
            await waitFor(() => document.querySelector('.right-panel .ai-workspace-pane'), 'expanded selected Text task')
            if (scenario === 'text-shared-confirmation') {
                pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
                await waitFor(() => pane().querySelector('.ai-draft-body')?.textContent === '已收到首段', 'shared first streamed result')
                button('返回编辑', pane()).click()
                await waitFor(() => document.querySelector('.text-next-ai-slot .ai-workspace-pane'), 'same running task in the editor')
                assert(taskIdentity() === identity, 'A running task must keep one identity between editor and panel')
                const editorConfirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!
                assert(editorConfirm.disabled, 'The editor must not allow a second confirmation of the preview already submitted from the panel')
                editorConfirm.click()
                delayed.release()
                await waitFor(() => pane().querySelector('.ai-result-status')?.textContent?.includes('模拟生成完成'), 'shared task completed in editor')
                editorConfirm.click()
                assert(session.requests.length === 1 && session.requests[0]!.request.body === originalBody, 'Repeated confirmations across panel and editor must consume one shared preview exactly once')
                assert(session.graphWrites() === 0, 'A shared generated draft must not create or update nodes')
                return { scenario, passed: true, sameTask: true, crossEntryGenerationRequests: 1, exactReviewedBody: true, graphWrites: 0 }
            }
            session.room.doc.getMap('nodes').get('first').get('contentText').insert(0, '协作更新：')
            await settle()
            const oldConfirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!
            assert(oldConfirm.disabled, 'Changing the source version must disable the old selected-range confirmation')
            oldConfirm.click()
            button('更新预览', pane()).click()
            await waitFor(() => pane().querySelector('[role="alert"]')?.textContent?.includes('选段已失效'), 'range version rejection')
            assert(!pane().querySelector('.ai-request-details'), 'An invalid selected range must not silently expand to the full source')
            button('返回编辑', pane()).click()
            await waitFor(() => document.querySelector('.text-next-ai-slot .ai-workspace-pane'), 'same invalid task back in editor')
            await settle()
            assert(taskIdentity() === identity && document.querySelector<HTMLButtonElement>('.text-next-ai-selection')!.disabled, 'Returning to a changed source must retain the task and require a new source selection')
            assert(document.querySelector('.text-next-ai-status')?.textContent?.includes('重新选择'), 'The centered editor must explain that the selection requires renewal')
            assert(session.requests.length === 0 && session.graphWrites() === 1, 'Only the fixture source edit may write; the invalid selection must generate zero requests')
            return { scenario, passed: true, oldConfirmationBlocked: true, invalidRangeRequiresReselection: true, sameTask: true, generationRequests: 0, applicationGraphWrites: 0 }
        } finally { delayed.release(); await session.close() }
    }
    if (scenario === 'canvas-confirm-preview') {
        const session = await mount()
        try {
            await beginCanvasTask(session, ['second', 'external', 'first', 'markdown'])
            const details = pane().querySelector<HTMLDetailsElement>('.ai-request-details')!
            details.querySelector('summary')!.click()
            await settle()
            const body = previewBody()
            const request = JSON.parse(body)
            const input = JSON.parse(request.messages[1].content)
            assert(session.requests.length === 0, 'Opening full details must not generate')
            assert(request.messages.map((message: any) => message.role).join(',') === 'system,user', 'Full messages must preserve actual role order')
            assert(input.materials.length === 3, 'Mixed selection must include supported materials once and exclude the external card')
            const texts = input.materials.map((material: any) => material.text)
            assert(texts.includes('周五发布。Alpha beta gamma') && texts.includes('断网恢复尚未验证。'), 'Text materials must preserve the source body')
            assert(!body.includes('Synthetic external') && !body.includes('example.invalid'), 'External card content and hidden Markdown link targets must remain local')
            assert(input.materials.map((material: any) => material.ref).join(',') === '1,2,3', 'Materials must use consecutive local reference numbers')
            assert(input.relations.length === 1 && input.relations[0].label === '上线前必须通过', 'The selected relation must include its label')
            assert(pane().querySelector('.ai-excluded-materials')?.textContent?.includes('external'), 'The excluded card must have an explanation')
            assert(request.model === 'demo-text' && request.stream === true && request.max_tokens === 1024 && request.temperature === 0.7, 'The preview must expose the exact selected generation parameters')
            assert(pane().textContent?.includes('local-simulation://constella/chat/completions'), 'The default preview must identify the target URL')
            const displayedMessages = [...details.querySelectorAll('.ai-request-message')].map(element => ({ role: element.querySelector('strong')?.textContent, content: element.querySelector('pre')?.textContent }))
            assert(JSON.stringify(displayedMessages) === JSON.stringify(request.messages), 'Each displayed message must equal the reviewed request body')
            assert(details.textContent?.includes('本地保守估算') && details.textContent?.includes('不是模型分词或计费'), 'Usage must state its local estimate basis and limits')
            const confirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!
            confirm.click()
            confirm.click()
            await waitFor(() => pane().querySelector('.ai-draft-body')?.textContent === '已整理合成材料。', 'one completed simulated draft')
            assert(session.requests.length === 1, 'Repeated confirmation of one preview must produce exactly one request')
            const sent = session.requests[0]!.request
            assert(sent.body === body && JSON.stringify(sent.messages) === JSON.stringify(displayedMessages), 'Submission must use the exact body and messages reviewed before confirmation')
            assert(sent.target.url === 'local-simulation://constella/chat/completions' && sent.target.model === request.model, 'The sent target and model must equal the preview')
            const measuredBytes = new TextEncoder().encode(body).length
            assert(sent.byteLength === measuredBytes && pane().textContent?.includes(measuredBytes.toLocaleString() + ' UTF-8 bytes'), 'Displayed UTF-8 bytes must equal the submitted body length')
            assert(session.graph() === session.seededGraph, 'Preview, generation and draft display must not adopt or write any graph content')
            assert(session.graphWrites() === 0, 'The real shared nodes and edges must observe zero write transactions')
            return { scenario, passed: true, included: 3, excluded: 1, completePreviewMatchesSubmission: true, repeatedConfirmationRequests: 1, graphWrites: 0 }
        } finally { await session.close() }
    }
    if (scenario === 'canvas-source-race') {
        const session = await mount({ check: (room, count) => {
            if (count === 2) room.doc.getMap('edges').get('release-relation').set('label', '上线后补测')
        } })
        try {
            await beginCanvasTask(session, ['first', 'second'])
            const oldConfirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!
            oldConfirm.click()
            await waitFor(() => pane().querySelector('[role="alert"]')?.textContent?.includes('来源材料已变化'), 'last access check invalidates reviewed label')
            oldConfirm.click()
            await settle()
            assert(session.requests.length === 0, 'A Yjs label change in the last permission check must prevent any old request from leaving')
            assert(session.graphWrites() === 1, 'Only the fixture label mutation may write the graph')
            button('更新预览', pane()).click()
            await waitFor(() => {
                const confirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')
                return confirm && !confirm.disabled
            }, 'explicit refreshed confirmation')
            const refreshedBody = previewBody()
            assert(JSON.parse(JSON.parse(refreshedBody).messages[1].content).relations[0].label === '上线后补测', 'Refreshed preview must show the newest Yjs relation label')
            const graphBeforeSend = session.graph()
            pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
            await waitFor(() => pane().querySelector('.ai-draft-body'), 'refreshed simulation result')
            assert(session.requests.length === 1 && session.requests[0]!.request.body === refreshedBody, 'Explicit reconfirmation must send once with the new label')
            assert(session.graph() === graphBeforeSend && session.graphWrites() === 1, 'Generation after source refresh must not write the graph')
            session.room.doc.getMap('edges').get(session.edgeId).set('label', '发送后的材料修改')
            await settle()
            assert(pane().textContent?.includes('发送后来源材料已变化'), 'A later source mutation must explain that the result used old materials')
            assert(session.requests.length === 1 && session.graphWrites() === 2, 'Post-send changes must not automatically resend or add an application write')
            assert(!session.requests[0]!.request.body.includes('发送后的材料修改'), 'A later change must not alter the immutable request already sent')
            return { scenario, passed: true, requestsAfterLastCheckMutation: 0, requestsAfterRefreshConfirmation: 1, requestsAfterLaterMutation: 1, applicationGraphWrites: 0 }
        } finally { await session.close() }
    }
    if (scenario === 'canvas-template-scope') {
        const session = await mount()
        try {
            await beginCanvasTask(session, ['first', 'second'])
            const selects = pane().querySelectorAll<HTMLSelectElement>('.ai-field-grid select')
            changeValue(selects[0]!, 'text')
            await settle()
            await readyPreview()
            changeValue(selects[1]!, 'demo-text-large')
            await settle()
            await readyPreview()
            const second = [...pane().querySelectorAll<HTMLElement>('.ai-material-card')].find(card => card.textContent?.includes('断网恢复'))
            assert(second, 'The second supported material must remain visible')
            button('设为重点', second).click()
            await settle()
            const baseline = templateContext(await readyPreview())
            const templates = [
                ['提炼要点', '概括核心结论，把尚未验证的事项单独列出。'],
                ['整理提纲', '按主题整理层级提纲，保留各分支的关键条件。'],
                ['对比材料', '按相同维度列出共识、差异和缺失的证据，不把未提及当作否定。'],
                ['提取待办', '列出未完成事项、负责人和期限。材料未说明的字段标注「未指定」。']
            ]
            for (const [name, instruction] of templates) {
                button(name!, pane()).click()
                await settle()
                const request = await readyPreview()
                assert(JSON.parse(request.messages[1].content).task === instruction, 'Applying ' + name + ' must refresh the preview with its exact instruction')
                assert(templateContext(request) === baseline, 'Built-in templates must preserve materials, relation labels, focus, format and model')
            }
            button('另存模板', pane()).click()
            await settle()
            let review = pane().querySelector<HTMLElement>('.ai-template-review')!
            changeValue(review.querySelector('input')!, '取消的模板')
            button('取消', review).click()
            await settle()
            assert(!pane().querySelector('.ai-template-review'), 'Cancel must dismiss template review without saving or generating')
            button('另存模板', pane()).click()
            await settle()
            review = pane().querySelector<HTMLElement>('.ai-template-review')!
            changeValue(review.querySelector('input')!, '合成个人模板')
            changeValue(review.querySelector('textarea')!, '只列出材料中明确存在的结论。')
            await settle()
            button('确认保存', review).click()
            await settle()
            assert(session.requests.length === 0, 'Applying and reviewing personal templates must not generate')
            await beginCanvasTask(session, ['first'])
            const newContext = templateContext(await readyPreview())
            const personal = [...pane().querySelectorAll<HTMLDetailsElement>('details')].find(details => details.querySelector('summary')?.textContent?.includes('个人模板'))!
            personal.querySelector('summary')!.click()
            await settle()
            assert(!personal.textContent?.includes('取消的模板'), 'A cancelled template must not appear in the session library')
            const saved = [...personal.querySelectorAll<HTMLElement>('.ai-personal-template')].find(item => item.textContent?.includes('合成个人模板'))!
            button('套用', saved).click()
            await settle()
            const applied = await readyPreview()
            assert(JSON.parse(applied.messages[1].content).task === '只列出材料中明确存在的结论。', 'Personal templates must apply the explicitly reviewed instruction')
            assert(templateContext(applied) === newContext, 'A personal template must not restore its old source list, focus, model or format in a new task')
            assert(session.requests.length === 0 && session.graphWrites() === 0, 'Template operations must produce zero generation requests and zero collaborative graph writes')
            return { scenario, passed: true, builtinTemplates: 4, personalInstructionOnly: true, cancelledTemplateAbsent: true, livePreview: true, generationRequests: 0, graphWrites: 0 }
        } finally { await session.close() }
    }
    if (scenario === 'canvas-stop-preflight') {
        let release: ((value: boolean) => void) | undefined
        const delayed = new Promise<boolean>(resolve => { release = resolve })
        const session = await mount({ check: (_room, count) => count === 1 ? delayed : true })
        try {
            await beginCanvasTask(session, ['first', 'second'])
            pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
            await settle()
            button('停止', pane()).click()
            release?.(true)
            await settle()
            assert(session.requests.length === 0 && pane().textContent?.includes('准备已停止'), 'Stopping permission preparation must cancel the reviewed confirmation even when access later resolves')
            assert(session.graphWrites() === 0, 'Cancelling preparation must never write to the shared graph')
            button('更新预览', pane()).click()
            await settle()
            await readyPreview()
            pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
            await waitFor(() => pane().querySelector('.ai-draft-body'), 'new explicit confirmation after cancellation')
            assert(session.requests.length === 1 && session.graphWrites() === 0, 'Only a new explicit preview confirmation may send after cancellation')
            return { scenario, passed: true, requestsAfterCancel: 0, requestsAfterExplicitReconfirmation: 1, graphWrites: 0 }
        } finally { release?.(true); await session.close() }
    }
    if (scenario === 'canvas-bare-response') {
        const copied: string[] = []
        const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text) } } })
        const session = await mount({ stream: async function*() {
            yield chunk('OK', 'stop')
            yield new TextEncoder().encode('data: [DONE]\n\n')
        } })
        try {
            await beginCanvasTask(session, ['first'])
            pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
            await waitFor(() => pane().querySelector('.ai-result-status')?.textContent?.includes('返回格式不符合要求'), 'bare response format result')
            const result = pane().querySelector<HTMLElement>('.ai-result-section')!
            assert(!result.querySelector('.ai-draft-body') && !result.querySelector('.ai-literal-preview'), 'Bare OK must not become a valid body or a literal Text fallback')
            const buttons = [...result.querySelectorAll('button')].map(item => item.textContent?.trim())
            assert(!buttons.includes('复制正文') && !buttons.includes('字面 Text 预览'), 'A bare string must offer neither body copy nor Text fallback')
            const rawDetails = result.querySelector<HTMLDetailsElement>('details')!
            rawDetails.querySelector('summary')!.click()
            await settle()
            assert(rawDetails.querySelector('pre')?.textContent === 'OK', 'The invalid reply must remain inspectable as literal raw model text')
            button('复制原始消息', result).click()
            await settle()
            assert(copied.length === 1 && copied[0] === 'OK', 'The raw copy action must pass exactly the received invalid model text to the clipboard boundary')
            assert(session.requests.length === 1 && session.graphWrites() === 0, 'Inspecting and copying a malformed result must not retry or write the graph')
            return { scenario, passed: true, onlyRawCopy: true, rawCopyCount: 1, generationRequests: 1, graphWrites: 0 }
        } finally {
            await session.close()
            if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard)
            else delete (navigator as unknown as { clipboard?: unknown }).clipboard
        }
    }
    if (scenario === 'canvas-stop-stream' || scenario === 'canvas-permission-lock') {
        const delayed = delayedTransport()
        const session = await mount({ stream: delayed.stream })
        try {
            await beginCanvasTask(session, ['first', 'second'])
            pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!.click()
            await waitFor(() => pane().querySelector('.ai-draft-body')?.textContent === '已收到首段', 'valid streamed body prefix')
            assert(session.requests.length === 1, 'Receiving the first streamed prefix must consume one generation slot')
            if (scenario === 'canvas-stop-stream') {
                button('停止', pane()).click()
                await settle()
                const stoppedBody = pane().querySelector('.ai-draft-body')?.textContent
                assert(stoppedBody === '已收到首段', 'Stopping must keep the valid body prefix already received')
                assert(session.requests[0]!.signal.aborted, 'Stop must abort the active transport signal')
                delayed.release()
                await settle()
                assert(pane().querySelector('.ai-draft-body')?.textContent === stoppedBody, 'A deliberately late upstream tail must not alter the stopped draft')
                assert(!pane().textContent?.includes('迟到尾段'), 'The late tail must not appear as raw or displayed result')
            } else {
                session.room.roomCapabilities.value = { ...session.room.roomCapabilities.value, can_edit: false }
                session.room.yjs.writeEnabled.value = false
                await settle()
                assert(session.requests[0]!.signal.aborted, 'Losing room edit permission must abort the active stream immediately')
                assert(pane().textContent?.includes('任务已锁定'), 'The task must explain that room permission is unavailable')
                assert(!pane().querySelector('.ai-instruction') && !pane().querySelector('.ai-request-details') && !pane().querySelector('.ai-draft-body'), 'A locked task must hide instructions, materials, full requests and results')
                assert(!pane().querySelector('.ai-task-picker')?.textContent?.includes('概括核心结论'), 'The task picker must not reveal the locked task instruction')
                delayed.release()
                await settle()
                session.room.roomCapabilities.value = { ...session.room.roomCapabilities.value, can_edit: true }
                session.room.yjs.writeEnabled.value = true
                await settle()
                assert(!pane().querySelector('.ai-request-details'), 'Restored permission must require a new preview and confirmation')
                assert(pane().querySelector('.ai-draft-body')?.textContent === '已收到首段', 'Restoring review must retain only the pre-lock body prefix')
                assert(!pane().textContent?.includes('迟到尾段'), 'A tail arriving after a permission lock must remain ignored after unlocking')
            }
            assert(session.requests.length === 1 && session.graphWrites() === 0, 'Stopping, locking and late replies must not retry or adopt into Yjs')
            return { scenario, passed: true, partialBodyRetained: true, aborted: true, lateTailIgnored: true, generationRequests: 1, graphWrites: 0 }
        } finally { delayed.release(); await session.close() }
    }
    if (scenario === 'text-editor-workspace' || scenario === 'markdown-editor-workspace') {
        const kind = scenario === 'text-editor-workspace' ? 'text' : 'markdown'
        const nodeId = kind === 'text' ? 'first' : 'markdown'
        const sourceDocument = kind === 'text' ? '周五发布。Alpha beta gamma\n' + '合成滚动材料，仅用于本地测试。\n'.repeat(80) : '# 进展\n\nAlpha beta gamma\n\n请看[验收清单](https://example.invalid/hidden?synthetic=1)。\n'
        const session = await mount({ documents: { [nodeId]: sourceDocument } })
        try {
            await session.open(nodeId)
            await waitFor(() => kind === 'text' ? document.querySelector('.text-next-textarea') : document.querySelector('.md-next-editor .mu-content') && !document.querySelector('.md-next-loading'), kind + ' centered editor')
            await settle()
            const originalEditor = document.querySelector<HTMLElement>(kind === 'text' ? ' .text-next-textarea' : '.md-next-editor')!
            let originalScroll = 0
            if (kind === 'text') {
                const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
                textarea.focus()
                textarea.setSelectionRange(11, 15, 'backward')
                textarea.scrollTop = 140
                originalScroll = textarea.scrollTop
                assert(originalScroll > 0, 'The centered Text source must scroll before AI expansion')
                textarea.dispatchEvent(new Event('select', { bubbles: true }))
                await settle()
                const aiButton = document.querySelector<HTMLButtonElement>('.text-next-ai-selection')!
                assert(!aiButton.disabled, 'The actual Text editor must offer its captured selection to AI')
                aiButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            } else {
                await selectMarkdownText('Alpha beta gamma', 6, 10)
                const aiButton = document.querySelector<HTMLButtonElement>('.md-next-ai-selection')!
                assert(aiButton && !aiButton.disabled, 'The actual Muya editor must offer its captured selection to AI')
                aiButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            }
            await waitFor(() => document.querySelector('.ai-workspace-pane'), kind + ' embedded AI workspace')
            const identity = taskIdentity()
            const request = await readyPreview()
            const input = JSON.parse(request.messages[1].content)
            const expected = 'beta'
            assert(input.materials.length === 1 && input.materials[0].text === expected, 'The editor entry must submit only the exact selected text')
            assert(input.format === 'markdown' && request.model === 'demo-text', 'The editor entry must use the shared default task protocol')
            assert(!previewBody().includes('example.invalid'), 'Hidden Markdown link destinations must not leave the local editor')
            const paneBefore = pane()
            paneBefore.querySelector<HTMLDetailsElement>('.ai-request-details')!.querySelector('summary')!.click()
            await settle()
            const originalBody = previewBody()
            const originalPaneScroll = paneBefore.querySelector<HTMLElement>('.ai-workspace-scroll')!
            originalPaneScroll.scrollTop = 140
            originalPaneScroll.dispatchEvent(new Event('scroll'))
            const paneScroll = originalPaneScroll.scrollTop
            button('展开', paneBefore).click()
            await waitFor(() => document.querySelector('.right-panel .ai-workspace-pane'), kind + ' expanded shared workspace')
            await settle()
            assert(taskIdentity() === identity, 'Expanding from an editor must preserve the same task ID')
            assert(pane() !== paneBefore, 'Expansion must move the shared pane into the existing right panel')
            assert(pane().querySelector<HTMLDetailsElement>('.ai-request-details')?.open, 'Full request details must remain expanded when moving the task to the right panel')
            assert(previewBody() === originalBody, 'Expansion must preserve the exact reviewed request version')
            assert(pane().querySelector<HTMLElement>('.ai-workspace-scroll')!.scrollTop === paneScroll, 'Expansion must restore the same task scroll position')
            assert(session.requests.length === 0 && session.graphWrites() === 0, 'Opening and expanding an editor task must not generate or write to Yjs')
            button('返回编辑', pane()).click()
            await waitFor(() => document.querySelector(kind === 'text' ? '.text-next-ai-slot .ai-workspace-pane' : '.md-next-ai-slot .ai-workspace-pane'), kind + ' restored editor')
            await settle()
            assert(taskIdentity() === identity, 'Returning to the centered editor must preserve the same AI task')
            assert(document.querySelector(kind === 'text' ? '.text-next-textarea' : '.md-next-editor') === originalEditor, 'Expansion and return must retain the real editor instance')
            if (kind === 'text') {
                const textarea = originalEditor as HTMLTextAreaElement
                assert(textarea.selectionStart === 11 && textarea.selectionEnd === 15 && textarea.selectionDirection === 'backward', 'Returning must restore the original directed Text selection')
                assert(textarea.scrollTop === originalScroll, 'Returning must restore the original Text source scroll position')
            } else {
                assert(window.getSelection()?.toString() === 'beta', 'Returning must restore the original Muya source selection')
            }
            assert(pane().querySelector<HTMLDetailsElement>('.ai-request-details')?.open && previewBody() === originalBody, 'Returning must preserve request details and the same prepared request')
            assert(session.requests.length === 0 && session.graphWrites() === 0, 'Returning to the editor must not generate or write to Yjs')
            return { scenario, passed: true, actualCenteredEditor: true, actualMuya: kind === 'markdown', selectedMaterial: expected, sameEditor: true, selectionRestored: true, sameTaskAcrossExpansionAndReturn: true, detailsAndScrollRestored: true, requests: 0, graphWrites: 0 }
        } finally { await session.close() }
    }
    throw Error('Unknown AI workspace integration scenario: ' + scenario)
}
