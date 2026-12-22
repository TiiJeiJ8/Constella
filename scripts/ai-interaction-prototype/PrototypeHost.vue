<template>
    <div class="prototype-host" :class="[{ 'prototype-active': !baseline }, 'layout-' + variant]">
        <KeepAlive><CanvasView :key="roomId" ref="view" :room-id="roomId" /></KeepAlive>
        <template v-if="!baseline">
            <div class="prototype-zoom-pill" aria-label="画布视图">
                <button
                    class="p-icon"
                    aria-label="缩小画布"
                    @click="native?.handleStatusZoom(1 / 1.18)"
                >
                    <MinusIcon />
                </button>
                <span>{{ native?.zoom || 100 }}%</span>
                <button
                    class="p-icon"
                    aria-label="放大画布"
                    @click="native?.handleStatusZoom(1.18)"
                >
                    <AddIcon />
                </button>
                <span class="p-divider"></span
                ><button
                    class="p-icon"
                    aria-label="适应窗口"
                    @click="native?.handleStatusFitView()"
                >
                    <FullscreenIcon />
                </button>
                <span v-if="selectedIds.length" class="prototype-selection-count"
                    >已选 {{ selectedIds.length }}</span
                >
                <details class="prototype-coordinate-menu">
                    <summary aria-label="视图详情">⋯</summary>
                    <div class="p-menu">
                        <span
                            >画布位置 {{ native?.position?.x || 0 }},
                            {{ native?.position?.y || 0 }}</span
                        ><span>{{ room?.nodes.nodes.value.length || 0 }} 个节点</span>
                    </div>
                </details>
            </div>
            <button
                class="prototype-room-chat"
                aria-label="展开房间聊天"
                aria-controls="prototype-room-chat-panel"
                :aria-expanded="Boolean(native?.isChatPanelOpen)"
                :data-surface-open="native?.isChatPanelOpen ? '' : undefined"
                @click="toggleRoomChat"
            >
                <ChatBubbleIcon aria-hidden="true" /> 房间聊天
            </button>
            <button
                v-if="backgroundRoom"
                class="prototype-background-notice"
                @click="showBackgroundResult"
            >
                另一房间的草稿已完成 <span>查看 ↗</span>
            </button>
            <button
                class="prototype-assistant-bubble"
                :class="{ active: assistantOpen, 'is-busy': generating }"
                :aria-expanded="assistantOpen"
                :data-surface-open="assistantOpen ? '' : undefined"
                aria-controls="prototype-assistant-panel"
                aria-label="打开或收起助手"
                :title="assistantOpen ? '收起助手' : '问问助手'"
                @click="toggleAssistant"
            >
                <AssistantFace :busy="generating" />
                <i v-if="generating" class="assistant-busy-dot"></i>
            </button>
            <SurfaceTransition
                :open="assistantOpen"
                origin=".prototype-assistant-bubble"
                name="assistant"
                symbol=".assistant-face"
                destination=".assistant-title .assistant-face"
                @toggle="toggleAssistant"
            >
                <section
                    v-show="assistantOpen"
                    id="prototype-assistant-panel"
                    class="prototype-assistant"
                    :class="[
                        'mode-' + variant,
                        { 'editor-companion': Boolean(native?.editingNodeId) },
                    ]"
                    role="region"
                    aria-label="房间智能助手"
                    :aria-hidden="!assistantOpen"
                    tabindex="-1"
                    @keydown.esc.stop="closeAssistant"
                >
                    <header class="assistant-heading">
                        <div class="assistant-title">
                            <AssistantFace class="assistant-avatar" :busy="generating" />
                            <div>
                                <h2>助手</h2>
                                <small>{{ room?.roomName.value }}</small>
                            </div>
                        </div>
                        <div class="assistant-heading-actions">
                            <button
                                class="p-icon"
                                aria-label="查看任务历史"
                                :aria-pressed="historyOpen"
                                @click="
                                    historyOpen = !historyOpen;
                                    templatesOpen = false;
                                "
                            >
                                <HistoryIcon /></button
                            ><button
                                class="p-icon"
                                aria-label="切换助手形态"
                                @click="cycleVariant()"
                            >
                                <ViewColumnIcon /></button
                            ><button class="p-icon" aria-label="收起助手" @click="closeAssistant">
                                <MinusIcon />
                            </button>
                        </div>
                    </header>
                    <div v-if="historyOpen" class="assistant-secondary-view">
                        <header>
                            <h3>本房间的任务</h3>
                            <button
                                class="p-icon"
                                aria-label="关闭历史"
                                @click="historyOpen = false"
                            >
                                <CloseIcon />
                            </button>
                        </header>
                        <p
                            v-if="
                                !conversation.messages.some(
                                    (message) => message.role === 'assistant',
                                )
                            "
                            class="p-muted"
                        >
                            开始对话后，草稿会保留在这里。
                        </p>
                        <button
                            v-for="message in conversation.messages.filter(
                                (message) => message.role === 'assistant',
                            )"
                            :key="message.id"
                            class="assistant-history-row"
                            @click="
                                historyOpen = false;
                                scrollToMessage(message.id);
                            "
                        >
                            <strong>{{ message.prompt.slice(0, 24) }}</strong
                            ><small>{{
                                message.phase === 'generating'
                                    ? '生成中'
                                    : message.adoptedId
                                      ? '已加入画布'
                                      : '待审阅'
                            }}</small>
                        </button>
                    </div>
                    <div v-else-if="templatesOpen" class="assistant-secondary-view">
                        <header>
                            <h3>快捷指令</h3>
                            <button
                                class="p-icon"
                                aria-label="关闭快捷指令"
                                @click="templatesOpen = false"
                            >
                                <CloseIcon />
                            </button>
                        </header>
                        <template v-if="editingTemplate === null"
                            ><div
                                v-for="(template, index) in templates"
                                :key="index"
                                class="assistant-template-row"
                            >
                                <button
                                    @click="
                                        conversation.input = template.prompt;
                                        templatesOpen = false;
                                    "
                                >
                                    <strong>{{ template.title }}</strong
                                    ><small>{{ template.prompt }}</small></button
                                ><button
                                    class="p-icon"
                                    :aria-label="'编辑 ' + template.title"
                                    @click="editTemplate(index)"
                                >
                                    <EditIcon />
                                </button>
                            </div>
                            <button class="p-button" @click="editTemplate(-1)">
                                <AddIcon /> 新建快捷指令
                            </button></template
                        >
                        <form v-else class="assistant-template-form" @submit.prevent="saveTemplate">
                            <label>名称<input v-model="templateTitle" required /></label
                            ><label
                                >指令<textarea v-model="templatePrompt" rows="5" required />
                            </label>
                            <div class="p-actions">
                                <button
                                    class="p-button"
                                    type="button"
                                    @click="editingTemplate = null"
                                >
                                    取消</button
                                ><button class="p-button primary" type="submit">保存</button>
                            </div>
                        </form>
                    </div>
                    <div
                        v-else
                        ref="messageList"
                        class="assistant-messages"
                        aria-live="polite"
                        @scroll="conversation.scrollTop = ($event.target as HTMLElement).scrollTop"
                    >
                        <div v-if="!conversation.messages.length" class="assistant-empty">
                            <h3>从眼前的材料开始</h3>
                            <p>选好节点，说说你想完成什么。</p>
                            <div class="assistant-suggestions">
                                <button @click="useTemplate(0)">
                                    <FileIcon /><span>整理实施方案</span
                                    ><ArrowRightUpIcon /></button
                                ><button @click="useTemplate(1)">
                                    <CheckIcon /><span>提炼已确认的决定</span><ArrowRightUpIcon />
                                </button>
                            </div>
                        </div>
                        <article
                            v-for="message in conversation.messages"
                            :id="message.id"
                            :key="message.id"
                            class="assistant-message"
                            :class="message.role"
                        >
                            <template v-if="message.role === 'user'"
                                ><div class="assistant-user-body">
                                    {{ message.body }}
                                </div>
                                <small>{{ message.sources.length }} 份材料</small></template
                            >
                            <template v-else>
                                <div class="assistant-response-label">
                                    <strong>{{
                                        message.phase === 'generating'
                                            ? '正在整理材料'
                                            : message.phase === 'stopped'
                                              ? '已停止，保留已生成内容'
                                              : '草稿'
                                    }}</strong
                                    ><span
                                        v-if="message.phase === 'generating'"
                                        class="assistant-writing"
                                        >•••</span
                                    >
                                </div>
                                <textarea
                                    v-if="editingMessage === message.id"
                                    v-model="message.body"
                                    class="assistant-review-editor"
                                    aria-label="编辑草稿正文"
                                    rows="12"
                                />
                                <div v-else class="assistant-response-body">
                                    {{ message.body }}
                                </div>
                                <div
                                    v-if="message.phase !== 'generating'"
                                    class="assistant-response-actions"
                                >
                                    <button
                                        class="p-text-button"
                                        @click="
                                            editingMessage =
                                                editingMessage === message.id ? '' : message.id
                                        "
                                    >
                                        <EditIcon />{{
                                            editingMessage === message.id ? '完成编辑' : '编辑'
                                        }}</button
                                    ><button class="p-text-button" @click="copyMessage(message)">
                                        <CopyIcon />复制</button
                                    ><button
                                        class="p-text-button"
                                        @click="previewSources = message.sources"
                                    >
                                        <LinkIcon />{{ message.sources.length }}
                                        个来源
                                    </button>
                                </div>
                                <div
                                    v-if="message.phase !== 'generating' && message.body"
                                    class="assistant-adoption"
                                >
                                    <template v-if="!adoptionExists(message)"
                                        ><button
                                            class="p-button primary"
                                            @click="adopt(message, false)"
                                        >
                                            <AddIcon />新建节点</button
                                        ><button
                                            class="p-button"
                                            @click="
                                                parentMessage = message.id;
                                                parentId = message.sources[0]?.nodeId || '';
                                            "
                                        >
                                            <LinkIcon />挂为子节点
                                            <ChevronDownIcon /></button></template
                                    ><button
                                        v-else
                                        class="p-text-button"
                                        @click="
                                            native?.handleNodeSelectFromPanel(message.adoptedId)
                                        "
                                    >
                                        <CheckIcon />已加入画布 · 定位
                                        <ArrowRightUpIcon />
                                    </button>
                                </div>
                                <div
                                    v-if="parentMessage === message.id && !adoptionExists(message)"
                                    class="assistant-parent-picker"
                                >
                                    <select v-model="parentId" aria-label="选择父节点">
                                        <option
                                            v-for="source in message.sources.filter((source) =>
                                                room?.nodes.getNode(source.nodeId),
                                            )"
                                            :key="source.nodeId"
                                            :value="source.nodeId"
                                        >
                                            {{ source.title }}
                                        </option></select
                                    ><button
                                        class="p-button primary"
                                        :disabled="!parentId"
                                        @click="adopt(message, true)"
                                    >
                                        确认创建</button
                                    ><button
                                        class="p-icon"
                                        aria-label="取消挂接"
                                        @click="parentMessage = ''"
                                    >
                                        <CloseIcon />
                                    </button>
                                </div>
                            </template>
                        </article>
                    </div>
                    <form class="assistant-composer" @submit.prevent="send">
                        <p v-if="conversation.warning" class="assistant-warning" role="alert">
                            {{ conversation.warning }}
                        </p>
                        <div class="assistant-context-line">
                            <button
                                type="button"
                                class="assistant-context-chip"
                                :class="{ stale: staleSources.length }"
                                @click="previewSources = conversation.sources"
                            >
                                <FileIcon /><span>{{ contextLabel }}</span
                                ><ChevronDownIcon /></button
                            ><button
                                type="button"
                                class="p-icon"
                                aria-label="添加材料"
                                @click="contextPicker = !contextPicker"
                            >
                                <AddIcon /></button
                            ><button
                                v-if="conversation.pinned"
                                type="button"
                                class="p-text-button context-follow"
                                @click="followSelection"
                            >
                                跟随选择
                            </button>
                        </div>
                        <div v-if="contextPicker" class="assistant-context-picker">
                            <button
                                v-for="node in availableNodes"
                                :key="node.id"
                                type="button"
                                @click="addContext(node.id)"
                            >
                                <span>{{
                                    conversation.sources.some((source) => source.nodeId === node.id)
                                        ? '✓'
                                        : '＋'
                                }}</span
                                >{{ titleFor(node.content?.data || '') }}
                            </button>
                        </div>
                        <textarea
                            v-model="conversation.input"
                            class="assistant-input"
                            aria-label="发送给助手的要求"
                            placeholder="想用这些材料做些什么？"
                            rows="3"
                            @keydown.enter.exact.prevent="send"
                        />
                        <div class="assistant-composer-bottom">
                            <div class="assistant-composer-tools">
                                <button
                                    type="button"
                                    class="p-icon assistant-shortcuts"
                                    aria-label="选择快捷指令"
                                    @click="
                                        templatesOpen = !templatesOpen;
                                        historyOpen = false;
                                    "
                                >
                                    <KeyboardIcon />
                                </button>
                                <div class="assistant-model-picker">
                                    <select
                                        v-model="providerDemo.defaultModel"
                                        aria-label="助手模型"
                                    >
                                        <option
                                            v-for="model in enabledModels"
                                            :key="model.key"
                                            :value="model.key"
                                            :disabled="model.blocked"
                                        >
                                            {{ model.name }}{{ model.blocked ? ' · 凭据失效' : '' }}
                                        </option></select
                                    ><ChevronDownIcon aria-hidden="true" />
                                </div>
                                <button
                                    type="button"
                                    class="p-icon"
                                    aria-label="配置供应商"
                                    @click="settingsOpen = true"
                                >
                                    <SettingIcon />
                                </button>
                            </div>
                            <button
                                v-if="generating"
                                type="button"
                                class="assistant-send stop"
                                aria-label="停止生成"
                                @click="stopGeneration"
                            >
                                <StopIcon /></button
                            ><button
                                v-else
                                type="submit"
                                class="assistant-send"
                                aria-label="发送消息"
                                :disabled="
                                    !conversation.input.trim() || !conversation.sources.length
                                "
                            >
                                <ArrowUpIcon />
                            </button>
                        </div>
                        <div class="assistant-composer-note">
                            <button type="button" @click="requestOpen = true">
                                {{ conversation.sources.length }} 份材料 · 发送前核对
                                <ArrowRightUpIcon /></button
                            ><span>Enter 发送</span>
                        </div>
                    </form>
                </section>
            </SurfaceTransition>
            <div
                v-if="previewSources !== null || requestOpen"
                class="prototype-context-overlay"
                @click.self="
                    previewSources = null;
                    requestOpen = false;
                "
            >
                <section
                    class="prototype-source-dialog"
                    role="dialog"
                    aria-modal="true"
                    :aria-label="requestOpen ? '核对本次发送' : '查看来源材料'"
                >
                    <header>
                        <h3>{{ requestOpen ? '核对本次发送' : '来源材料' }}</h3>
                        <button
                            class="p-icon"
                            aria-label="关闭材料"
                            @click="
                                previewSources = null;
                                requestOpen = false;
                            "
                        >
                            <CloseIcon />
                        </button>
                    </header>
                    <p v-if="requestOpen" class="p-muted">
                        {{ selectedModel?.provider }} / {{ selectedModel?.name }} ·
                        {{ selectedProviderUrl }}
                    </p>
                    <article
                        v-for="source in previewSources || conversation.sources"
                        :key="source.nodeId"
                        class="prototype-source-item"
                    >
                        <header>
                            <strong>{{ source.title }}</strong
                            ><span
                                >{{ source.range ? '选区 · ' : ''
                                }}{{ source.text.length }} 字</span
                            ><button
                                v-if="previewSources === conversation.sources"
                                class="p-icon"
                                :aria-label="'移除 ' + source.title"
                                @click="removeContext(source.nodeId)"
                            >
                                <CloseIcon />
                            </button>
                        </header>
                        <p v-if="sourceStale(source)" class="assistant-warning">
                            来源已变化或删除，请重新选取。
                        </p>
                        <pre>{{ source.text }}</pre>
                    </article>
                    <details v-if="requestOpen" class="prototype-request-json">
                        <summary>本次演示请求结构</summary>
                        <pre>{{ requestPreview }}</pre>
                    </details>
                    <button
                        v-if="staleSources.length"
                        class="p-button primary"
                        @click="refreshSources"
                    >
                        更新材料快照
                    </button>
                </section>
            </div>
            <SettingsPanel v-model="settingsOpen" initial-category="ai" />
        </template>
        <nav v-if="!clean" class="prototype-review-controls" aria-label="Demo 审查工具">
            <strong>DEMO</strong><span class="prototype-simulation-label">本机模拟</span
            ><button
                :class="{ selected: !settingsOpen }"
                @click="
                    settingsOpen = false;
                    openAssistant();
                "
            >
                房间</button
            ><button :class="{ selected: settingsOpen }" @click="settingsOpen = true">供应商</button
            ><span class="p-divider"></span
            ><button aria-label="上一个方案" @click="cycleVariant(-1)">‹</button
            ><span>{{ variantLabels[variant] }}</span
            ><button aria-label="下一个方案" @click="cycleVariant(1)">›</button
            ><button
                @click="
                    switchRoom(roomId === 'prototype-alpha' ? 'prototype-beta' : 'prototype-alpha')
                "
            >
                切房</button
            ><button @click="toggleTheme">明暗</button
            ><button :aria-pressed="inspectOpen" @click="inspectOpen = !inspectOpen">状态</button
            ><button aria-label="隐藏审查工具，按 F2 恢复" @click="clean = true">×</button>
        </nav>
        <aside v-if="inspectOpen && !clean" class="prototype-state-inspector">
            <strong>当前演示状态</strong>
            <pre>{{ JSON.stringify(inspectorState, null, 2) }}</pre>
            <div class="p-actions">
                <button @click="setCatalogState('offline')">目录故障</button
                ><button @click="setCatalogState('unauthorized')">凭据失效</button
                ><button @click="setCatalogState('ready')">恢复连接</button
                ><button @click="baseline = !baseline">原房间对照</button>
            </div>
        </aside>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch, KeepAlive } from 'vue';
import CanvasView from '../../src/views/CanvasView.vue';
import SettingsPanel from '../../src/components/base/SettingsPanel.vue';
import { collectMaterials } from '../../src/features/ai/materials';
import textAdapter from '../../src/plugins/text/ai';
import markdownAdapter from '../../src/plugins/markdown/ai';
import { setTheme } from '../../src/utils/theme';
import fixture from '../../../docs/design/ai-integration/fixtures/ai-test-room.constella.json';
import { fixtureRooms } from './room';
import { providerDemo, selectableModels } from './models';
import AssistantFace from './AssistantFace.vue';
import SurfaceTransition from './SurfaceTransition.vue';
import {
    AddIcon,
    ChevronDownIcon,
    CloseIcon,
    CopyIcon,
    FullscreenIcon,
    KeyboardIcon,
    LinkIcon,
    MinusIcon,
    SettingIcon,
} from '../../src/components/icons';
import ArrowRightUpIcon from 'tdesign-icons-vue-next/esm/components/arrow-right-up.js';
import ArrowUpIcon from 'tdesign-icons-vue-next/esm/components/arrow-up.js';
import ChatBubbleIcon from 'tdesign-icons-vue-next/esm/components/chat-bubble.js';
import CheckIcon from 'tdesign-icons-vue-next/esm/components/check.js';
import EditIcon from 'tdesign-icons-vue-next/esm/components/edit-1.js';
import FileIcon from 'tdesign-icons-vue-next/esm/components/file.js';
import HistoryIcon from 'tdesign-icons-vue-next/esm/components/history.js';
import StopIcon from 'tdesign-icons-vue-next/esm/components/stop.js';
import ViewColumnIcon from 'tdesign-icons-vue-next/esm/components/view-column.js';

interface Source {
    nodeId: string;
    title: string;
    text: string;
    document: string;
    kind: string;
    range?: { document: string; start: number; end: number };
}
interface Message {
    id: string;
    role: 'user' | 'assistant';
    body: string;
    prompt: string;
    sources: Source[];
    phase: 'done' | 'generating' | 'stopped';
    adoptedId?: string;
}
interface Conversation {
    input: string;
    sources: Source[];
    messages: Message[];
    pinned: boolean;
    warning: string;
    scrollTop: number;
}
type Variant = 'floating' | 'docked' | 'bottom';
const parameters = new URLSearchParams(location.search);
const view = ref<any>(null),
    roomId = ref('prototype-alpha'),
    settingsOpen = ref(parameters.get('surface') === 'providers');
const baseline = ref(parameters.get('baseline') === '1'),
    clean = ref(parameters.get('clean') === '1'),
    inspectOpen = ref(false);
const assistantOpen = ref(!baseline.value && parameters.get('assistant') === 'open');
const variant = ref<Variant>(
    ['floating', 'docked', 'bottom'].includes(parameters.get('variant') || '')
        ? (parameters.get('variant') as Variant)
        : 'floating',
);
const variantLabels = {
    floating: '浮动聊天',
    docked: '右侧停靠',
    bottom: '底部工作台',
};
const native = computed<any>(() => view.value);
const room = computed<any>(() => {
    view.value;
    return fixtureRooms.get(roomId.value);
});
const conversations = reactive<Record<string, Conversation>>({});
function ensureConversation(id: string) {
    if (!conversations[id])
        conversations[id] = {
            input: '',
            sources: [],
            messages: [],
            pinned: false,
            warning: '',
            scrollTop: 0,
        };
    return conversations[id];
}
const conversation = computed(() => ensureConversation(roomId.value));
const selectedIds = computed<string[]>(() => native.value?.selectedNodeIdList || []);
const enabledModels = computed(selectableModels);
const selectedModel = computed(() =>
    enabledModels.value.find((model) => model.key === providerDemo.defaultModel),
);
const selectedProviderUrl = computed(
    () =>
        providerDemo.providers.find(
            (provider) => provider.id === providerDemo.defaultModel.split('/')[0],
        )?.baseUrl || '',
);
const generating = computed(() =>
    conversation.value.messages.some((message) => message.phase === 'generating'),
);
const messageList = ref<HTMLElement>(),
    previewSources = ref<Source[] | null>(null),
    requestOpen = ref(false),
    contextPicker = ref(false);
const historyOpen = ref(false),
    templatesOpen = ref(false),
    editingMessage = ref(''),
    parentMessage = ref(''),
    parentId = ref(''),
    backgroundRoom = ref('');
const templates = reactive([
    {
        title: '整理实施方案',
        prompt: '请根据所选材料整理一份试点实施方案，包含目标、范围、优先级、风险和待办。区分早期讨论与已确认决定，将未批准的预算、未确定的日期标为待确认，不要补造信息。',
    },
    {
        title: '提炼关键决定',
        prompt: '提炼所选材料中已确认的决定，并列出仍待确认的问题。为每条结论保留来源。',
    },
]);
const editingTemplate = ref<number | null>(null),
    templateTitle = ref(''),
    templatePrompt = ref('');
const availableNodes = computed<any[]>(() =>
    (room.value?.nodes.nodes.value || []).filter(
        (node: any) => ['text', 'markdown'].includes(node.content?.kind) && node.content?.data,
    ),
);
const staleSources = computed(() => conversation.value.sources.filter(sourceStale));
const contextLabel = computed(() => {
    const sources = conversation.value.sources;
    if (!sources.length) return '选择材料';
    if (sources.length === 1)
        return sources[0].range ? '选区 · ' + sources[0].text.length + ' 字' : sources[0].title;
    return sources.length + ' 个节点';
});
const inspectorState = computed(() => ({
    room: roomId.value,
    owner: assistantOpen.value
        ? 'assistant'
        : native.value?.isPanelCollapsed
          ? 'none'
          : 'right-panel',
    variant: variant.value,
    sources: conversation.value.sources.map((source) => ({
        nodeId: source.nodeId,
        range: source.range && [source.range.start, source.range.end],
        characters: source.text.length,
        stale: sourceStale(source),
    })),
    pinned: conversation.value.pinned,
    model: providerDemo.defaultModel,
    tasks: conversation.value.messages
        .filter((message) => message.role === 'assistant')
        .map((message) => ({
            phase: message.phase,
            adopted: Boolean(message.adoptedId),
        })),
    generationNetworkRequests: 0,
}));
const requestPreview = computed(() => {
    const collection = collectMaterials(
        conversation.value.sources.map((source) => ({
            nodeId: source.nodeId,
            ...(source.range ? { range: source.range } : {}),
        })),
        conversation.value.sources.map((source) => ({
            id: source.nodeId,
            kind: source.kind,
            document: source.document,
        })),
        room.value?.edges.edges.value || [],
        new Map([
            ['text', textAdapter],
            ['markdown', markdownAdapter],
        ]),
    );
    return JSON.stringify(
        {
            model: selectedModel.value?.id,
            parameters: selectedModel.value?.parameters,
            messages: [
                {
                    role: 'user',
                    content: {
                        instruction: conversation.value.input,
                        materials: collection.materials,
                        relations: collection.relations,
                    },
                },
            ],
        },
        null,
        2,
    );
});
const intervals = new Map<string, ReturnType<typeof setInterval>>();
let messageCounter = 0;

function titleFor(text: string) {
    return (
        text
            .split('\n')
            .find((line) => line.trim())
            ?.replace(/^#+\s*/, '')
            .slice(0, 36) || '未命名节点'
    );
}
function graphNodes() {
    return (room.value?.nodes.nodes.value || []).map((node: any) => ({
        id: node.id,
        kind: node.content?.kind || '',
        document: node.content?.data || '',
    }));
}
function sourcesFor(ids: string[], range?: Source['range']) {
    const nodes = graphNodes();
    const collection = collectMaterials(
        ids.map((nodeId) => ({ nodeId, ...(range ? { range } : {}) })),
        nodes,
        room.value?.edges.edges.value || [],
        new Map([
            ['text', textAdapter],
            ['markdown', markdownAdapter],
        ]),
    );
    return collection.materials.map((material) => {
        const node = nodes.find((node: any) => node.id === material.nodeId)!;
        return {
            nodeId: node.id,
            title: titleFor(node.document),
            text: material.text,
            document: node.document,
            kind: node.kind,
            ...(range ? { range: { ...range } } : {}),
        };
    }) as Source[];
}
function sourceStale(source: Source) {
    const current = room.value?.nodes.getNode(source.nodeId);
    return !current || current.content?.data !== source.document;
}
function openAssistant() {
    assistantOpen.value = true;
    if (native.value) {
        native.value.isPanelCollapsed = true;
        if (innerWidth < 900) native.value.isChatPanelOpen = false;
    }
    historyOpen.value = false;
    updateEditorLayout();
}
function closeAssistant() {
    assistantOpen.value = false;
    updateEditorLayout();
}
function toggleAssistant() {
    if (assistantOpen.value) closeAssistant();
    else {
        if (native.value?.editingNodeId && !conversation.value.pinned)
            conversation.value.sources = sourcesFor([native.value.editingNodeId]);
        openAssistant();
    }
}
function toggleRoomChat() {
    if (!native.value) return;
    native.value.isChatPanelOpen = !native.value.isChatPanelOpen;
}
function cycleVariant(direction = 1) {
    const options: Variant[] = ['floating', 'docked', 'bottom'];
    variant.value =
        options[(options.indexOf(variant.value) + direction + options.length) % options.length];
    const url = new URL(location.href);
    url.searchParams.set('variant', variant.value);
    history.replaceState(null, '', url);
}
function updateEditorLayout() {
    document.body.dataset.prototypeEditorAssistant =
        assistantOpen.value && native.value?.editingNodeId ? 'true' : 'false';
}
function toggleTheme() {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}
function selectNodes(ids: string[]) {
    native.value?.handleNodeSelect(ids);
}
function followSelection() {
    conversation.value.pinned = false;
    conversation.value.sources = sourcesFor(selectedIds.value);
    conversation.value.warning = '';
}
function addContext(id: string) {
    if (!conversation.value.sources.some((source) => source.nodeId === id))
        conversation.value.sources.push(...sourcesFor([id]));
    conversation.value.pinned = true;
    contextPicker.value = false;
}
function removeContext(id: string) {
    conversation.value.sources = conversation.value.sources.filter(
        (source) => source.nodeId !== id,
    );
    conversation.value.pinned = true;
}
function refreshSources() {
    const staleSelection = conversation.value.sources.some(
        (source) => source.range && sourceStale(source),
    );
    conversation.value.sources = conversation.value.sources.flatMap((source) =>
        source.range ? [source] : sourcesFor([source.nodeId]),
    );
    conversation.value.warning = staleSelection
        ? '选区对应的原文已变化，请回到编辑器重新选取。'
        : '';
}
function useTemplate(index: number) {
    conversation.value.input = templates[index].prompt;
    nextTick(() => document.querySelector<HTMLTextAreaElement>('.assistant-input')?.focus());
}
function editTemplate(index: number) {
    editingTemplate.value = index;
    templateTitle.value = templates[index]?.title || '';
    templatePrompt.value = templates[index]?.prompt || '';
}
function saveTemplate() {
    const template = {
        title: templateTitle.value,
        prompt: templatePrompt.value,
    };
    if (editingTemplate.value === -1) templates.push(template);
    else templates[editingTemplate.value!] = template;
    editingTemplate.value = null;
}
function scrollToMessage(id: string) {
    nextTick(() =>
        document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
    );
}
function scrollMessages() {
    nextTick(() => {
        if (messageList.value) messageList.value.scrollTop = messageList.value.scrollHeight;
    });
}
function send() {
    const current = conversation.value;
    if (generating.value || !current.input.trim() || !current.sources.length) return;
    if (staleSources.value.length) {
        current.warning = '材料已变化，请打开来源并更新后发送。';
        return;
    }
    if (!selectedModel.value || selectedModel.value.blocked) {
        current.warning = '当前模型的凭据需要更新。请打开供应商设置。';
        return;
    }
    current.warning = '';
    const sources = JSON.parse(JSON.stringify(current.sources)) as Source[];
    const prompt = current.input.trim();
    current.messages.push({
        id: 'message-' + ++messageCounter,
        role: 'user',
        body: prompt,
        prompt,
        sources,
        phase: 'done',
    });
    current.messages.push({
        id: 'message-' + ++messageCounter,
        role: 'assistant',
        body: '',
        prompt,
        sources,
        phase: 'generating',
    });
    const message = current.messages[current.messages.length - 1];
    current.input = '';
    current.pinned = true;
    const taskRoom = roomId.value;
    const content =
        sources.length === 1
            ? '材料摘要\n\n' +
              sources[0].text.slice(0, 380) +
              '\n\n待确认\n请结合原文核实负责人、日期与验收条件。[1]\n\n本段为交互演示的合成草稿。'
            : sources.length < 5
              ? '材料整理\n\n' +
                sources
                    .map((source, index) => source.text.slice(0, 180) + ' [' + (index + 1) + ']')
                    .join('\n\n') +
                '\n\n本段为交互演示的合成草稿。'
              : '试点实施方案\n\n目标\n围绕材料中确认的目标形成可验收的小规模试点。[1][2]\n\n范围与优先级\n先完成已确认范围，按目标、用户反馈与约束安排优先级。早期讨论中的扩展设想保留为候选，不直接纳入承诺。[2][3][5]\n\n风险与待确认\n预算以正式批准为准，当前标为待确认。日期以最终排期为准，当前标为待确认。对照约束逐项核实依赖与验收条件。[4][5]\n\n下一步\n确认负责人、验收标准与未决事项后，再锁定试点安排。\n\n本段为交互演示的合成草稿，请结合来源审阅。';
    let offset = 0;
    intervals.set(
        message.id,
        setInterval(() => {
            offset += 24;
            message.body = content.slice(0, offset);
            if (roomId.value === taskRoom) scrollMessages();
            if (offset >= content.length) {
                clearInterval(intervals.get(message.id));
                intervals.delete(message.id);
                message.phase = 'done';
                if (roomId.value !== taskRoom) backgroundRoom.value = taskRoom;
            }
        }, 100),
    );
    scrollMessages();
}
function stopGeneration() {
    const message = conversation.value.messages.find((message) => message.phase === 'generating');
    if (message) {
        clearInterval(intervals.get(message.id));
        intervals.delete(message.id);
        message.phase = 'stopped';
    }
}
function adoptionExists(message: Message) {
    return Boolean(message.adoptedId && room.value?.nodes.getNode(message.adoptedId));
}
function adopt(message: Message, asChild: boolean) {
    if (adoptionExists(message) || message.phase === 'generating') return;
    if (asChild && !room.value.nodes.getNode(parentId.value)) {
        conversation.value.warning = '父节点已删除，请重新选择。';
        return;
    }
    const id = 'prototype-result-' + message.id;
    const parent = asChild ? room.value.nodes.getNode(parentId.value) : null;
    room.value.nodes.transactIsolated(() => {
        room.value.nodes.createNode({
            id,
            x: parent ? parent.x + parent.width + 100 : 560,
            y: parent ? parent.y : 1420,
            width: 460,
            height: 370,
            fill: '#4A148C',
            stroke: '#6A1B9A',
            content: {
                kind: 'text',
                data: message.body,
                displayMode: 'full',
                metadata: {
                    prototype: true,
                    sources: message.sources.map((source) => ({
                        nodeId: source.nodeId,
                        title: source.title,
                    })),
                },
            },
        });
        if (parent)
            room.value.edges.createEdge({
                id: id + '-edge',
                sourceId: parent.id,
                targetId: id,
                type: 'bezier',
                startArrow: 'none',
                endArrow: 'arrow',
                relationKind: 'parent-child',
                color: '#a5b4fc',
                strokeWidth: 2,
            });
    }, 'prototype-assistant');
    message.adoptedId = id;
    parentMessage.value = '';
    native.value?.handleNodeSelectFromPanel(id);
}
async function copyMessage(message: Message) {
    await navigator.clipboard.writeText(message.body);
    conversation.value.warning = '已复制草稿';
}
let switchingRoom = false;
async function switchRoom(id: string) {
    switchingRoom = true;
    try {
        if (native.value) native.value.editingNodeId = null;
        roomId.value = id;
        ensureConversation(id);
        await nextTick();
        if (assistantOpen.value && native.value) {
            native.value.isPanelCollapsed = true;
            if (innerWidth < 900) native.value.isChatPanelOpen = false;
        }
        await nextTick();
        window.dispatchEvent(new Event('resize'));
        updateEditorLayout();
    } finally {
        switchingRoom = false;
    }
}
async function showBackgroundResult() {
    const target = backgroundRoom.value;
    if (!target) return;
    await switchRoom(target);
    backgroundRoom.value = '';
    openAssistant();
}
function setCatalogState(state: 'ready' | 'offline' | 'unauthorized') {
    providerDemo.providers.find((provider) => provider.id === providerDemo.selected)!.catalogState =
        state;
}
function editorIntent(event: Event) {
    const payload = (event as CustomEvent).detail;
    if (payload.nodeId !== native.value?.editingNodeId) return;
    const range =
        payload.scope === 'selection' && payload.start !== payload.end
            ? {
                  document: payload.document,
                  start: Math.min(payload.start, payload.end),
                  end: Math.max(payload.start, payload.end),
              }
            : undefined;
    conversation.value.sources = sourcesFor([payload.nodeId], range);
    conversation.value.pinned = true;
    if (event.type === 'prototype-editor-intent') openAssistant();
}

watch([messageList, roomId], () =>
    nextTick(() => {
        if (messageList.value) messageList.value.scrollTop = conversation.value.scrollTop;
    }),
);
watch(
    selectedIds,
    (ids) => {
        if (!conversation.value.pinned && !native.value?.editingNodeId)
            conversation.value.sources = sourcesFor(ids);
    },
    { deep: true },
);
watch(
    () => native.value?.editingNodeId,
    (id) => {
        if (id) {
            conversation.value.sources = sourcesFor([id]);
            conversation.value.pinned = false;
            conversation.value.warning = '';
        }
        updateEditorLayout();
    },
);
watch(
    () => native.value?.isPanelCollapsed,
    (collapsed) => {
        if (collapsed === false && !baseline.value && !switchingRoom) {
            closeAssistant();
            if (innerWidth < 900) native.value.isChatPanelOpen = false;
        }
    },
);
watch(
    () => native.value?.isChatPanelOpen,
    (open) => {
        if (open && innerWidth < 900 && !baseline.value && !switchingRoom) {
            closeAssistant();
            native.value.isPanelCollapsed = true;
        }
    },
);
watch(
    view,
    async (current) => {
        if (!current) return;
        await nextTick();
        const currentRoom = fixtureRooms.get(roomId.value);
        if (!currentRoom || currentRoom.nodes.nodes.value.length) return;
        currentRoom.nodes.undoManager.addToScope(currentRoom.doc.getMap('edges'));
        currentRoom.doc.transact(() => {
            for (const node of fixture.nodes)
                currentRoom.nodes.createNode(JSON.parse(JSON.stringify(node)));
            for (const edge of fixture.edges)
                currentRoom.edges.createEdge(JSON.parse(JSON.stringify(edge)));
        });
        currentRoom.nodes.undoManager.clear();
        await nextTick();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        native.value.handleStatusFitView();
        selectNodes(
            fixture.nodes.filter((node) => /ai-demo-0[1-5]-/.test(node.id)).map((node) => node.id),
        );
        if (!baseline.value) native.value.isPanelCollapsed = true;
        (window as any).constellaPrototype.ready = true;
    },
    { flush: 'post' },
);

onMounted(() => {
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (
                (event.target as HTMLElement).closest('.collapse-btn-standalone') &&
                assistantOpen.value
            )
                closeAssistant();
        },
        true,
    );
    window.addEventListener('prototype-editor-selection', editorIntent);
    window.addEventListener('prototype-editor-intent', editorIntent);
    window.addEventListener('prototype-canvas-intent', (event) => {
        selectNodes((event as CustomEvent).detail);
        followSelection();
        openAssistant();
    });
    window.addEventListener('keydown', (event) => {
        if (event.key === 'F2') {
            event.preventDefault();
            clean.value = !clean.value;
        }
        if (
            !clean.value &&
            ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
            !(event.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')
        ) {
            event.preventDefault();
            cycleVariant(event.key === 'ArrowLeft' ? -1 : 1);
        }
    });
    (window as any).constellaPrototype = {
        ready: false,
        state: () => JSON.parse(JSON.stringify(inspectorState.value)),
        sources: () => JSON.parse(JSON.stringify(conversation.value.sources)),
        conversation: () => JSON.parse(JSON.stringify(conversation.value)),
        room: () => ({
            nodes: room.value.nodes.nodes.value.length,
            edges: room.value.edges.edges.value.length,
        }),
        openAssistant,
        closeAssistant,
        selectNodes,
        switchRoom,
        send,
        setVariant: (value: Variant) => {
            variant.value = value;
        },
        setSettings: (value: boolean) => {
            settingsOpen.value = value;
        },
        setBaseline: (value: boolean) => {
            baseline.value = value;
        },
        setClean: (value: boolean) => {
            clean.value = value;
        },
        setCatalogState,
        providerDemo,
        openEditor: (id: string) => {
            native.value.editingNodeId = id;
        },
        changeSource: (id: string, data: string) => room.value.nodes.updateNodeContent(id, data),
        deleteSource: (id: string) => room.value.nodes.deleteNode(id),
        undo: () => native.value.handleUndo(),
        redo: () => native.value.handleRedo(),
        snapshot: () => room.value.doc.getMap('nodes').toJSON(),
    };
});
</script>
