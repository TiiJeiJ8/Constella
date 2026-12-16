import { createApp, nextTick } from 'vue';
import VueKonva from 'vue-konva';
import App from '../src/App.vue';
import { i18n } from '../src/locales';
import { apiService } from '../src/services/api';
import { expireAuthStorage, setAuthTokens, setStoredUser } from '../src/utils/storage';
import { saveCanvasSession } from '../src/utils/canvasSession';
import { ensureAiRuntime, getAiProviderStore } from '../src/features/ai/runtime';
import { aiRoomTasks } from '../src/features/ai/roomTasksRuntime';
import { readServerAiResult } from '../src/features/ai/readback';
import { currentAiIdentity } from '../src/features/ai/identity';
import {
    installPluginPackage,
    addDevelopmentPlugin,
    setInstalledPluginEnabled,
    setDevelopmentPluginEnabled,
} from '../src/plugins/installed';
import { reloadPlugins } from '../src/plugins/register';
import { pluginRegistry } from '../src/plugins';
import '../src/style.css';

let mounted: ReturnType<typeof createApp> | null = null;
let root: any;
const errors: string[] = [];

function assert(value: unknown, message: string): asserts value {
    if (!value) throw Error(message);
}
async function until(check: () => unknown, label: string) {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw Error('Adoption UI timeout: ' + label);
}
async function settle() {
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
function view(): any {
    let component = (document.querySelector('.canvas-view') as any)?.__vueParentComponent;
    while (component && !component.setupState?.yjs) component = component.parent;
    assert(component, 'Expected the actual CanvasView component');
    return component.setupState;
}
function pane(): HTMLElement {
    const element = [...document.querySelectorAll<HTMLElement>('.ai-workspace-pane')].find(
        (item) => item.getBoundingClientRect().width > 0,
    );
    assert(element, 'Expected visible AI workspace');
    return element;
}
function button(text: string, parent: ParentNode = document): HTMLButtonElement {
    const element = [...parent.querySelectorAll<HTMLButtonElement>('button')].find(
        (item) => item.textContent?.trim() === text && item.getBoundingClientRect().width > 0,
    );
    assert(element, 'Expected button: ' + text);
    return element;
}
function change(selector: string, value: string) {
    const input = document.querySelector<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >(selector);
    assert(input, 'Expected input: ' + selector);
    input.value = value;
    input.dispatchEvent(
        new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    );
}
function fire(id: string, type: string, shiftKey = false) {
    const stage = view().canvasStageRef.getStage();
    const node = stage.findOne((item: any) => item.getAttr('nodeId') === id);
    assert(node, 'Expected canvas node: ' + id);
    node.fire(type, { evt: new MouseEvent(type, { button: 0, shiftKey }) });
}
export async function setup(origin: string, account: any, roomId: string) {
    localStorage.setItem(
        'settings',
        JSON.stringify({
            developerMode: true,
            language: 'zh-CN',
            theme: 'light',
            userId: account.username,
            firstName: 'Synthetic',
            lastName: 'Acceptance',
        }),
    );
    localStorage.setItem('locale', 'zh-CN');
    localStorage.setItem('serverUrl', origin);
    apiService.setBaseUrl(origin);
    setStoredUser({ id: account.user.id, username: account.username });
    setAuthTokens({ accessToken: account.access_token, refreshToken: account.refresh_token });
    saveCanvasSession({ serverUrl: origin, userId: account.user.id }, roomId);
    i18n.global.locale.value = 'zh-CN';
    await ensureAiRuntime();
    const host = document.createElement('div');
    host.id = 'app';
    document.body.append(host);
    mounted = createApp(App).use(i18n).use(VueKonva);
    mounted.config.errorHandler = (error) => errors.push(String(error));
    root = mounted.mount(host);
    await ready(roomId);
    return {
        productionApp: true,
        synchronized: true,
        configuredModels: getAiProviderStore()?.enabledModels().length || 0,
    };
}
export async function ready(roomId: string) {
    await until(
        () => document.querySelector('.canvas-view')?.getAttribute('data-room-id') === roomId,
        'requested room mounted',
    );
    await until(() => {
        try {
            return view().yjs.isSynced.value && view().isRoomReady;
        } catch {
            return false;
        }
    }, 'real Yjs synchronization');
    await aiRoomTasks.verify(roomId);
    await settle();
}
export async function navigate(roomId: string) {
    root.$.setupState.handleNavigate('canvas', { roomId });
    await ready(roomId);
}
export async function configureModel(baseUrl: string) {
    window.dispatchEvent(new Event('constella-open-ai-settings'));
    await until(
        () => document.querySelector('.ai-provider-settings [name="connection-name"]'),
        'formal settings',
    );
    change('.ai-connection-picker', '');
    await nextTick();
    change('[name="connection-name"]', 'Stage three local upstream');
    change('[name="base-url"]', baseUrl);
    change('[name="api-key"]', 'synthetic-stage-three-key');
    await nextTick();
    document.querySelector<HTMLButtonElement>('.ai-save-connection')!.click();
    await until(
        () =>
            getAiProviderStore()?.connections.value.some(
                (item) => item.catalogState === 'complete',
            ),
        'catalog loaded',
    );
    document.querySelector<HTMLInputElement>('.ai-model-row input[type="checkbox"]')!.click();
    await nextTick();
    document.querySelector<HTMLButtonElement>('.ai-default-model')!.click();
    document.querySelector<HTMLButtonElement>('.settings-panel .close-btn')!.click();
    await until(() => !document.querySelector('.settings-overlay'), 'settings closed');
    await settle();
}
export async function beginTask(nodeIds: string[], format = 'text') {
    for (const [index, id] of nodeIds.entries()) fire(id, 'click', index > 0);
    await settle();
    document.querySelector<HTMLButtonElement>('.right-panel .tab-btn[title="AI"]')!.click();
    await until(() => document.querySelector('.ai-workspace-pane'), 'workspace opened');
    button('新建任务', pane()).click();
    await until(
        () => document.querySelector<HTMLButtonElement>('.ai-confirm-button')?.disabled === false,
        'preview ready',
    );
    const workspace = aiRoomTasks.workspace(view().props.roomId)!;
    if (workspace.activeTask()?.format !== format) {
        const select = pane().querySelector<HTMLSelectElement>(
            '.ai-field-grid .ai-field:first-child select',
        );
        assert(select, 'Expected output format selector');
        select.value = format;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await until(
            () =>
                workspace.activeTask()?.format === format &&
                workspace.activeTask()?.phase === 'ready' &&
                workspace.activeTask()?.preview,
            'format preview',
        );
    }
    await settle();
    const task = workspace.activeTask()!;
    return {
        id: task.id,
        body: task.preview!.request.body,
        sources: task.preview!.collection.materials.map((item) => item.nodeId),
    };
}
export async function confirm() {
    const confirm = pane().querySelector<HTMLButtonElement>('.ai-confirm-button')!;
    confirm.click();
    confirm.click();
    await until(() => pane().querySelector('.ai-draft-body'), 'stream body');
}
export async function waitComplete() {
    await until(
        () => aiRoomTasks.workspace(view().props.roomId)?.activeTask()?.phase === 'complete',
        'complete draft',
    );
    await settle();
}
export async function review(body: string, parentId: string | null) {
    change('.ai-reviewed-body', body);
    await nextTick();
    change('select[id^="ai-placement-"]', parentId ? 'child' : 'standalone');
    await nextTick();
    if (parentId) change('select[id^="ai-parent-"]', parentId);
    await settle();
    return {
        parentId:
            pane().querySelector<HTMLSelectElement>('select[id^="ai-parent-"]')?.value || null,
    };
}
export async function adopt() {
    const create = button(
        pane().querySelector<HTMLSelectElement>('select[id^="ai-placement-"]')?.value === 'child'
            ? '创建子节点'
            : '创建节点',
        pane(),
    );
    assert(!create.disabled, 'Explicit adoption must be enabled');
    create.click();
    create.click();
    await settle();
}
export async function verifyExisting() {
    button('核对已有结果', pane()).click();
    button('核对已有结果', pane()).click();
    await settle();
}
export function state(roomId: string) {
    const workspace = aiRoomTasks.workspace(roomId);
    return JSON.parse(
        JSON.stringify({
            tasks:
                workspace?.tasks.value.map((task) => ({
                    id: task.id,
                    phase: task.phase,
                    locked: task.locked,
                    body: task.draft?.displayText || '',
                    adoption: task.adoption
                        ? {
                              status: task.adoption.status,
                              nodeId: task.adoption.nodeId,
                              edgeId: task.adoption.edgeId,
                              error: task.adoption.error,
                              written: task.adoption.written,
                          }
                        : null,
                })) || [],
            notices: aiRoomTasks.notices.value,
            canUse: aiRoomTasks.canUse(roomId),
            errors,
        }),
    );
}
export function graph() {
    const doc = view().yjs.doc;
    return JSON.parse(
        JSON.stringify({
            nodes: [...doc.getMap('nodes')].map(([id, node]: any) => ({ id, ...node.toJSON() })),
            edges: [...doc.getMap('edges')].map(([id, edge]: any) => ({ id, ...edge.toJSON() })),
            generation: doc.getMap('collaboration').get('generation') ?? 0,
        }),
    );
}
export async function undo() {
    view().yjsNodes.undo();
    await settle();
}
export async function redo() {
    view().yjsNodes.redo();
    await settle();
}
export async function updateBody(nodeId: string, body: string) {
    view().yjsNodes.updateNodeContent(nodeId, body);
    await settle();
}
export async function updatePosition(nodeId: string) {
    view().yjsNodes.updateNodePosition(nodeId, 450, 400);
    await settle();
}
export async function disconnect() {
    view().yjs.disconnect();
    await settle();
}
export async function reconnect() {
    await view().yjs.connect();
    await ready(view().props.roomId);
}
export async function deleteNode(nodeId: string) {
    view().yjsNodes.deleteNode(nodeId);
    await settle();
}
export async function showSources(nodeId: string) {
    fire(nodeId, 'click');
    await settle();
    document.querySelector<HTMLButtonElement>('.right-panel .tab-btn[title="属性"]')!.click();
    await until(() => document.querySelector('.ai-source-details'), 'source details');
    const details = document.querySelector<HTMLDetailsElement>('.ai-source-details')!;
    details.open = true;
    await settle();
    return details.innerText;
}
export async function exportJson() {
    let captured: Blob | undefined;
    const originalUrl = URL.createObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (blob) => {
        captured = blob as Blob;
        return originalUrl(blob);
    };
    HTMLAnchorElement.prototype.click = function () {
        if (!this.download) originalClick.call(this);
    };
    try {
        await view().handleExport({ format: 'json' });
        assert(captured, 'Expected the production JSON export blob');
        return JSON.parse(await captured.text());
    } finally {
        URL.createObjectURL = originalUrl;
        HTMLAnchorElement.prototype.click = originalClick;
    }
}
export async function importJson(data: unknown) {
    await view().handleImport(data);
    await settle();
}
export async function recheck(roomId: string) {
    return aiRoomTasks.verify(roomId);
}
export async function expireAndReauthenticate(account: any, roomId: string, taskRoomId: string) {
    const previousSession = currentAiIdentity.value?.sessionId;
    expireAuthStorage();
    await settle();
    assert(
        aiRoomTasks.workspace(taskRoomId)?.tasks.value.every((task) => task.locked),
        'Expired identity locks retained drafts',
    );
    setStoredUser({ id: account.user.id, username: account.username });
    setAuthTokens({ accessToken: account.access_token, refreshToken: account.refresh_token });
    await ensureAiRuntime();
    await navigate(roomId);
    assert(
        currentAiIdentity.value?.sessionId !== previousSession,
        'Reauthentication creates a new login session',
    );
    return { lockedDuringExpiry: true, newLoginSession: true };
}
export async function showAi() {
    document.querySelector<HTMLButtonElement>('.right-panel .tab-btn[title="AI"]')!.click();
    await until(() => document.querySelector('.ai-workspace-pane'), 'AI pane');
    await settle();
}
export function previewPlacement() {
    const workspace = aiRoomTasks.workspace(view().props.roomId)!;
    const task = workspace.activeTask()!;
    return {
        candidates: workspace.parentCandidates(task.id),
        suggested: workspace.suggestedParent(task.id),
        enabled: ![...pane().querySelectorAll<HTMLButtonElement>('button')].find((item) =>
            ['创建子节点', '创建节点'].includes(item.textContent?.trim() || ''),
        )?.disabled,
    };
}
export async function copyBody() {
    let copied = '';
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
            writeText: async (text: string) => {
                copied = text;
            },
        },
    });
    try {
        button('复制正文', pane()).click();
        await settle();
        return copied;
    } finally {
        if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
        else delete (navigator as any).clipboard;
    }
}
export async function openNode(nodeId: string) {
    for (const event of ['click', 'click', 'dblclick']) fire(nodeId, event);
    await until(
        () => document.querySelector('.text-next-layer, .md-next-layer, .external-plugin-editor'),
        'formal node editor',
    );
    await settle();
}
export async function closeNode() {
    const close = document.querySelector<HTMLButtonElement>(
        '.external-plugin-editor > button, .text-next-close, .md-next-close',
    );
    assert(close, 'Expected formal editor close');
    close.click();
    await settle();
}
export async function copyGraphFault(body: string, mode: 'partial' | 'throw') {
    const doc = view().yjs.doc;
    const failOnce = () => {
        const result = [...doc.getMap('nodes')].find(
            ([, node]: any) => node.get('contentText')?.toString() === body,
        );
        if (!result) return;
        doc.off('afterTransaction', failOnce);
        if (mode === 'throw') throw Error('synthetic-observer-error');
        for (const [id, edge] of doc.getMap('edges') as any)
            if (edge.get('targetId') === result[0]) doc.getMap('edges').delete(id);
    };
    doc.on('afterTransaction', failOnce);
}
export async function acceptServerGeneration() {
    await until(
        () =>
            document.querySelector('[aria-labelledby="collaboration-conflict-title"] .confirm-btn'),
        'generation conflict choice',
    );
    document
        .querySelector<HTMLButtonElement>(
            '[aria-labelledby="collaboration-conflict-title"] .confirm-btn',
        )!
        .click();
    await ready(view().props.roomId);
}
export function history() {
    return { undo: view().yjsNodes.canUndo.value, redo: view().yjsNodes.canRedo.value };
}
export async function chooseTask(roomId: string, taskId: string) {
    aiRoomTasks.workspace(roomId)?.selectTask(taskId);
    await showAi();
}
export async function requestNotice(taskId: string) {
    const noticeIndex = aiRoomTasks.notices.value.findIndex((item) => item.taskId === taskId);
    const notice = document.querySelectorAll<HTMLElement>('.ai-task-notice')[noticeIndex];
    assert(notice, 'Expected content-free background notice');
    notice.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
}
export async function readback(roomId: string, generation: number) {
    const started = performance.now();
    const replica = await readServerAiResult(roomId, generation, new AbortController().signal);
    try {
        return {
            duration: performance.now() - started,
            nodes: replica.doc.getMap('nodes').size,
            edges: replica.doc.getMap('edges').size,
            generation: replica.generation,
        };
    } finally {
        replica.release();
    }
}
export async function loadPlugin(source: 'installed' | 'development', location: string) {
    const record = await (source === 'installed'
        ? installPluginPackage(location)
        : addDevelopmentPlugin(location));
    await reloadPlugins();
    await until(
        () => document.querySelector('iframe[data-plugin-view="renderer"]'),
        'isolated notice renderer',
    );
    return record;
}
export async function disablePlugin(source: 'installed' | 'development') {
    await (source === 'installed'
        ? setInstalledPluginEnabled('dev.constella.notice-card', false)
        : setDevelopmentPluginEnabled('dev.constella.notice-card', false));
    await reloadPlugins();
}
export async function reloadPlugin() {
    await reloadPlugins();
    await settle();
}
let previousRenderer: unknown;
export function captureRenderer() {
    previousRenderer = pluginRegistry.get('notice-card')?.renderer;
}
export async function waitRendererReload() {
    await until(
        () =>
            pluginRegistry.get('notice-card')?.renderer !== previousRenderer &&
            document.querySelector('iframe[data-plugin-view="renderer"]'),
        'development watch reload',
    );
    await settle();
}
export async function cleanup() {
    mounted?.unmount();
    mounted = null;
    aiRoomTasks.clear();
}
