<template>
    <section
        class="prototype-providers settings-section"
        aria-label="供应商与模型"
    >
        <header class="provider-section-heading">
            <h2 class="section-title">供应商与模型</h2>
        </header>
        <aside class="provider-connections">
            <div class="provider-list-heading">
                <h3>连接</h3>
                <button
                    class="p-text-button"
                    aria-label="添加供应商"
                    @click="addingConnection = true"
                >
                    <AddIcon />添加连接
                </button>
            </div>
            <button
                v-for="provider in providerDemo.providers"
                :key="provider.id"
                class="provider-connection"
                :class="{ selected: provider.id === providerDemo.selected }"
                :aria-pressed="provider.id === providerDemo.selected"
                @click="chooseProvider(provider.id)"
            >
                <span class="provider-mark" :data-provider="provider.id">{{
                    provider.mark
                }}</span>
                <span class="provider-connection-name"
                    ><strong>{{ provider.name }}</strong
                    ><small
                        >{{
                            provider.models.filter((model) => model.enabled)
                                .length
                        }}
                        个已加入</small
                    ></span
                >
                <span
                    class="p-status-dot"
                    :class="{
                        muted: !provider.connected,
                        danger: provider.catalogState === 'unauthorized',
                    }"
                ></span>
            </button>
        </aside>
        <main class="provider-workspace">
            <header class="provider-workspace-heading">
                <div>
                    <h3>{{ selected.name }}</h3>
                    <p>
                        {{
                            selected.models.filter((model) => model.enabled)
                                .length
                        }}
                        个模型已加入助手
                    </p>
                </div>
                <button
                    class="p-button"
                    :aria-expanded="connectionOpen"
                    @click="connectionOpen = !connectionOpen"
                >
                    <SettingIcon />连接设置
                    <ChevronDownIcon :class="{ expanded: connectionOpen }" />
                </button>
            </header>
            <form
                v-if="connectionOpen"
                class="provider-connection-form"
                @submit.prevent="saveConnection"
            >
                <label
                    >连接名称<input
                        v-model="selected.name"
                        required
                        maxlength="120"
                /></label>
                <label
                    >API 地址<input
                        v-model="selected.baseUrl"
                        required
                        type="url"
                        spellcheck="false"
                /></label>
                <label
                    >API Key<input
                        v-model="keyInput"
                        type="password"
                        autocomplete="off"
                        :required="
                            !selected.connected ||
                            selected.catalogState === 'unauthorized'
                        "
                        :placeholder="
                            selected.catalogState === 'unauthorized'
                                ? '输入新的 Key'
                                : selected.connected
                                  ? '已保存，留空保留'
                                  : '输入 Key'
                        "
                /></label>
                <details class="provider-advanced">
                    <summary>高级设置</summary>
                    <label
                        >请求协议<select>
                            <option>OpenAI Chat Completions</option>
                        </select></label
                    ><label class="p-check"
                        ><input type="checkbox" checked /> 在此设备安全保存
                        Key</label
                    >
                </details>
                <div class="p-actions">
                    <span class="p-muted">{{
                        selected.connected ? '凭据已保存' : '尚未填写凭据'
                    }}</span
                    ><button class="p-button primary" type="submit">
                        保存连接
                    </button>
                </div>
            </form>
            <p
                v-if="selected.catalogState === 'offline'"
                class="provider-state-notice"
                role="status"
            >
                目录暂时无法刷新。已加入的模型保留，可手填准确 ID。<button
                    @click="refreshCatalog"
                >
                    重试
                </button>
            </p>
            <p
                v-if="selected.catalogState === 'unauthorized'"
                class="provider-state-notice danger"
                role="alert"
            >
                凭据失效，请检查 Key 与访问权限。<button
                    @click="connectionOpen = true"
                >
                    更新 Key
                </button>
            </p>
            <p v-if="!selected.connected" class="provider-state-notice">
                填写 API Key 后即可连接。<button @click="connectionOpen = true">
                    配置连接
                </button>
            </p>
            <div class="provider-model-toolbar">
                <label class="provider-search"
                    ><SearchIcon aria-hidden="true" /><input
                        v-model="search"
                        name="prototype-model-search"
                        placeholder="搜索模型"
                        aria-label="搜索模型"
                /></label>
                <button
                    class="p-icon"
                    aria-label="刷新模型目录"
                    :disabled="refreshing"
                    @click="refreshCatalog"
                >
                    <RefreshIcon :class="{ refreshing }" />
                </button>
                <button
                    class="p-button"
                    aria-label="手动添加模型"
                    :aria-expanded="manualOpen"
                    @click="manualOpen = !manualOpen"
                >
                    <AddIcon />手动添加
                </button>
            </div>
            <form
                v-if="manualOpen"
                class="provider-manual"
                @submit.prevent="addModel"
            >
                <input
                    v-model="manualId"
                    name="prototype-manual-id"
                    aria-label="准确模型 ID"
                    placeholder="输入准确的模型 ID"
                    required
                    maxlength="256"
                /><button class="p-button primary" type="submit">
                    加入模型
                </button>
            </form>
            <div class="provider-model-filter">
                <div class="p-segments">
                    <button
                        :class="{ active: !enabledOnly }"
                        @click="enabledOnly = false"
                    >
                        全部 {{ selected.models.length }}</button
                    ><button
                        :class="{ active: enabledOnly }"
                        @click="enabledOnly = true"
                    >
                        已加入
                        {{
                            selected.models.filter((model) => model.enabled)
                                .length
                        }}
                    </button>
                </div>
                <button class="p-text-button" @click="joinFiltered">
                    加入{{ search ? '搜索结果' : '全部' }}
                </button>
            </div>
            <div class="provider-model-list" role="list">
                <article
                    v-for="model in filtered"
                    :key="model.id"
                    class="provider-model-row"
                    :data-prototype-model="model.id"
                    role="listitem"
                >
                    <label class="provider-model-select"
                        ><input
                            type="checkbox"
                            :checked="model.enabled"
                            :aria-label="'加入 ' + model.name"
                            @change="
                                toggleModel(
                                    model,
                                    ($event.target as HTMLInputElement).checked,
                                )
                            "
                        /><span
                            ><strong>{{ model.name }}</strong
                            ><small
                                >{{ model.id
                                }}<span v-if="model.manual">
                                    · 手填</span
                                ></small
                            ></span
                        ></label
                    >
                    <span
                        class="provider-model-state"
                        :class="model.status"
                        :title="stateDescription(model)"
                        >{{ statusLabels[model.status] }}</span
                    >
                    <button
                        class="p-icon model-default"
                        :class="{
                            chosen:
                                providerDemo.defaultModel ===
                                selected.id + '/' + model.id,
                        }"
                        :disabled="!model.enabled"
                        :aria-label="
                            (providerDemo.defaultModel ===
                            selected.id + '/' + model.id
                                ? '默认模型 '
                                : '设为默认 ') + model.name
                        "
                        :aria-pressed="
                            providerDemo.defaultModel ===
                            selected.id + '/' + model.id
                        "
                        @click="
                            providerDemo.defaultModel =
                                selected.id + '/' + model.id
                        "
                    >
                        <StarFilledIcon
                            v-if="
                                providerDemo.defaultModel ===
                                selected.id + '/' + model.id
                            "
                        />
                        <StarIcon v-else />
                    </button>
                    <details class="provider-model-more">
                        <summary :aria-label="model.name + ' 的更多操作'">
                            <MoreIcon />
                        </summary>
                        <div class="p-menu">
                            <button @click="prepareTest(model, $event)">
                                测试一次</button
                            ><button
                                @click="
                                    parameterModel = model;
                                    closeMenu($event);
                                "
                            >
                                请求参数</button
                            ><button
                                v-if="model.status === 'catalog-missing'"
                                @click="useManual(model, $event)"
                            >
                                按手填 ID 使用
                            </button>
                        </div>
                    </details>
                </article>
                <div v-if="!filtered.length" class="provider-model-empty">
                    <strong>没有找到这个模型</strong>
                    <p>可以直接添加准确的模型 ID。</p>
                    <button
                        class="p-button"
                        @click="
                            manualId = search;
                            manualOpen = true;
                        "
                    >
                        手动添加
                    </button>
                </div>
            </div>
            <footer class="provider-list-footer">
                <span>勾选后可在助手中选择</span
                ><span v-if="notice" role="status">{{ notice }}</span
                ><span v-else><StarIcon />默认模型</span>
            </footer>
        </main>
        <div
            v-if="addingConnection || pendingTest || parameterModel"
            class="provider-inline-overlay"
            @click.self="closeDialog"
        >
            <section
                class="provider-mini-dialog"
                role="dialog"
                aria-modal="true"
                :aria-label="
                    addingConnection
                        ? '添加供应商'
                        : pendingTest
                          ? '测试模型'
                          : '请求参数'
                "
            >
                <header>
                    <h3>
                        {{
                            addingConnection
                                ? '添加供应商'
                                : pendingTest
                                  ? '测试模型'
                                  : '请求参数'
                        }}
                    </h3>
                    <button
                        class="p-icon"
                        aria-label="关闭"
                        @click="closeDialog"
                    >
                        ×
                    </button>
                </header>
                <form v-if="addingConnection" @submit.prevent="addConnection">
                    <label
                        >供应商<select
                            v-model="newPreset"
                            @change="applyPreset"
                        >
                            <option>自定义</option>
                            <option>Magpie</option>
                            <option>OpenAI</option>
                            <option>DeepSeek</option>
                        </select></label
                    >
                    <label>连接名称<input v-model="newName" required /></label
                    ><label
                        >API 地址<input
                            v-model="newUrl"
                            type="url"
                            required /></label
                    ><label
                        >API Key<input
                            type="password"
                            autocomplete="off"
                            required
                    /></label>
                    <button class="p-button primary" type="submit">
                        添加连接
                    </button>
                </form>
                <template v-else-if="pendingTest"
                    ><p>{{ pendingTest.name }}</p>
                    <p class="p-muted">
                        发送一次固定文字测试。正式连接可能产生费用。
                    </p>
                    <details>
                        <summary>查看测试内容</summary>
                        <pre>请只回复 OK。</pre>
                        <code>{{ selected.baseUrl }}/chat/completions</code>
                    </details>
                    <div class="p-actions">
                        <button class="p-button" @click="pendingTest = null">
                            取消</button
                        ><button class="p-button primary" @click="confirmTest">
                            {{ testing ? '正在测试…' : '发送测试' }}
                        </button>
                    </div></template
                >
                <template v-else-if="parameterModel"
                    ><p>{{ parameterModel.name }}</p>
                    <label
                        >回复上限<input
                            v-model.number="parameters.maxTokens"
                            type="number"
                            min="1" /></label
                    ><label
                        >Temperature<input
                            v-model.number="parameters.temperature"
                            type="number"
                            min="0"
                            max="2"
                            step="0.1" /></label
                    ><label
                        >上下文上限<input
                            v-model="parameters.contextLimit"
                            type="number"
                            placeholder="未声明" /></label
                    ><button class="p-button primary" @click="saveParameters">
                        完成
                    </button></template
                >
            </section>
        </div>
    </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
    AddIcon,
    ChevronDownIcon,
    RefreshIcon,
    SearchIcon,
    SettingIcon,
} from '../../src/components/icons';
import MoreIcon from 'tdesign-icons-vue-next/esm/components/more.js';
import StarIcon from 'tdesign-icons-vue-next/esm/components/star.js';
import StarFilledIcon from 'tdesign-icons-vue-next/esm/components/star-filled.js';
import {
    providerDemo,
    selectableModels,
    statusLabels,
    type PrototypeModel,
} from '/scripts/ai-interaction-prototype/models';

const selected = computed(
    () =>
        providerDemo.providers.find(
            (provider) => provider.id === providerDemo.selected,
        )!,
);
const search = ref(''),
    enabledOnly = ref(false),
    connectionOpen = ref(false),
    manualOpen = ref(false),
    manualId = ref(''),
    keyInput = ref('');
const refreshing = ref(false),
    testing = ref(false),
    notice = ref(''),
    addingConnection = ref(false);
const pendingTest = ref<PrototypeModel | null>(null),
    parameterModel = ref<PrototypeModel | null>(null);
const newPreset = ref('自定义'),
    newName = ref(''),
    newUrl = ref('');
const parameters = reactive({
    maxTokens: 2048,
    temperature: 0.7,
    contextLimit: '',
});
watch(parameterModel, (model) => {
    if (model)
        Object.assign(
            parameters,
            model.parameters || {
                maxTokens: 2048,
                temperature: 0.7,
                contextLimit: '',
            },
        );
});
function saveParameters() {
    if (parameterModel.value)
        parameterModel.value.parameters = { ...parameters };
    parameterModel.value = null;
    notice.value = '参数已保存到本次演示';
}
const filtered = computed(() =>
    selected.value.models.filter(
        (model) =>
            (!enabledOnly.value || model.enabled) &&
            (model.name + ' ' + model.id + ' ' + model.family)
                .toLowerCase()
                .includes(search.value.toLowerCase().trim()),
    ),
);

function chooseProvider(id: string) {
    providerDemo.selected = id;
    search.value = '';
    keyInput.value = '';
    connectionOpen.value = false;
    manualOpen.value = false;
    enabledOnly.value = false;
    notice.value = '';
}
function toggleModel(model: PrototypeModel, enabled: boolean) {
    model.enabled = enabled;
    if (
        !enabled &&
        providerDemo.defaultModel === selected.value.id + '/' + model.id
    )
        providerDemo.defaultModel = selectableModels()[0]?.key || '';
}
function joinFiltered() {
    for (const model of filtered.value) model.enabled = true;
}
function addModel() {
    const id = manualId.value.trim();
    if (!id) return;
    const existing = selected.value.models.find((model) => model.id === id);
    if (existing) {
        existing.manual = true;
        existing.enabled = true;
        existing.status = 'untested';
    } else
        selected.value.models.push({
            id,
            name: id,
            family: '自定义',
            enabled: true,
            manual: true,
            status: 'untested',
        });
    manualOpen.value = false;
    manualId.value = '';
    search.value = '';
    notice.value = '已加入，可在助手中选择';
}
function saveConnection() {
    if (
        (!selected.value.connected ||
            selected.value.catalogState === 'unauthorized') &&
        !keyInput.value.trim()
    ) {
        notice.value = '请填写 API Key';
        return;
    }
    selected.value.connected = true;
    selected.value.catalogState = 'ready';
    keyInput.value = '';
    connectionOpen.value = false;
    notice.value = '连接已保存到本次演示';
}
function refreshCatalog() {
    if (
        !selected.value.connected ||
        selected.value.catalogState === 'unauthorized'
    ) {
        notice.value = '请先更新 API Key 与访问权限';
        connectionOpen.value = true;
        return;
    }
    refreshing.value = true;
    const provider = selected.value;
    setTimeout(() => {
        provider.catalogState = 'ready';
        refreshing.value = false;
        notice.value = '目录已刷新';
    }, 240);
}
function stateDescription(model: PrototypeModel) {
    if (model.status === 'catalog-missing')
        return '目录未列出。可按准确 ID 手动加入后使用。';
    if (model.status === 'failed')
        return '上次测试返回权限错误。点击更多操作查看或重试。';
    return model.status === 'passed'
        ? '本次合成测试通过'
        : '尚未进行生成测试，可加入后主动使用';
}
function closeMenu(event: Event) {
    (event.target as HTMLElement).closest('details')?.removeAttribute('open');
}
function prepareTest(model: PrototypeModel, event: Event) {
    pendingTest.value = model;
    closeMenu(event);
}
function useManual(model: PrototypeModel, event: Event) {
    model.manual = true;
    model.enabled = true;
    model.status = 'untested';
    closeMenu(event);
}
function confirmTest() {
    if (testing.value || !pendingTest.value) return;
    testing.value = true;
    const tested = pendingTest.value;
    const provider = selected.value;
    setTimeout(() => {
        tested.status =
            provider.connected &&
            provider.catalogState !== 'unauthorized' &&
            tested.id !== 'example-restricted'
                ? 'passed'
                : 'failed';
        testing.value = false;
        pendingTest.value = null;
        notice.value =
            tested.status === 'passed'
                ? '本机合成测试通过'
                : '合成测试返回权限错误';
    }, 350);
}
function closeDialog() {
    addingConnection.value = false;
    pendingTest.value = null;
    parameterModel.value = null;
}
function applyPreset() {
    newName.value = newPreset.value === '自定义' ? '' : newPreset.value;
    newUrl.value =
        (
            {
                Magpie: 'http://127.0.0.1:3425/v1',
                OpenAI: 'https://api.openai.com/v1',
                DeepSeek: 'https://api.deepseek.com',
            } as Record<string, string>
        )[newPreset.value] || '';
}
function addConnection() {
    const id = 'prototype-provider-' + providerDemo.providers.length;
    providerDemo.providers.push({
        id,
        name: newName.value,
        mark: newName.value.slice(0, 1).toUpperCase(),
        baseUrl: newUrl.value,
        connected: true,
        catalogState: 'ready',
        models: [],
    });
    chooseProvider(id);
    addingConnection.value = false;
    manualOpen.value = true;
}
</script>
