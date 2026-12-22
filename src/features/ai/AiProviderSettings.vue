<template>
    <section
        ref="providerPanel"
        class="ai-provider-settings"
        :aria-label="copy('AI 供应商', 'AI providers')"
    >
        <label class="ai-assistant-preference">
            <span
                ><strong>{{ copy('启用智能助手', 'Enable AI assistant') }}</strong>
                <small>{{
                    copy(
                        '在此设备显示助手入口。关闭将停止生成并保留已有会话。',
                        'Show the assistant on this device. Turning it off stops generation and keeps conversations.'
                    )
                }}</small>
            </span>
            <input
                class="ai-assistant-toggle"
                type="checkbox"
                role="switch"
                :checked="assistantEnabled"
                @change="setAssistantEnabled(checked($event))"
            />
        </label>
        <header class="ai-provider-header">
            <div>
                <h3>{{ copy('AI 供应商', 'AI providers') }}</h3>
                <p>
                    {{
                        copy(
                            '配置仅用于当前客户端、Constella 服务和账号，各房间共用。',
                            'Settings belong to this client, Constella service and account, and are shared across your rooms.'
                        )
                    }}
                </p>
            </div>
            <button
                type="button"
                :disabled="loading"
                @click="verifyIdentity"
                :title="
                    copy(
                        '重新核实当前 Constella 服务和登录账号的身份，以恢复个人 AI 配置。此操作不会向 AI 供应商发送测试请求。',
                        'Verify the current Constella service and signed-in account to restore personal AI settings. This does not test an AI provider.'
                    )
                "
            >
                {{ copy('重新核实身份', 'Verify identity again') }}
            </button>
        </header>
        <p v-if="!store" class="ai-provider-notice" role="status">
            {{ identityMessage }}
        </p>
        <p v-if="error || aiRuntimeError" class="ai-provider-error" role="alert">
            {{ describe(error || aiRuntimeError) }}
        </p>
        <template v-if="store">
            <p class="ai-provider-notice">
                {{
                    desktop
                        ? copy(
                              'API Key 由系统安全存储保护，界面不会回读已保存的 Key。',
                              'API keys are protected by system secure storage. Saved keys are never read back into this interface.'
                          )
                        : copy(
                              'Web 的 API Key 仅保留在本页内存，刷新、关闭或退出后需重新输入。供应商须允许浏览器跨域请求；建议使用 Electron 桌面版。',
                              'Web keys stay in page memory and must be entered again after reload, close or sign-out. Providers must allow browser cross-origin requests. The Electron desktop app is recommended.'
                          )
                }}
            </p>
            <p v-if="store.storageError.value" class="ai-provider-error" role="alert">
                {{
                    copy(
                        '本机配置未能保存。请保留本次输入，检查存储空间后重试。',
                        'Local preferences could not be saved. Keep your input and check local storage before retrying.'
                    )
                }}
            </p>
            <div
                class="ai-provider-connections"
                :aria-label="copy('供应商连接', 'Provider connections')"
            >
                <button
                    v-for="connection in connections"
                    :key="connection.id"
                    type="button"
                    class="ai-connection-card"
                    :data-connection-id="connection.id"
                    :class="{ selected: form.id === connection.id }"
                    :aria-pressed="form.id === connection.id"
                    @click="selectConnection(connection.id)"
                >
                    <span class="ai-connection-mark">{{
                        connection.name.slice(0, 1).toUpperCase()
                    }}</span
                    ><span class="ai-connection-card-body"
                        ><strong>{{ connection.name }}</strong
                        ><span
                            >{{ selectableModels(connection).filter((model) => model.enabled).length }} /
                            {{ selectableModels(connection).length }}
                            {{ copy('已启用', 'enabled') }}</span
                        ><span
                            class="ai-connection-state"
                            :class="{
                                error:
                                    !connection.hasKey || connection.catalogState === 'unauthorized'
                            }"
                            >{{
                                !connection.hasKey
                                    ? copy('需要 Key', 'Key required')
                                    : connection.catalogState === 'unauthorized'
                                      ? copy('鉴权失败', 'Authentication failed')
                                      : connection.refreshing
                                        ? copy('查询中…', 'Fetching…')
                                        : copy('已配置', 'Configured')
                            }}</span
                        ></span
                    ></button
                ><button type="button" class="ai-add-connection" @click="selectConnection('')">
                    ＋ {{ copy('添加连接', 'Add connection') }}
                </button>
            </div>
            <section class="ai-connection-editor">
                <button
                    type="button"
                    class="ai-connection-editor-toggle"
                    :aria-expanded="connectionFormOpen"
                    aria-controls="ai-connection-editor-form"
                    @click="connectionFormOpen = !connectionFormOpen"
                >
                    {{
                        form.id
                            ? copy('编辑连接与 Key', 'Edit connection and key')
                            : copy('新建连接', 'New connection')
                    }}
                    <span class="ai-connection-editor-chevron" aria-hidden="true">⌄</span>
                </button>
                <Transition name="ai-connection-form">
                    <div v-show="connectionFormOpen" class="ai-connection-form-clip">
                        <form
                            id="ai-connection-editor-form"
                            class="ai-provider-form"
                            @submit.prevent="saveConnection"
                        >
                            <label v-if="!form.id" class="ai-provider-field"
                                ><span>{{ copy('填写范本', 'Connection template') }}</span
                                ><select v-model="preset" class="ai-themed-select" @change="applyPreset">
                                    <option value="">
                                        {{ copy('自定义兼容地址', 'Custom compatible endpoint') }}
                                    </option>
                                    <option
                                        v-for="entry in aiProviderPresets"
                                        :key="entry.id"
                                        :value="entry.id"
                                    >
                                        {{ entry.name }} · {{ copy('未实测', 'not tested') }}
                                    </option>
                                </select></label
                            >
                            <p v-if="preset && !form.id" class="ai-provider-hint">
                                {{
                                    copy(
                                        '范本仅帮助填写地址，尚未完成供应商实测。请核对地域与业务空间，不代表所有模型可用。',
                                        'Templates help fill the endpoint and have not been tested against these providers. Verify the region and workspace. Model availability varies.'
                                    )
                                }}
                            </p>
                            <label class="ai-provider-field"
                                ><span>{{ copy('连接名称', 'Connection name') }}</span
                                ><input
                                    v-model="form.name"
                                    name="connection-name"
                                    maxlength="120"
                                    required
                                    :disabled="busy"
                            /></label>
                            <label class="ai-provider-field"
                                ><span>Base URL</span
                                ><input
                                    v-model="form.baseUrl"
                                    name="base-url"
                                    type="url"
                                    required
                                    placeholder="https://example.com/v1"
                                    :disabled="busy"
                                    @input="form.key = ''"
                            /></label>
                            <label class="ai-provider-field"
                                ><span>{{ copy('模型列表接口', 'Model catalog protocol') }}</span
                                ><select
                                    v-model="form.catalog"
                                    class="ai-themed-select"
                                    :aria-label="copy('模型列表接口', 'Model catalog protocol')"
                                    :disabled="busy"
                                    @change="form.key = ''"
                                >
                                    <option value="openai">Chat Completions · /models</option>
                                    <option value="bailian">
                                        {{
                                            copy(
                                                '百炼业务空间 · 分页目录',
                                                'Bailian workspace · paginated catalog'
                                            )
                                        }}
                                    </option>
                                </select></label
                            >
                            <p v-if="targetChanged" class="ai-provider-notice">
                                {{
                                    copy(
                                        '目标地址发生变化，将创建独立新连接；原连接保留。请为新目标输入 Key 并重新启用模型。',
                                        'The new target creates a separate connection. The original stays available. Enter a key and enable models for the new target.'
                                    )
                                }}
                            </p>
                            <div v-if="destinations" class="ai-provider-targets">
                                <span>{{ copy('查询模型', 'Model catalog') }}</span
                                ><code>{{ destinations.models }}</code
                                ><span>{{ copy('生成去向', 'Generation endpoint') }}</span
                                ><code>{{ destinations.chat }}</code
                                ><span v-if="destinations.local">{{
                                    copy(
                                        '本机 HTTP 连接；Key 不应被用于其他目标。',
                                        'Local HTTP connection. Use a key intended for this target.'
                                    )
                                }}</span>
                            </div>
                            <label class="ai-provider-field"
                                ><span>API Key</span
                                ><input
                                    v-model="form.key"
                                    name="api-key"
                                    type="password"
                                    autocomplete="off"
                                    spellcheck="false"
                                    :disabled="busy"
                                    :placeholder="
                                        selected?.hasKey && !targetChanged
                                            ? copy(
                                                  '留空保留当前 Key；输入新值可更换',
                                                  'Leave empty to keep the key; enter a new value to replace it'
                                              )
                                            : copy(
                                                  '输入此目标的 API Key',
                                                  'Enter the API key for this target'
                                              )
                                    "
                            /></label>
                            <label v-if="desktop" class="ai-provider-check"
                                ><input v-model="form.persist" type="checkbox" :disabled="busy" />{{
                                    copy(
                                        '在此设备安全保存 Key',
                                        'Save the key securely on this device'
                                    )
                                }}</label
                            >
                            <p v-if="selected" class="ai-provider-hint ai-credential-status">
                                {{ credentialMessage(selected) }}
                            </p>
                            <div class="ai-provider-actions">
                                <button
                                    class="ai-save-connection ai-provider-primary"
                                    type="submit"
                                    :disabled="busy || !form.name.trim() || !form.baseUrl.trim()"
                                >
                                    {{
                                        busy
                                            ? copy('正在保存与查询…', 'Saving and querying…')
                                            : copy('保存并获取模型', 'Save and fetch models')
                                    }}</button
                                ><button
                                    v-if="form.id"
                                    type="button"
                                    :disabled="busy"
                                    @click="selectConnection('')"
                                >
                                    {{ copy('添加连接', 'Add connection') }}</button
                                ><button
                                    v-if="form.id"
                                    type="button"
                                    :disabled="busy"
                                    @click="removePending = true"
                                >
                                    {{ copy('删除此连接', 'Remove connection') }}
                                </button>
                            </div>
                            <p class="ai-provider-hint">
                                {{
                                    copy(
                                        '保存会查询模型列表，不试生成、不读取房间材料。新增模型默认不启用。',
                                        'Saving queries the model catalog. It does not generate or read room materials. New models are disabled by default.'
                                    )
                                }}
                            </p>
                        </form>
                    </div>
                </Transition>
            </section>
            <div v-if="removePending && selected" class="ai-provider-notice" role="alert">
                <p>
                    {{
                        copy(
                            '删除连接及已保存的 Key？使用它的默认模型将不可用。',
                            'Remove the connection and its saved key? A default model using it will become unavailable.'
                        )
                    }}
                </p>
                <div class="ai-provider-actions">
                    <button type="button" @click="removeConnection">
                        {{ copy('确认删除', 'Remove connection') }}</button
                    ><button type="button" @click="removePending = false">
                        {{ copy('取消', 'Cancel') }}
                    </button>
                </div>
            </div>
            <section v-if="selected" class="ai-provider-models">
                <header class="ai-provider-header">
                    <h4>
                        {{ copy('当前可选模型', 'Available models') }} ·
                        {{ selectableModelCount }}
                    </h4>
                    <button
                        type="button"
                        class="ai-refresh-models"
                        :disabled="selected.refreshing || !selected.hasKey"
                        @click="refreshModels"
                    >
                        {{
                            selected.refreshing
                                ? copy('正在获取…', 'Fetching…')
                                : copy('刷新模型列表', 'Refresh models')
                        }}
                    </button>
                </header>
                <p class="ai-provider-hint ai-catalog-status" role="status">
                    {{ catalogMessage(selected) }}
                </p>
                <p v-if="selected.lastError" class="ai-provider-error">
                    {{ describe(selected.lastError) }}
                </p>
                <details class="ai-manual-model">
                    <summary>
                        {{ copy('＋ 手填模型 ID', '+ Add exact model ID') }}
                    </summary>
                    <form class="ai-provider-inline" @submit.prevent="addManual">
                        <input
                            v-model="manualId"
                            name="manual-model-id"
                            :aria-label="copy('手填模型 ID', 'Manual model ID')"
                            :placeholder="copy('手填准确模型 ID', 'Enter an exact model ID')"
                            maxlength="256"
                        /><button type="submit" :disabled="!manualId.trim()">
                            {{ copy('添加模型', 'Add model') }}
                        </button>
                    </form>
                </details>
                <div class="ai-model-toolbar">
                    <input
                        v-model="search"
                        name="model-search"
                        :aria-label="copy('搜索模型', 'Search models')"
                        :placeholder="copy('搜索名称或模型 ID', 'Search by name or model ID')"
                    /><label class="ai-provider-check"
                        ><input v-model="onlyEnabled" type="checkbox" />{{
                            copy('仅已启用', 'Enabled only')
                        }}</label
                    >
                </div>
                <div v-if="filteredModels.length" class="ai-model-bulk">
                    <span
                        >{{ filteredModels.length }}
                        {{ copy('个匹配模型', 'matching models') }}</span
                    ><button type="button" @click="enableFiltered(true)">
                        {{ copy('全部启用', 'Enable all') }}</button
                    ><button type="button" @click="enableFiltered(false)">
                        {{ copy('全部停用', 'Disable all') }}
                    </button>
                </div>
                <p v-if="!filteredModels.length && !archivedModels.length" class="ai-provider-hint">
                    {{
                        copy(
                            '没有匹配模型。列表不可用时可手填模型 ID。',
                            'No matching models. Add an exact ID if the catalog is unavailable.'
                        )
                    }}
                </p>
                <article
                    v-for="model in filteredModels"
                    :key="model.id"
                    class="ai-model-row"
                    :data-model-id="model.id"
                >
                    <div class="ai-model-main">
                        <label class="ai-provider-check ai-model-identity"
                            ><input
                                type="checkbox"
                                :checked="model.enabled"
                                :aria-label="copy('启用 ', 'Enable ') + model.id"
                                @change="
                                    run(() =>
                                        store!.setEnabled(selected!.id, model.id, checked($event))
                                    )
                                "
                            /><span
                                ><strong>{{ model.name }}</strong
                                ><code>{{ model.id }}</code></span
                            ></label
                        ><span
                            class="ai-model-availability"
                            :class="{ warning: !selected.hasKey || selected.catalogState === 'unauthorized' || model.available === 'unverified' }"
                            >{{ modelStatus(model) }}</span
                        ><button
                            type="button"
                            class="ai-default-model"
                            :disabled="!model.enabled"
                            :aria-label="copy('设为默认模型 ', 'Set default model ') + model.id"
                            :title="
                                store.defaultModelKey.value === aiModelKey(selected.id, model.id)
                                    ? copy('默认模型', 'Default model')
                                    : copy('设为默认', 'Set default')
                            "
                            :aria-pressed="
                                store.defaultModelKey.value === aiModelKey(selected.id, model.id)
                            "
                            @click="run(() => store!.setDefaultModel(selected!.id, model.id))"
                        >
                            <StarFilledIcon
                                v-if="
                                    store.defaultModelKey.value ===
                                    aiModelKey(selected.id, model.id)
                                "
                                aria-hidden="true"
                            />
                            <StarIcon v-else aria-hidden="true" />
                        </button>
                        <details class="ai-model-options" :open="openOptions === model.id">
                            <summary
                                :aria-label="copy('模型选项 ', 'Model options ') + model.id"
                                :aria-expanded="openOptions === model.id"
                                @click.prevent="
                                    openOptions = openOptions === model.id ? '' : model.id
                                "
                            >
                                ⋯
                            </summary>
                            <div class="ai-model-options-content">
                                <details open>
                                    <summary>
                                        {{ copy('用量与请求参数', 'Usage and request parameters') }}
                                    </summary>
                                    <div class="ai-model-parameters">
                                        <label class="ai-provider-field"
                                            ><span>{{
                                                copy(
                                                    '上下文上限（token）',
                                                    'Context limit (tokens)'
                                                )
                                            }}</span
                                            ><input
                                                type="number"
                                                min="1"
                                                max="100000000"
                                                :value="model.contextLimit ?? ''"
                                                :placeholder="
                                                    copy(
                                                        '模型上限未知，可选填',
                                                        'Unknown limit; optional'
                                                    )
                                                "
                                                @change="
                                                    updateParameter(model, 'contextLimit', $event)
                                                " /></label
                                        ><label class="ai-provider-field"
                                            ><span>{{
                                                copy('回复预留（token）', 'Output reserve (tokens)')
                                            }}</span
                                            ><input
                                                type="number"
                                                min="1"
                                                max="1000000"
                                                :value="model.maxOutputTokens"
                                                @change="
                                                    updateParameter(
                                                        model,
                                                        'maxOutputTokens',
                                                        $event
                                                    )
                                                " /></label
                                        ><label class="ai-provider-field"
                                            ><span>Temperature</span
                                            ><input
                                                type="number"
                                                min="0"
                                                max="2"
                                                step="0.1"
                                                :value="model.temperature"
                                                @change="
                                                    updateParameter(model, 'temperature', $event)
                                                "
                                        /></label>
                                        <label class="ai-provider-field ai-temperature-support">
                                            <span>{{ copy('发送 Temperature 参数', 'Send Temperature parameter') }}</span>
                                            <input
                                                type="checkbox"
                                                :checked="model.temperatureSupported"
                                                @change="updateTemperatureSupport(model, $event)"
                                            />
                                        </label>
                                        <fieldset class="ai-reasoning-capabilities">
                                            <legend>{{ copy('推理等级与 API 映射', 'Reasoning levels and API mappings') }}</legend>
                                            <p class="ai-provider-hint">
                                                {{ copy('可按模型文档修改各档对应的 API 值。若模型拒绝所选档位，会显示错误并保留当前选择。', 'Defaults map to low / medium / high / max. If this model API uses different values, update them from its documentation. Upstream rejection is shown without automatic downgrade or retry.') }}
                                            </p>
                                            <label v-for="level in reasoningLevels" :key="level" class="ai-provider-field">
                                                <span>{{ reasoningLabels[level] }}</span>
                                                <input
                                                    :value="model.reasoningEffortOptions?.[level] || ''"
                                                    :aria-label="copy('API 值：', 'API value: ') + reasoningLabels[level]"
                                                    :placeholder="defaultReasoningEffortOptions[level]"
                                                    maxlength="32"
                                                    @change="updateReasoningOption(model, level, $event)"
                                                />
                                            </label>
                                        </fieldset>
                                    </div>
                                    <p class="ai-provider-hint">
                                        {{ copy('输出约束', 'Output constraint') }}:
                                        {{ model.structuredOutput }} ·
                                        {{
                                            model.capabilityBasis === 'unknown'
                                                ? copy(
                                                      '未声明原生结构能力，使用提示词约束并校验回复',
                                                      'No native structure capability declared; use prompting and validate the response'
                                                  )
                                                : model.capabilityBasis
                                        }}.
                                        {{
                                            copy(
                                                '模型默认预留 4096 个回复 token。上游公布的更低上限优先，可在此调整。',
                                                'Models reserve 4096 output tokens by default. A lower provider limit takes precedence. Adjust the limit here.'
                                            )
                                        }}
                                        {{
                                            copy(
                                                '文字测试不验证图片能力或上下文上限。',
                                                'Text tests do not verify image input or context limits.'
                                            )
                                        }}
                                    </p>
                                </details>
                                <div class="ai-provider-actions">
                                    <button
                                        type="button"
                                        class="ai-test-model"
                                        :disabled="
                                            !selected.hasKey ||
                                            selected.catalogState === 'unauthorized' ||
                                            testing
                                        "
                                        @click="prepareTest(model)"
                                    >
                                        {{ copy('测试文字生成', 'Test text generation') }}</button
                                    ><span v-if="model.test" role="status">{{
                                        testMessage(model.test)
                                    }}</span>
                                </div>
                            </div>
                        </details>
                    </div>
                    <p
                        v-if="model.test"
                        class="ai-provider-hint ai-model-test-result"
                        role="status"
                    >
                        {{ testMessage(model.test) }}
                    </p>
                </article>
                <details v-if="archivedModels.length" class="ai-removed-models">
                    <summary>
                        {{
                            copy(
                                `目录中已移除 · ${archivedModels.length}`,
                                `Removed from catalog · ${archivedModels.length}`
                            )
                        }}
                    </summary>
                    <p class="ai-provider-hint">
                        {{
                            copy(
                                '这些 ID 不在最近一次完整目录中。需要继续使用时，可按准确 ID 手动重新加入。',
                                'These IDs are absent from the latest complete catalog. Re-add an exact ID manually if you still need it.'
                            )
                        }}
                    </p>
                    <div
                        v-for="model in archivedModels"
                        :key="model.id"
                        class="ai-removed-model"
                        :data-model-id="model.id"
                    >
                        <span
                            ><strong>{{ model.name }}</strong
                            ><code>{{ model.id }}</code></span
                        >
                        <button
                            type="button"
                            @click="run(() => store!.addManualModel(selected!.id, model.id))"
                        >
                            {{ copy('按此 ID 手动重新加入', 'Re-add this exact ID manually') }}
                        </button>
                    </div>
                </details>
            </section>
            <section
                v-if="pendingTest"
                class="ai-provider-test-confirm"
                role="region"
                :aria-label="copy('确认模型测试', 'Confirm model test')"
            >
                <h4>{{ copy('核对这一次测试', 'Review this test') }}</h4>
                <p>
                    {{
                        copy(
                            '可能产生费用。仅发送下方固定合成测试，不读取房间内容。确认后发送一次，失败或停止不会自动重试。',
                            'This may incur charges. Only the fixed synthetic input below is sent; no room content is read. Confirmation sends once. Failure or stopping does not retry.'
                        )
                    }}
                </p>
                <code>{{ pendingTest.request.target.url }}</code>
                <p>
                    {{ pendingTest.request.target.name }} / {{ pendingTest.request.target.model }} ·
                    {{ pendingTest.request.byteLength }} bytes
                </p>
                <details>
                    <summary>
                        {{ copy('查看完整测试消息', 'View complete test messages') }}
                    </summary>
                    <div v-for="message in pendingTest.request.messages" :key="message.role">
                        <strong>{{ message.role }}</strong>
                        <pre>{{ message.content }}</pre>
                    </div>
                    <pre>{{ pendingTest.request.body }}</pre>
                </details>
                <div class="ai-provider-actions">
                    <button
                        v-if="!testing"
                        type="button"
                        class="ai-confirm-test ai-provider-primary"
                        @click="confirmTest"
                    >
                        {{ copy('确认发送测试', 'Confirm and send test') }}</button
                    ><button type="button" class="ai-cancel-test" @click="cancelTest">
                        {{ testing ? copy('停止测试', 'Stop test') : copy('取消', 'Cancel') }}
                    </button>
                </div>
                <p v-if="testResult" role="status">{{ testMessage(testResult) }}</p>
            </section>
        </template>
    </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { StarIcon, StarFilledIcon } from '@/components/icons'
import { useToast } from '@/utils/useToast'
import { assistantEnabled, setAssistantEnabled } from './preferences'
import { aiIdentityStatus, ensureAiIdentity } from './identity'
import {
    aiProvidersReady,
    aiRuntimeError,
    currentAiProviders,
    ensureAiRuntime,
    getAiProviderStore
} from './runtime'
import {
    aiModelKey,
    aiProviderPresets,
    type AiProviderConnection,
    type AiProviderModel,
    type AiModelTestResult
} from './providers'
import { aiModelsUrl, normalizeAiTarget } from './providerNetwork'
import { reasoningLabelsFor } from './uiText'
import { defaultReasoningEffortOptions, reasoningLevels, type PreparedGeneration, type ReasoningLevel } from './request'
import './AiSelect.css'
import './AiProviderSettings.css'

const { locale } = useI18n()
const toast = useToast()
const providerPanel = ref<HTMLElement | null>(null)
const openOptions = ref('')
function dismissOptions(event: PointerEvent): void {
    if (!(event.target instanceof Element) || !event.target.closest('.ai-model-options'))
        openOptions.value = ''
}
function optionsKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !openOptions.value) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const trigger = providerPanel.value
        ?.querySelector<HTMLDetailsElement>('.ai-model-options[open]')
        ?.querySelector('summary')
    openOptions.value = ''
    trigger?.focus()
}
const copy = (zh: string, en: string) => (locale.value === 'zh-CN' ? zh : en)
const reasoningLabels = computed(() => reasoningLabelsFor(locale.value === 'zh-CN'))
const desktop = Boolean(window.electron?.aiClient)
const store = computed(() => {
    currentAiProviders.value
    aiProvidersReady.value
    return getAiProviderStore()
})
const connections = computed(() => store.value?.connections.value || [])
const form = reactive({
    id: '',
    name: '',
    baseUrl: '',
    catalog: 'openai' as 'openai' | 'bailian',
    key: '',
    persist: true
})
const selected = computed(() => connections.value.find((connection) => connection.id === form.id))
const loading = ref(false),
    busy = ref(false),
    error = ref(''),
    search = ref(''),
    manualId = ref(''),
    preset = ref(''),
    removePending = ref(false)
const pendingTest = shallowRef<{
    id: string
    request: PreparedGeneration
} | null>(null)
const testing = ref(false),
    testResult = shallowRef<AiModelTestResult | null>(null)
const connectionFormOpen = ref(true),
    onlyEnabled = ref(false)
let testStore: ReturnType<typeof getAiProviderStore> = null
let operation = 0
let uiEpoch = 0
const value = (event: Event) => (event.target as HTMLInputElement).value
const checked = (event: Event) => (event.target as HTMLInputElement).checked
const targetChanged = computed(() =>
    Boolean(
        selected.value &&
            (selected.value.baseUrl !== form.baseUrl.trim().replace(/[/]+$/, '') ||
                selected.value.catalog !== form.catalog)
    )
)
const destinations = computed(() => {
    try {
        const target = normalizeAiTarget(form.baseUrl, form.catalog)
        return {
            models: aiModelsUrl(target),
            chat: target.baseUrl + '/chat/completions',
            local: target.baseUrl.startsWith('http:')
        }
    } catch {
        return null
    }
})
function selectableModels(connection: AiProviderConnection | undefined) {
    return (connection?.models || []).filter((model) => model.available !== 'missing')
}
const selectedModels = computed(() => selectableModels(selected.value))
const filteredModels = computed(() =>
    selectedModels.value.filter(
        (model) =>
            (!onlyEnabled.value || model.enabled) &&
            (model.id + ' ' + model.name).toLowerCase().includes(search.value.trim().toLowerCase())
    )
)
const archivedModels = computed(() =>
    (selected.value?.models || []).filter(
        (model) =>
            model.available === 'missing' &&
            (model.id + ' ' + model.name).toLowerCase().includes(search.value.trim().toLowerCase())
    )
)
const selectableModelCount = computed(() => selectedModels.value.length)
function enableFiltered(enabled: boolean): void {
    if (!selected.value) return
    void run(() =>
        store.value!.setModelsEnabled(
            selected.value!.id,
            filteredModels.value.map((model) => model.id),
            enabled
        )
    )
}
function modelStatus(model: AiProviderModel): string {
    if (!selected.value?.hasKey) return copy('需要 Key', 'Key required')
    if (selected.value.catalogState === 'unauthorized')
        return copy('鉴权失败', 'Authentication failed')
    if (model.manual) return copy('手填 · 可选择', 'Manual · selectable')
    if (model.available === 'unverified')
        return copy('目录待核实 · 可选择', 'Catalog unverified · selectable')
    return copy('目录已列出', 'Listed in catalog')
}
const identityMessage = computed(() =>
    aiIdentityStatus.value === 'unsupported'
        ? copy(
              '当前服务未提供可靠身份，暂不能使用个人 AI 配置。请更新 Constella 服务后重新核实身份。',
              'This service does not provide a verified identity. Update the Constella service and verify again before using personal AI settings.'
          )
        : aiIdentityStatus.value === 'expired'
          ? copy(
                '登录已过期，请重新登录后使用个人配置。',
                'Your session expired. Sign in again to use personal settings.'
            )
          : aiIdentityStatus.value === 'checking' || loading.value
            ? copy('正在核实服务与账号…', 'Verifying the service and account…')
            : copy(
                  '请先登录 Constella 服务；身份未确认时不会读取个人配置。',
                  'Sign in to a Constella service. Personal settings remain hidden until identity is verified.'
              )
)

function describe(code: string): string {
    const labels: Record<string, [string, string]> = {
        'invalid-request': [
            '地址或参数无效。请使用 HTTPS Base URL（本机服务可使用 HTTP），不含 Key、查询参数或片段。',
            'Invalid address or parameters. Use an HTTPS Base URL (HTTP is allowed for localhost), without embedded credentials, query or fragment.'
        ],
        unauthorized: [
            '上游拒绝了当前凭据，发送已禁用。请核对 Key、权限及目标地址。',
            'The provider rejected the credentials. Sending is disabled. Check the key, permissions and endpoint.'
        ],
        'credentials-unavailable': [
            '尚无可用 Key，请补填后重新获取模型。',
            'No usable key. Enter one and fetch models again.'
        ],
        'storage-unavailable': [
            '系统安全存储暂不可用，已保存的凭据不会被覆盖。可输入 Key 仅在本次会话使用。',
            'System secure storage is unavailable. Existing saved credentials are preserved. Enter a key for this session.'
        ],
        'preferences-unavailable': [
            '本机配置存储不可用，设置仅在当前会话使用，重开后需重新配置。',
            'Local preferences storage is unavailable. Settings last only for this session and must be configured again after reopening.'
        ],
        'network-error': [
            '无法连接上游；Web 还可能受跨域限制。请核对地址与网络后主动重试。',
            'Cannot reach the provider. Web may also be limited by CORS. Check the endpoint and network before retrying.'
        ],
        timeout: ['请求超时，未自动重试。', 'The request timed out and was not retried.'],
        'upstream-error': [
            '上游请求失败或列表不完整，旧选择已保留。',
            'The provider request failed or the catalog was incomplete. Existing choices are preserved.'
        ],
        'redirect-refused': [
            '目标要求重定向，已停止请求。请核对后使用实际地址建立连接。',
            'The target redirected the request, which was stopped. Verify and configure the actual endpoint.'
        ],
        'stream-required': [
            '未收到预期流式响应，未自动更改参数或重试。',
            'Expected a streaming response. Parameters were not changed and the request was not retried.'
        ],
        'connection-changed': [
            '连接、模型或 Key 已变化，请重新核对。',
            'The connection, model or key changed. Review it again.'
        ],
        'session-ended': [
            '登录身份已变化，本次操作失效。',
            'The login identity changed. This operation is no longer valid.'
        ],
        'request-consumed': [
            '这一次确认已经使用，请重新准备测试。',
            'This confirmation was already used. Prepare a new test.'
        ],
        'test-running': [
            '另一个模型测试正在进行。请先停止或等待结束。',
            'Another model test is running. Stop it or wait for completion.'
        ]
    }
    const message = labels[code]
    return message
        ? copy(...message)
        : copy(
              '操作未完成，请核对设置后重试。',
              'The operation did not finish. Review the settings and try again.'
          )
}
async function run(action: () => unknown): Promise<void> {
    const epoch = uiEpoch,
        activeStore = store.value
    error.value = ''
    try {
        await action()
    } catch (reason) {
        if (uiEpoch === epoch && store.value === activeStore)
            error.value = reason instanceof Error ? reason.message : 'invalid-request'
    }
}
function cancelTest(): void {
    operation++
    if (pendingTest.value) testStore?.stopTest(pendingTest.value.id)
    pendingTest.value = null
    testing.value = false
    testStore = null
    testResult.value = null
}
function selectConnection(id: string): void {
    openOptions.value = ''
    store.value?.selectConnection(id)
    uiEpoch++
    cancelTest()
    removePending.value = false
    error.value = ''
    search.value = ''
    manualId.value = ''
    const connection = connections.value.find((item) => item.id === id)
    connectionFormOpen.value = !connection || !connection.hasKey
    onlyEnabled.value = false
    Object.assign(form, {
        id: connection?.id || '',
        name: connection?.name || '',
        baseUrl: connection?.baseUrl || '',
        catalog: connection?.catalog || 'openai',
        key: '',
        persist: connection ? connection.persistence === 'secure' : true
    })
    preset.value = ''
}
function applyPreset(): void {
    const entry = aiProviderPresets.find((item) => item.id === preset.value)
    Object.assign(form, {
        name: entry?.name || '',
        baseUrl: entry?.baseUrl || '',
        catalog: entry?.catalog || 'openai',
        key: ''
    })
}
async function saveConnection(): Promise<void> {
    const activeStore = store.value
    if (!activeStore || busy.value) return
    cancelTest()
    busy.value = true
    const input = {
        ...(form.id ? { id: form.id } : {}),
        name: form.name,
        baseUrl: form.baseUrl,
        catalog: form.catalog,
        ...(form.key ? { apiKey: form.key } : {}),
        persist: desktop && form.persist
    }
    await run(async () => {
        const id = await activeStore.saveConnection(input)
        if (store.value === activeStore) selectConnection(id)
    })
    busy.value = false
}
async function removeConnection(): Promise<void> {
    const activeStore = store.value,
        id = form.id
    if (!activeStore || !id) return
    await run(async () => {
        await activeStore.removeConnection(id)
        if (store.value === activeStore) selectConnection('')
    })
}
async function addManual(): Promise<void> {
    if (!store.value || !selected.value) return
    await run(() => {
        store.value!.addManualModel(selected.value!.id, manualId.value)
        manualId.value = ''
    })
}
function updateParameter(
    model: AiProviderModel,
    key: 'contextLimit' | 'maxOutputTokens' | 'temperature',
    event: Event
): void {
    const input = value(event)
    void run(() =>
        store.value!.updateModel(selected.value!.id, model.id, {
            [key]: key === 'contextLimit' && !input ? undefined : Number(input)
        })
    )
}
function updateReasoningOption(
    model: AiProviderModel,
    level: ReasoningLevel,
    event: Event
): void {
    const mapped = value(event).trim()
    const options = { ...(model.reasoningEffortOptions || defaultReasoningEffortOptions) }
    options[level] = mapped || defaultReasoningEffortOptions[level]
    void run(() =>
        store.value!.updateModel(selected.value!.id, model.id, {
            reasoningEffortOptions: options
        })
    )
}
function updateTemperatureSupport(model: AiProviderModel, event: Event): void {
    void run(() =>
        store.value!.updateModel(selected.value!.id, model.id, {
            temperatureSupported: checked(event)
        })
    )
}
function prepareTest(model: AiProviderModel): void {
    cancelTest()
    void run(() => {
        testStore = store.value
        pendingTest.value = testStore!.prepareTest(selected.value!.id, model.id)
    })
}
async function confirmTest(): Promise<void> {
    if (!pendingTest.value || !testStore || testing.value) return
    testing.value = true
    const version = ++operation,
        id = pendingTest.value.id,
        activeStore = testStore
    await run(async () => {
        const result = await activeStore.confirmTest(id)
        if (version === operation && store.value === activeStore) testResult.value = result
    })
    if (version === operation) {
        testing.value = false
        pendingTest.value = null
        testStore = null
    }
}
function testMessage(result: AiModelTestResult): string {
    const status =
        result.state === 'passed'
            ? copy('文字测试通过', 'Text test passed')
            : result.state === 'running'
              ? copy('正在测试…', 'Testing…')
              : result.state === 'stopped'
                ? copy('已停止，可能已计费', 'Stopped; charges may apply')
                : result.reason === 'unexpected-body'
                  ? copy('结构正确，但测试正文不是 OK', 'Valid structure, but test body was not OK')
                  : result.reason === 'format-error'
                    ? copy('已收到回复，但格式不符', 'Received a reply in the wrong format')
                    : describe(result.reason)
    return status + (result.state !== 'running' ? ' · ' + result.elapsedMs + ' ms' : '')
}
function credentialMessage(connection: AiProviderConnection): string {
    return connection.persistence === 'secure'
        ? copy('Key 已安全保存。', 'Key saved securely.')
        : connection.persistence === 'locked'
          ? copy(
                '已保存的 Key 暂无法解锁；可补填本次会话 Key。',
                'Saved key cannot be unlocked. Enter a session key.'
            )
          : connection.hasKey
            ? copy('Key 仅在当前会话使用。', 'Key is available for this session only.')
            : copy('尚未提供可用 Key。', 'No usable key supplied.')
}
function catalogMessage(connection: AiProviderConnection): string {
    if (connection.catalogState === 'unauthorized')
        return copy(
            '上游拒绝了当前 Key；请更新 Key 并重新验证后使用。',
            'The provider rejected this key. Update the key and verify it before sending.'
        )
    return connection.catalogState === 'complete'
        ? copy(
              '已取得完整列表；目录外的旧 ID 已收起，原有勾选和手填记录仍保留。',
              'Complete catalog received. Old IDs absent from it are collapsed; enabled choices and manual entries are preserved.'
          )
        : connection.catalogState === 'unrefreshed'
          ? copy(
                '本轮未刷新完整，沿用当前 Key 已核实的目录。',
                'This refresh was incomplete. Previously verified results for the current key remain available.'
            )
          : connection.catalogState === 'pending'
            ? copy('正在为当前 Key 核实列表。', 'Verifying the catalog for the current key.')
            : copy(
                  '目录尚未核实或获取失败；有可用 Key 时仍可选择已保存或准确手填的模型。发送前请核对模型 ID。',
                  'The catalog is unverified or unavailable. With a usable key, saved or manually entered models remain selectable. Check the exact model ID before sending.'
              )
}
async function verifyIdentity(): Promise<void> {
    loading.value = true
    cancelTest()
    form.key = ''
    await ensureAiIdentity({ force: true })
    await ensureAiRuntime()
    loading.value = false
}
async function refreshModels(): Promise<void> {
    const activeStore = store.value,
        connection = selected.value,
        epoch = uiEpoch
    if (!activeStore || !connection || connection.refreshing || !connection.hasKey) return
    try {
        await activeStore.refreshModels(connection.id)
        if (uiEpoch !== epoch || store.value !== activeStore) return
        const current = connections.value.find((item) => item.id === connection.id)
        if (!current) return
        if (current.catalogState === 'complete')
            toast.success(copy('模型列表已刷新', 'Model list refreshed'))
        else if (current.catalogState === 'unauthorized') toast.error(describe('unauthorized'))
        else
            toast.warning(
                copy(
                    '模型列表未完整刷新，已保留现有模型。',
                    'The catalog could not be fully refreshed. Existing models were kept.'
                )
            )
    } catch (reason) {
        if (uiEpoch !== epoch || store.value !== activeStore) return
        error.value = reason instanceof Error ? reason.message : 'network-error'
        toast.error(describe(error.value))
    }
}
watch(
    store,
    (next, previous) => {
        if (next !== previous) selectConnection(next?.selectedConnectionId.value || '')
    },
    { immediate: true, flush: 'sync' }
)
onMounted(async () => {
    document.addEventListener('pointerdown', dismissOptions, true)
    window.addEventListener('keydown', optionsKeydown, true)
    loading.value = true
    await ensureAiRuntime()
    loading.value = false
})
onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', dismissOptions, true)
    window.removeEventListener('keydown', optionsKeydown, true)
    uiEpoch++
    form.key = ''
    cancelTest()
})
</script>
