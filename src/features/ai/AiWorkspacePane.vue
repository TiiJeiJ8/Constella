<template>
    <section
        class="ai-workspace-pane"
        :class="{ 'is-compact': compact, 'is-expanded': expanded }"
        :aria-label="copy('AI 工作区', 'AI workspace')"
    >
        <header class="ai-workspace-heading">
            <div>
                <h2>{{ copy('AI 工作区', 'AI workspace') }}</h2>
                <span class="ai-demo-badge">{{
                    workspace.simulation ? copy('本地演示 · 模拟结果', 'Local demo · simulated output') : copy('客户端直连', 'Direct client connection')
                }}</span>
            </div>
            <div class="ai-heading-actions">
                <button v-if="canReturnToEditor" type="button" @click="emit('return-to-editor')">
                    {{ copy('返回编辑', 'Back to editor') }}
                </button>
                <button v-if="expanded" type="button" @click="emit('collapse')">
                    {{ copy('收起', 'Collapse') }}
                </button>
                <button v-else type="button" @click="emit('expand')">
                    {{ copy('展开', 'Expand') }}
                </button>
                <button
                    type="button"
                    :aria-label="
                        copy('关闭 AI 工作区，保留任务', 'Close AI workspace and keep tasks')
                    "
                    @click="emit('close')"
                >
                    ×
                </button>
            </div>
        </header>
        <div class="ai-task-bar">
            <label class="ai-task-picker"
                ><span class="ai-field-label">{{ copy('当前任务', 'Current task') }}</span>
                <select :value="active?.id || ''" :disabled="!tasks.length" @change="selectTask">
                    <option v-if="!tasks.length" value="">
                        {{ copy('尚无任务', 'No tasks yet') }}
                    </option>
                    <option v-for="(task, index) in tasks" :key="task.id" :value="task.id">
                        {{ taskLabel(task, index) }}
                    </option>
                </select>
            </label>
            <button type="button" :disabled="!canGenerate || creating" @click="newTask">
                {{ creating ? copy('创建中…', 'Creating…') : copy('新建任务', 'New task') }}
            </button>
            <button
                v-if="
                    active &&
                    !contentLocked &&
                    (active.phase === 'preparing' ||
                        active.phase === 'running' ||
                        active.confirmationPending)
                "
                type="button"
                @click="workspace.stop(active.id)"
            >
                {{ copy('停止', 'Stop') }}
            </button>
            <button
                v-if="active"
                type="button"
                class="ai-subtle-button"
                @click="discardPending = true"
            >
                {{ copy('放弃', 'Discard') }}
            </button>
        </div>
        <div v-if="discardPending && active" class="ai-inline-confirm" role="alert">
            <p>
                {{
                    copy(
                        '放弃此任务及其生成结果？正在进行的生成会停止。',
                        'Discard this task and its result? Any running generation will stop.'
                    )
                }}
            </p>
            <div class="ai-button-row">
                <button type="button" class="ai-danger-button" @click="discardTask">
                    {{ copy('确认放弃', 'Discard task') }}</button
                ><button type="button" @click="discardPending = false">
                    {{ copy('取消', 'Cancel') }}
                </button>
            </div>
        </div>
        <div ref="scrollElement" class="ai-workspace-scroll" @scroll="rememberScroll">
            <p v-if="workspace.simulation" class="ai-demo-note">
                {{
                    copy(
                        '此演示在本机模拟生成，不连接模型服务，也不产生费用。结果暂保留在任务中。',
                        'This demo simulates generation locally, without contacting a model service or incurring charges. Results stay in the task.'
                    )
                }}
            </p>
            <p v-else class="ai-demo-note">
                {{ copy('确认后将材料直接发送至所选供应商，可能产生费用。生成结果暂留在当前任务中。', 'Confirmation sends the reviewed materials directly to the selected provider and may incur charges. Results stay in the current task.') }}
                <button type="button" @click="emit('open-settings')">{{ copy('配置 AI 供应商', 'Configure AI providers') }}</button>
            </p>
            <p v-if="!canGenerate && !active" class="ai-warning" role="status">
                {{
                    copy(
                        '当前无法编辑此房间，生成已禁用。',
                        'Generation is disabled while this room is not editable.'
                    )
                }}
            </p>
            <div v-if="!active" class="ai-empty-state">
                <strong>{{ copy('从画布材料开始', 'Start with canvas materials') }}</strong>
                <p>
                    {{
                        copy(
                            '选中 Text 或 Markdown 节点后新建任务，也可以先建任务再加入材料。',
                            'Select Text or Markdown nodes and create a task, or add materials after creating one.'
                        )
                    }}
                </p>
            </div>
            <div v-else-if="contentLocked" class="ai-empty-state" role="status">
                <strong>{{ copy('任务已锁定', 'Task locked') }}</strong>
                <p>{{ friendlyError('permission-unavailable') }}</p>
            </div>
            <template v-else>
                <section class="ai-section" :aria-label="copy('任务与格式', 'Task and format')">
                    <div class="ai-section-heading">
                        <h3>{{ copy('1. 任务', '1. Task') }}</h3>
                        <button
                            type="button"
                            :disabled="
                                locked ||
                                !workspace.canSavePersonalTemplates ||
                                !active.taskText.trim()
                            "
                            @click="beginSaveTemplate"
                        >
                            {{ copy('另存模板', 'Save template') }}
                        </button>
                    </div>
                    <div class="ai-template-options">
                        <button
                            v-for="template in workspace.builtinTemplates"
                            :key="template.name"
                            type="button"
                            :disabled="locked"
                            @click="
                                workspace.applyTemplate(
                                    active.id,
                                    isChinese ? template.task : template.taskEn
                                )
                            "
                        >
                            {{ isChinese ? template.name : template.en }}
                        </button>
                    </div>
                    <label class="ai-field"
                        ><span class="ai-field-label">{{
                            copy('指令（可自行改写）', 'Instruction (editable)')
                        }}</span
                        ><textarea
                            class="ai-instruction"
                            :value="active.taskText"
                            :disabled="locked"
                            :placeholder="
                                copy(
                                    '描述希望如何处理这些材料…',
                                    'Describe how to work with these materials…'
                                )
                            "
                            @input="updateInstruction"
                        ></textarea>
                    </label>
                    <p v-if="!workspace.canSavePersonalTemplates" class="ai-hint">
                        {{ copy('登录后可保存个人模板。', 'Sign in to save personal templates.') }}
                    </p>
                    <details
                        v-if="personalTemplates.length"
                        class="ai-details"
                        :open="paneUi.details['personal-templates'] || false"
                        @toggle="rememberDetails('personal-templates', $event)"
                    >
                        <summary>
                            {{ copy('个人模板', 'Personal templates') }} ·
                            {{ personalTemplates.length }}
                        </summary>
                        <div
                            v-for="(template, index) in personalTemplates"
                            :key="index"
                            class="ai-personal-template"
                        >
                            <div>
                                <strong>{{ template.name }}</strong>
                                <p>{{ template.task }}</p>
                            </div>
                            <div class="ai-button-row">
                                <button
                                    type="button"
                                    :disabled="locked"
                                    @click="workspace.applyTemplate(active.id, template.task)"
                                >
                                    {{ copy('套用', 'Apply') }}</button
                                ><button
                                    type="button"
                                    @click="workspace.deletePersonalTemplate(index)"
                                >
                                    {{ copy('删除', 'Delete') }}
                                </button>
                            </div>
                        </div>
                        <p class="ai-hint">
                            {{
                                copy(
                                    workspace.simulation ? '当前登录会话内可用；套用只替换指令。' : '保存在本机，按服务与账号分别管理；套用只替换指令。',
                                    workspace.simulation ? 'Available for this signed-in session. Applying a template only replaces the instruction.' : 'Saved on this device for this service and account. Applying only replaces the instruction.'
                                )
                            }}
                        </p>
                    </details>
                    <div v-if="paneUi.savingTemplate" class="ai-template-review">
                        <h4>
                            {{ copy('核对后保存个人模板', 'Review and save personal template') }}
                        </h4>
                        <label class="ai-field"
                            ><span class="ai-field-label">{{ copy('名称', 'Name') }}</span
                            ><input
                                v-model="paneUi.templateName"
                                type="text"
                                maxlength="120"
                                :disabled="locked"
                        /></label>
                        <label class="ai-field"
                            ><span class="ai-field-label">{{ copy('指令', 'Instruction') }}</span
                            ><textarea
                                v-model="paneUi.templateInstruction"
                                :disabled="locked"
                            ></textarea>
                        </label>
                        <p v-if="paneUi.templateError" class="ai-warning" role="status">
                            {{ paneUi.templateError }}
                        </p>
                        <div class="ai-button-row">
                            <button
                                type="button"
                                :disabled="
                                    locked ||
                                    !paneUi.templateName.trim() ||
                                    !paneUi.templateInstruction.trim()
                                "
                                @click="saveTemplate"
                            >
                                {{ copy('确认保存', 'Save template') }}</button
                            ><button type="button" @click="paneUi.savingTemplate = false">
                                {{ copy('取消', 'Cancel') }}
                            </button>
                        </div>
                    </div>
                    <div class="ai-field-grid">
                        <label class="ai-field"
                            ><span class="ai-field-label">{{
                                copy('输出格式', 'Output format')
                            }}</span
                            ><select
                                :value="active.format"
                                :disabled="locked"
                                @change="updateFormat"
                            >
                                <option value="markdown">Markdown</option>
                                <option value="text">Text</option>
                            </select></label
                        >
                        <label class="ai-field"
                            ><span class="ai-field-label">{{ copy('模型', 'Model') }}</span
                            ><select
                                :value="active.modelId"
                                :disabled="locked"
                                @change="updateModel"
                            >
                                <option v-if="!active.modelId || !workspace.models.some(model => model.key === active?.modelId)" :value="active.modelId">
                                    {{ active.modelId ? copy('所选模型已不可用，请重新选择', 'Selected model is unavailable; choose again') : copy('请选择已启用的模型', 'Choose an enabled model') }}
                                </option>
                                <option
                                    v-for="model in workspace.models"
                                    :key="model.key"
                                    :value="model.key"
                                >
                                    {{ model.label }}{{ model.reason ? copy(' · 暂不可用', ' · unavailable') : '' }}
                                </option>
                            </select></label
                        >
                    </div>
                </section>
                <section class="ai-section" :aria-label="copy('材料', 'Materials')">
                    <div class="ai-section-heading">
                        <h3>
                            {{ copy('2. 材料', '2. Materials') }} · {{ active.selections.length }}
                        </h3>
                        <span class="ai-hint"
                            >{{ copy('画布选中', 'Canvas selection') }}
                            {{ selectedNodeIds.length }}</span
                        >
                    </div>
                    <div class="ai-button-row">
                        <button
                            type="button"
                            :disabled="locked || !selectedNodeIds.length"
                            @click="addSelected(false)"
                        >
                            {{ copy('加入选中', 'Add selected') }}</button
                        ><button
                            type="button"
                            :disabled="locked || !selectedNodeIds.length"
                            @click="addSelected(true)"
                        >
                            {{ copy('用选中替换', 'Replace with selected') }}
                        </button>
                    </div>
                    <p v-if="!active.selections.length" class="ai-hint">
                        {{
                            copy(
                                '请加入至少一个有文字内容的 Text 或 Markdown 节点。',
                                'Add at least one Text or Markdown node containing visible text.'
                            )
                        }}
                    </p>
                    <ol v-else class="ai-material-list">
                        <li
                            v-for="(selection, index) in active.selections"
                            :key="selection.nodeId"
                            class="ai-material-card"
                            :class="{ 'is-focus': active.focusNodeId === selection.nodeId }"
                        >
                            <div class="ai-material-title">
                                <strong>{{ materialTitle(selection.nodeId, index) }}</strong
                                ><span class="ai-scope-badge">{{
                                    selection.range
                                        ? copy('选段', 'Selection')
                                        : copy('整篇', 'Whole source')
                                }}</span>
                            </div>
                            <p v-if="materialExcerpt(selection.nodeId)" class="ai-material-excerpt">
                                {{ materialExcerpt(selection.nodeId) }}
                            </p>
                            <div class="ai-material-actions">
                                <button
                                    type="button"
                                    :disabled="locked"
                                    :aria-pressed="active.focusNodeId === selection.nodeId"
                                    @click="
                                        workspace.setFocus(
                                            active.id,
                                            active.focusNodeId === selection.nodeId
                                                ? undefined
                                                : selection.nodeId
                                        )
                                    "
                                >
                                    {{
                                        active.focusNodeId === selection.nodeId
                                            ? copy('取消重点', 'Clear focus')
                                            : copy('设为重点', 'Focus')
                                    }}
                                </button>
                                <button
                                    v-if="selection.range"
                                    type="button"
                                    :disabled="locked"
                                    @click="workspace.useWholeSource(active.id, selection.nodeId)"
                                >
                                    {{ copy('改用整篇', 'Use whole source') }}
                                </button>
                                <button
                                    type="button"
                                    :disabled="locked"
                                    @click="emit('edit-source', selection.nodeId)"
                                >
                                    {{ copy('定位 / 选段', 'Locate / select range') }}
                                </button>
                                <button
                                    type="button"
                                    :disabled="locked"
                                    @click="workspace.removeSelection(active.id, selection.nodeId)"
                                >
                                    {{ copy('移除', 'Remove') }}
                                </button>
                            </div>
                        </li>
                    </ol>
                    <p class="ai-hint">
                        {{
                            copy(
                                '在来源编辑器中选择文字可改用选段；重点标记希望着重处理的材料。',
                                'Select text in the source editor to use a range. Focus marks the material to emphasize.'
                            )
                        }}
                    </p>
                    <ul v-if="preview?.collection.excluded.length" class="ai-excluded-materials">
                        <li v-for="item in preview.collection.excluded" :key="item.nodeId">
                            {{ copy('未加入', 'Excluded') }} · {{ item.nodeId }} —
                            {{ friendlyError(item.reason) }}
                        </li>
                    </ul>
                </section>
                <section class="ai-section" :aria-label="copy('发送预览', 'Request preview')">
                    <div class="ai-section-heading">
                        <h3>{{ copy('3. 发送预览', '3. Request preview') }}</h3>
                        <button
                            type="button"
                            :disabled="
                                locked ||
                                !canGenerate ||
                                !active.selections.length ||
                                !active.taskText.trim()
                            "
                            @click="workspace.refresh(active.id)"
                        >
                            {{ copy('更新预览', 'Refresh preview') }}
                        </button>
                    </div>
                    <p v-if="active.error" class="ai-warning" role="alert">
                        {{ friendlyError(active.error) }}
                    </p>
                    <p
                        v-if="active.phase === 'stopped' && !active.draft"
                        class="ai-hint"
                        role="status"
                    >
                        {{
                            copy(
                                '准备已停止。可更新预览后重新确认。',
                                'Preparation stopped. Refresh the preview to confirm a new request.'
                            )
                        }}
                    </p>
                    <p v-if="!preview" class="ai-hint">
                        {{
                            active.phase === 'preparing'
                                ? copy('正在准备并核对材料…', 'Preparing and checking materials…')
                                : copy(
                                      '核对指令和材料后更新预览，再确认生成。',
                                      'Refresh the preview after reviewing the instruction and materials, then confirm generation.'
                                  )
                        }}
                    </p>
                    <template v-else>
                        <dl class="ai-preview-summary">
                            <dt>{{ copy('目标 URL', 'Target URL') }}</dt>
                            <dd>{{ preview.request.target.url }}</dd>
                            <dt>{{ copy('模型', 'Model') }}</dt>
                            <dd>{{ preview.request.target.model }}</dd>
                            <dt>{{ copy('格式', 'Format') }}</dt>
                            <dd>{{ sentInput?.format === 'text' ? 'Text' : 'Markdown' }}</dd>
                            <dt>{{ copy('重点', 'Focus') }}</dt>
                            <dd>
                                {{
                                    preview.collection.focusRef === undefined
                                        ? copy('未指定', 'None')
                                        : copy('材料 ', 'Material ') + preview.collection.focusRef
                                }}
                            </dd>
                        </dl>
                        <div class="ai-preview-instruction">
                            <strong>{{ copy('将执行的指令', 'Instruction to send') }}</strong>
                            <pre>{{ sentInput?.task }}</pre>
                        </div>
                        <details
                            v-for="material in preview.collection.materials"
                            :key="material.ref"
                            class="ai-details"
                            :open="paneUi.details['material:' + material.nodeId] || false"
                            @toggle="rememberDetails('material:' + material.nodeId, $event)"
                        >
                            <summary>
                                {{ copy('材料 ', 'Material ') + material.ref }} ·
                                {{ material.kind }} ·
                                {{
                                    material.scope === 'selection'
                                        ? copy('选段', 'Selection')
                                        : copy('整篇', 'Whole source')
                                }}
                            </summary>
                            <pre>{{ material.text }}</pre>
                        </details>
                        <details
                            v-if="preview.collection.relations.length"
                            class="ai-details"
                            :open="paneUi.details.relations || false"
                            @toggle="rememberDetails('relations', $event)"
                        >
                            <summary>
                                {{ copy('材料间关系', 'Relations between materials') }} ·
                                {{ preview.collection.relations.length }}
                            </summary>
                            <ul>
                                <li
                                    v-for="(relation, index) in preview.collection.relations"
                                    :key="index"
                                >
                                    {{ relation.from }}
                                    {{ relation.kind === 'parent-child' ? '→' : '↔' }}
                                    {{ relation.to
                                    }}<span v-if="relation.label"> · {{ relation.label }}</span>
                                </li>
                            </ul>
                        </details>
                        <p class="ai-hint">
                            {{ copy('请求体', 'Request body') }}
                            {{ preview.request.byteLength.toLocaleString() }} UTF-8 bytes ·
                            {{ copy('估算输入', 'Estimated input') }}
                            {{ preview.request.usage.input.toLocaleString() }} tokens ·
                            {{ copy('含输出预留', 'With output reserve') }}
                            {{ preview.request.usage.total.toLocaleString() }} tokens
                        </p>
                        <p
                            v-if="preview.request.target.contextLimit === undefined"
                            class="ai-warning"
                        >
                            {{
                                copy(
                                    '此模型未声明上下文上限，请核对材料长度。',
                                    'This model has no declared context limit. Review the material length.'
                                )
                            }}
                        </p>
                        <p v-if="preview.request.usage.overLimit" class="ai-warning" role="alert">
                            {{
                                copy(
                                    '估算用量超过模型上下文上限，请减少材料或更换模型。',
                                    'Estimated usage exceeds the model context limit. Reduce materials or choose another model.'
                                )
                            }}
                        </p>
                        <details
                            class="ai-details ai-request-details"
                            :open="paneUi.details.request || false"
                            @toggle="rememberDetails('request', $event)"
                        >
                            <summary>
                                {{
                                    copy('完整请求详情（只读）', 'Full request details (read-only)')
                                }}
                            </summary>
                            <dl class="ai-preview-summary">
                                <dt>{{ copy('目标', 'Target') }}</dt>
                                <dd>{{ preview.request.target.url }}</dd>
                                <dt>{{ copy('输出预留', 'Output reserve') }}</dt>
                                <dd>{{ preview.request.target.maxOutputTokens }} tokens</dd>
                                <dt>temperature</dt>
                                <dd>{{ preview.request.target.temperature }}</dd>
                                <dt>{{ copy('用量依据', 'Usage basis') }}</dt>
                                <dd>{{ usageBasis }}</dd>
                            </dl>
                            <div
                                v-for="(message, index) in preview.request.messages"
                                :key="index"
                                class="ai-request-message"
                            >
                                <strong>{{ message.role }}</strong>
                                <pre>{{ message.content }}</pre>
                            </div>
                            <strong>{{ copy('完整请求体', 'Complete request body') }}</strong>
                            <pre>{{ prettyRequest }}</pre>
                        </details>
                        <button
                            type="button"
                            class="ai-primary-button ai-confirm-button"
                            :disabled="!mayConfirm"
                            @click="confirmGeneration"
                        >
                            {{
                                active.phase === 'running'
                                    ? copy('生成中…', 'Generating…')
                                    : active.phase === 'preparing'
                                      ? copy('正在核对…', 'Checking…')
                                      : !workspace.simulation ? copy('确认发送并生成', 'Confirm, send and generate') : copy(
                                            '确认并生成（本地模拟）',
                                            'Confirm and generate (local demo)'
                                        )
                            }}
                        </button>
                        <p v-if="anotherTaskRunning" class="ai-hint">
                            {{
                                copy(
                                    '你在本房间的另一个任务正在生成或核对请求，可在任务列表中切换。',
                                    'Another of your tasks in this room is generating or checking its request. Switch to it in the task list.'
                                )
                            }}
                        </p>
                    </template>
                </section>
                <section
                    v-if="active.draft || active.phase === 'running'"
                    class="ai-section ai-result-section"
                    :aria-label="copy('生成结果', 'Generated result')"
                >
                    <div class="ai-section-heading">
                        <h3>{{ workspace.simulation ? copy('4. 模拟结果', '4. Simulated result') : copy('4. 生成结果', '4. Generated result') }}</h3>
                        <button
                            v-if="active.phase === 'running'"
                            type="button"
                            @click="workspace.stop(active.id)"
                        >
                            {{ copy('停止', 'Stop') }}
                        </button>
                    </div>
                    <p class="ai-result-status" role="status">{{ resultStatus }}</p>
                    <p v-if="active.draft?.transportIncomplete" class="ai-warning" role="status">
                        {{
                            copy(
                                '传输收尾不完整；已收到的正文和结束状态仍按实际内容检查。',
                                'The transport did not finish cleanly. The received body and finish status are checked as received.'
                            )
                        }}
                    </p>
                    <p v-if="active.sourceChangedAfterSend" class="ai-warning">
                        {{
                            copy(
                                '发送后来源材料已变化，此结果依据发送时的材料生成。',
                                'Source materials changed after sending. This result uses the materials from the confirmed request.'
                            )
                        }}
                    </p>
                    <p v-if="active.draft?.reason" class="ai-hint">{{ active.draft.reason }}</p>
                    <p v-if="active.draft?.formatIssue" class="ai-warning">
                        {{ active.draft.formatIssue }}
                    </p>
                    <pre
                        v-if="active.draft?.displayText && !active.draft.formatIssue"
                        class="ai-draft-body"
                        :aria-label="copy('字面正文预览', 'Literal body preview')"
                        >{{ active.draft.displayText }}</pre
                    >
                    <p v-else-if="active.phase === 'running'" class="ai-hint">
                        {{ copy('等待正文…', 'Waiting for content…') }}
                    </p>
                    <div class="ai-button-row">
                        <button
                            v-if="active.draft?.canCopyBody"
                            type="button"
                            @click="copyResult('body')"
                        >
                            {{ copy('复制正文', 'Copy body') }}</button
                        ><button
                            v-if="active.draft?.canCopyRaw"
                            type="button"
                            @click="copyResult('raw')"
                        >
                            {{ copy('复制原始消息', 'Copy raw message') }}</button
                        ><button
                            v-if="active.draft?.canPreviewAsText"
                            type="button"
                            :aria-pressed="paneUi.showTextPreview"
                            @click="paneUi.showTextPreview = !paneUi.showTextPreview"
                        >
                            {{ copy('字面 Text 预览', 'Literal Text preview') }}
                        </button>
                    </div>
                    <div
                        v-if="paneUi.showTextPreview && active.draft?.canPreviewAsText"
                        class="ai-literal-preview"
                    >
                        <strong>{{
                            copy('Text 预览 · 保留原样', 'Text preview · literal content')
                        }}</strong>
                        <pre>{{ active.draft.displayText }}</pre>
                    </div>
                    <details
                        v-if="active.draft?.canCopyRaw"
                        class="ai-details"
                        :open="paneUi.details['raw-message'] || false"
                        @toggle="rememberDetails('raw-message', $event)"
                    >
                        <summary>
                            {{ copy('原始模型消息（只读）', 'Raw model message (read-only)') }}
                        </summary>
                        <pre>{{ active.draft.rawText }}</pre>
                    </details>
                    <p v-if="clipboardStatus" class="ai-hint" role="status">
                        {{ clipboardStatus }}
                    </p>
                    <div v-if="workspace.supportsAdoption && active.draft" class="ai-adoption">
                        <template v-if="active.adoption">
                            <p class="ai-warning" role="status">{{ adoptionStatus }}</p>
                            <div class="ai-button-row">
                                <button type="button" :disabled="active.adoption.status === 'checking'" @click="adoptResult">{{ copy('核对已有结果', 'Verify existing result') }}</button>
                                <button v-if="!active.adoption.written && active.adoption.status !== 'checking'" type="button" @click="workspace.resetUnwrittenAdoption(active.id)">{{ copy('重新选择位置', 'Choose placement again') }}</button>
                                <button v-if="active.adoption.written" type="button" @click="emit('locate-result', active.adoption.nodeId)">{{ copy('定位结果', 'Locate result') }}</button>
                            </div>
                        </template>
                        <template v-else-if="active.draft.eligibleForAdoption || (paneUi.showTextPreview && active.draft.canPreviewAsText)">
                            <label class="ai-field-label" :for="'ai-reviewed-' + active.id">{{ copy('审阅并编辑正文', 'Review and edit body') }}</label>
                            <textarea :id="'ai-reviewed-' + active.id" class="ai-reviewed-body" :value="active.reviewedBody ?? active.draft.displayText" @input="workspace.updateReviewedBody(active.id, inputValue($event))" />
                            <label v-if="active.draft.status === 'incomplete'" class="ai-check-label"><input v-model="paneUi.acceptIncomplete" type="checkbox" />{{ copy('已审阅并接受这份未完成的正文', 'I reviewed and accept this incomplete body') }}</label>
                            <p class="ai-hint">{{ copy('创建后，正文和以下来源记录将向房间成员共享。', 'Creating a node shares its body and the following source references with room members.') }}</p>
                            <ol class="ai-adoption-sources">
                                <li v-for="(source, index) in workspace.adoptionSources(active.id)" :key="source.nodeId">
                                    {{ copy('材料 ', 'Material ') + (index + 1) }} · {{ source.scope === 'selection' ? copy('选段', 'Selection') : copy('整篇', 'Whole source') }}
                                    <span v-if="!workspace.sourceAvailable(source.nodeId)"> · {{ copy('已不可用，请审阅正文中的引用', 'Unavailable. Review references in the body.') }}</span>
                                </li>
                            </ol>
                            <label class="ai-field-label" :for="'ai-placement-' + active.id">{{ copy('新建方式', 'Placement') }}</label>
                            <select :id="'ai-placement-' + active.id" :value="paneUi.asChild ? 'child' : 'standalone'" @change="changePlacement">
                                <option value="standalone">{{ copy('独立节点', 'Standalone node') }}</option>
                                <option value="child" :disabled="!parentCandidates.length">{{ copy('作为子节点', 'Child node') }}</option>
                            </select>
                            <template v-if="paneUi.asChild">
                                <label class="ai-field-label" :for="'ai-parent-' + active.id">{{ copy('父节点', 'Parent node') }}</label>
                                <select :id="'ai-parent-' + active.id" v-model="paneUi.parentId">
                                    <option value="">{{ copy('请选择参与生成的来源', 'Choose a generation source') }}</option>
                                    <option v-for="parentId in parentCandidates" :key="parentId" :value="parentId">{{ sourceLabel(parentId) }}</option>
                                </select>
                                <p v-if="paneUi.parentId && !parentCandidates.includes(paneUi.parentId)" class="ai-warning">{{ copy('父节点已不可用，请重新选择。', 'The parent is unavailable. Choose again.') }}</p>
                                <p v-else-if="paneUi.parentId" class="ai-hint">{{ sourceLabel(paneUi.parentId) }} → {{ copy('新结果', 'New result') }}</p>
                            </template>
                            <button class="ai-primary-button" type="button" :disabled="!mayAdopt" @click="adoptResult">{{ paneUi.asChild ? copy('创建子节点', 'Create child node') : copy('创建节点', 'Create node') }}</button>
                        </template>
                    </div>
                </section>
            </template>
        </div>
    </section>
</template>

<script lang="ts">
interface AiPaneUiState {
    scrollTop: number
    details: Record<string, boolean>
    savingTemplate: boolean
    templateName: string
    templateInstruction: string
    templateError: string
    showTextPreview: boolean
    generatedCount: number
    asChild: boolean
    parentId: string
    acceptIncomplete: boolean
}
const aiPaneSessionStates = new WeakMap<object, Map<string, AiPaneUiState>>()
</script>

<script setup lang="ts">
import {
    computed,
    nextTick,
    onBeforeUnmount,
    onMounted,
    reactive,
    ref,
    shallowRef,
    watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import type { createAiWorkspace, AiWorkspaceTask } from './workspace'
import type { DraftFormat, GenerationInput } from './request'
import './AiWorkspacePane.css'

const props = defineProps<{
    workspace: ReturnType<typeof createAiWorkspace>
    compact?: boolean
    canGenerate: boolean
    selectedNodeIds: string[]
    canReturnToEditor?: boolean
    expanded?: boolean
}>()
const emit = defineEmits<{
    expand: []
    collapse: []
    'return-to-editor': []
    close: []
    'edit-source': [nodeId: string]
    'open-settings': []
    'locate-result': [nodeId: string]
}>()
const { locale } = useI18n()
const isChinese = computed(() => locale.value === 'zh-CN')
const copy = (chinese: string, english: string) => (isChinese.value ? chinese : english)
const tasks = computed(() => props.workspace.tasks.value)
const active = computed(() => props.workspace.activeTask())
const personalTemplates = computed(() => props.workspace.personalTemplates.value)
const contentLocked = computed(() => !props.canGenerate || active.value?.locked === true)
const preview = computed(() => (contentLocked.value ? null : active.value?.preview || null))
const locked = computed(
    () =>
        contentLocked.value ||
        active.value?.phase === 'running' ||
        active.value?.confirmationPending === true
        || Boolean(active.value?.adoption)
)
const anotherTaskRunning = computed(() =>
    tasks.value.some(
        (task) =>
            task.id !== active.value?.id && (task.phase === 'running' || task.confirmationPending)
    )
)
const mayConfirm = computed(
    () =>
        !contentLocked.value &&
        active.value?.phase === 'ready' &&
        !!preview.value &&
        !preview.value.request.usage.overLimit &&
        !anotherTaskRunning.value
)
const sentInput = computed(() => {
    const message = preview.value?.request.messages.find((item) => item.role === 'user')
    if (!message) return null
    try {
        return JSON.parse(message.content) as GenerationInput
    } catch {
        return null
    }
})
const prettyRequest = computed(() => {
    try {
        return JSON.stringify(JSON.parse(preview.value?.request.body || '{}'), null, 2)
    } catch {
        return preview.value?.request.body || ''
    }
})
const usageBasis = computed(() =>
    copy(
        '本地保守估算：请求体 UTF-8 字节数 ÷ 3 向上取整，再加 16 个封装 token 与输出预留。此数值不是模型分词或计费结果。',
        preview.value?.request.usage.basis || ''
    )
)
const creating = ref(false)
const discardPending = ref(false)
const clipboardStatus = ref('')
const scrollElement = ref<HTMLElement | null>(null)
const paneUi = shallowRef(getPaneState(props.workspace, active.value?.id))
let restoringScroll = false

function getPaneState(
    workspace: ReturnType<typeof createAiWorkspace>,
    taskId?: string
): AiPaneUiState {
    let states = aiPaneSessionStates.get(workspace)
    if (!states) {
        states = new Map()
        aiPaneSessionStates.set(workspace, states)
    }
    const key = taskId || ''
    let state = states.get(key)
    if (!state) {
        state = reactive({
            scrollTop: 0,
            details: {},
            savingTemplate: false,
            templateName: '',
            templateInstruction: '',
            templateError: '',
            showTextPreview: false,
            generatedCount: workspace.getTask(taskId || '')?.generatedCount || 0,
            asChild: false,
            parentId: '',
            acceptIncomplete: false
        })
        states.set(key, state)
    }
    return state
}
function rememberScroll(): void {
    if (!restoringScroll && !contentLocked.value && scrollElement.value)
        paneUi.value.scrollTop = scrollElement.value.scrollTop
}
async function restoreScroll(): Promise<void> {
    restoringScroll = true
    await nextTick()
    if (scrollElement.value && !contentLocked.value)
        scrollElement.value.scrollTop = paneUi.value.scrollTop
    restoringScroll = false
}
function rememberDetails(key: string, event: Event): void {
    const element = event.currentTarget as HTMLDetailsElement
    if (
        !contentLocked.value &&
        element.isConnected &&
        element.closest('.ai-workspace-scroll') === scrollElement.value
    )
        paneUi.value.details[key] = element.open
}

function taskLabel(
    task: Pick<AiWorkspaceTask, 'taskText' | 'phase' | 'locked'>,
    index: number
): string {
    if (!props.canGenerate || task.locked)
        return copy('任务 ', 'Task ') + (index + 1) + copy(' · 已锁定', ' · locked')
    const instruction = task.taskText.replace(/\s+/g, ' ').trim()
    return (
        String(index + 1) +
        '. ' +
        (instruction.slice(0, 24) || copy('新任务', 'New task')) +
        (task.phase === 'running' ? copy(' · 生成中', ' · generating') : '')
    )
}
function inputValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value
}
function selectTask(event: Event): void {
    props.workspace.selectTask(inputValue(event))
}
function updateInstruction(event: Event): void {
    if (active.value) props.workspace.applyTemplate(active.value.id, inputValue(event))
}
function updateFormat(event: Event): void {
    if (active.value)
        props.workspace.updateFormat(active.value.id, inputValue(event) as DraftFormat)
}
function updateModel(event: Event): void {
    if (active.value) props.workspace.updateModel(active.value.id, inputValue(event))
}
function addSelected(replace: boolean): void {
    if (active.value)
        props.workspace.addSelections(
            active.value.id,
            props.selectedNodeIds.map((nodeId) => ({ nodeId })),
            replace
        )
}
async function newTask(): Promise<void> {
    creating.value = true
    try {
        await props.workspace.createTask(
            props.selectedNodeIds.map((nodeId) => ({ nodeId })),
            'canvas'
        )
    } finally {
        creating.value = false
    }
}
function discardTask(): void {
    if (active.value) props.workspace.discard(active.value.id)
    discardPending.value = false
}
function beginSaveTemplate(): void {
    paneUi.value.templateName = ''
    paneUi.value.templateInstruction = active.value?.taskText || ''
    paneUi.value.templateError = ''
    paneUi.value.savingTemplate = true
}
function saveTemplate(): void {
    if (locked.value) return
    if (
        props.workspace.savePersonalTemplate(
            paneUi.value.templateName,
            paneUi.value.templateInstruction
        )
    )
        paneUi.value.savingTemplate = false
    else
        paneUi.value.templateError = copy(
            '未能保存，请检查名称、指令及登录状态。',
            'Could not save. Check the name, instruction and sign-in state.'
        )
}
function materialTitle(nodeId: string, index: number): string {
    const material = preview.value?.collection.materials.find((item) => item.nodeId === nodeId)
    return (
        copy('材料 ', 'Material ') +
        (material?.ref ?? index + 1) +
        (material ? ' · ' + material.kind : '')
    )
}
function materialExcerpt(nodeId: string): string {
    return (preview.value?.collection.materials.find((item) => item.nodeId === nodeId)?.text || '')
        .replace(/\s+/g, ' ')
        .slice(0, 150)
}
function confirmGeneration(): void {
    if (active.value && preview.value && mayConfirm.value)
        void props.workspace.confirm(active.value.id, preview.value.version)
}
async function copyResult(kind: 'body' | 'raw'): Promise<void> {
    if (contentLocked.value) return
    const draft = active.value?.draft
    if (!draft || (kind === 'body' ? !draft.canCopyBody : !draft.canCopyRaw)) return
    try {
        await navigator.clipboard.writeText(kind === 'body' ? active.value?.reviewedBody ?? draft.displayText : draft.rawText)
        clipboardStatus.value = copy('已复制', 'Copied')
    } catch {
        clipboardStatus.value = copy(
            '复制失败，可从只读预览中选取文字。',
            'Copy failed. Select text from the read-only preview.'
        )
    }
}
const parentCandidates = computed(() => active.value ? props.workspace.parentCandidates(active.value.id) : [])
const mayAdopt = computed(() => !contentLocked.value && Boolean((active.value?.reviewedBody ?? active.value?.draft?.displayText)?.trim())
    && (!paneUi.value.asChild || parentCandidates.value.includes(paneUi.value.parentId))
    && (active.value?.draft?.status !== 'incomplete' || paneUi.value.acceptIncomplete))
const adoptionStatus = computed(() => {
    const status = active.value?.adoption?.status
    if (status === 'checking') return copy('正在核对服务端结果…', 'Verifying the result on the server…')
    if (status === 'generation-changed') return copy('房间已恢复到其他文档版本，请对照现有结果并明确放弃此任务。', 'The room document generation changed. Compare the existing result and explicitly discard this task.')
    if (status === 'incomplete') return copy('写入不完整，草稿已保留。请核对已有节点和连线。', 'The write is incomplete. The draft is retained. Review the existing node and relation.')
    if (status === 'changed') return copy('结果已被编辑、删除或撤销，草稿已保留供对照。', 'The result was edited, deleted or undone. The draft is retained for comparison.')
    if (status === 'failed') return copy('尚未创建结果。处理提示后可重新选择位置。', 'No result was created. Resolve the issue and choose placement again.')
    return copy('结果可能已写入，草稿保留至同代服务端核对成功。', 'The result may already exist. The draft is kept until verification against the same server generation succeeds.')
})
function sourceLabel(nodeId: string): string {
    const index = active.value ? props.workspace.adoptionSources(active.value.id).findIndex(source => source.nodeId === nodeId) : -1
    return copy('材料 ', 'Material ') + (index + 1)
}
function changePlacement(event: Event): void {
    paneUi.value.asChild = inputValue(event) === 'child'
    if (paneUi.value.asChild && !paneUi.value.parentId && active.value) paneUi.value.parentId = props.workspace.suggestedParent(active.value.id) || ''
}
function adoptResult(): void {
    if (!active.value || contentLocked.value) return
    void props.workspace.adopt(active.value.id, { parentId: paneUi.value.asChild ? paneUi.value.parentId : null,
        asText: paneUi.value.showTextPreview && active.value.draft?.canPreviewAsText, acceptIncomplete: paneUi.value.acceptIncomplete })
}
function friendlyError(message: string): string {
    const translations: Record<string, [string, string]> = {
        'parent-unavailable': ['父节点已不可用，请重新选择或独立新建。', 'The parent is unavailable. Choose again or create a standalone node.'],
        'unsupported-markdown': ['正文超出基础 Markdown 范围，请修改正文或主动使用字面 Text 预览。', 'The body exceeds basic Markdown. Edit it or explicitly use the literal Text preview.'],
        'empty-body': ['正文为空，请先填写正文。', 'Enter a nonempty body.'],
        'readback-timeout': ['服务端核对超时，请保留任务并核对已有结果。', 'Server verification timed out. Keep this task and verify the existing result.'],
        'model-unavailable': ['请选择可用的已启用模型；可在设置中添加连接、补填 Key 或更换默认模型。', 'Select an available enabled model. Add a connection, supply a key or change the default model in settings.'],
        'model-changed': ['模型、连接或凭据已变化，请更新预览并重新确认。', 'The model, connection or credentials changed. Refresh the preview and confirm again.'],
        'source-changed': [
            '来源材料已变化，请更新预览并重新确认。',
            'Source materials changed. Refresh the preview and confirm again.'
        ],
        'context-limit': [
            '估算用量超过模型上下文上限，请减少材料或更换模型。',
            'Estimated usage exceeds the model context limit. Reduce materials or choose another model.'
        ],
        'permission-unavailable': [
            '当前无法编辑此房间。恢复编辑权限后可继续核对任务。',
            'This room is not currently editable. Resume reviewing the task when editing access returns.'
        ],
        'selection-invalid': [
            '选段已失效，请重新选择，或明确改用整篇。',
            'The selected range is no longer valid. Select it again or choose the whole source.'
        ],
        'task-and-materials-required': [
            '请填写指令并加入至少一份材料。',
            'Enter an instruction and add at least one source material.'
        ],
        'invalid-material-refs': [
            '材料编号无效，请更新预览后重试。',
            'Material references are invalid. Refresh the preview and try again.'
        ],
        'dangling-relation': [
            '材料关系包含已移除的材料，请更新预览。',
            'A relation refers to a removed source. Refresh the preview.'
        ],
        'invalid-focus': [
            '重点材料已不可用，请重新指定重点并更新预览。',
            'The focused material is unavailable. Choose a focus again and refresh the preview.'
        ],
        'invalid-model-parameters': [
            '模型参数无效，请重新选择模型并更新预览。',
            'The model parameters are invalid. Select a model again and refresh the preview.'
        ],
        stopped: [
            '本次准备已停止，可更新预览后重新确认。',
            'Preparation stopped. Refresh the preview to confirm a new request.'
        ],
        'Choose at least one supported Text or Markdown source.': [
            '请加入至少一个支持的 Text 或 Markdown 来源。',
            'Add at least one supported Text or Markdown source.'
        ],
        'Room editing permission is unavailable.': [
            '当前无法编辑此房间，生成已禁用。',
            'Generation is disabled while this room is not editable.'
        ],
        'Source material changed. Refresh the preview and confirm again.': [
            '来源材料已变化，请更新预览并重新确认。',
            'Source materials changed. Refresh the preview and confirm again.'
        ],
        'The selected source node is unavailable.': [
            '来源节点已不可用。',
            'The source node is unavailable.'
        ],
        'This node type is not supported as an AI source.': [
            '此节点类型暂不支持作为 AI 材料。',
            'This node type is not supported as an AI source.'
        ],
        'This node type does not support the selected material range.': [
            '此节点类型不支持所选范围。',
            'This node type does not support the selected range.'
        ],
        'The selected material could not be prepared safely.': [
            '无法安全准备这份材料。',
            'The material could not be prepared safely.'
        ],
        'The selected material contains no visible text.': [
            '材料中没有可见文字。',
            'The material contains no visible text.'
        ],
        'This built-in node type is not registered for AI materials.': [
            '此内置节点类型暂不支持作为 AI 材料。',
            'This built-in node type is not supported as an AI source.'
        ],
        'Node adapters were reloaded. Refresh the materials.': [
            '节点类型已重新加载，请更新材料预览。',
            'Node types were reloaded. Refresh the materials preview.'
        ],
        'The built-in AI adapter could not be validated.': [
            '此节点类型未能通过检查，请更新材料预览。',
            'This node type could not be validated. Refresh the materials preview.'
        ],
        'The built-in AI adapter could not be loaded. Reload the node types to try again.': [
            '未能加载此节点类型，请重新加载后更新预览。',
            'This node type could not be loaded. Reload node types and refresh the preview.'
        ]
    }
    const translated = translations[message]
    if (translated) return copy(...translated)
    if (message.includes('; ')) return message.split('; ').map(friendlyError).join(copy('；', '; '))
    return message
}
const resultStatus = computed(() => {
    const task = active.value
    if (!task) return ''
    if (task.phase === 'running')
        return copy('正在生成，可随时停止。', 'Generating. You can stop at any time.')
    const statuses = {
        streaming: copy('正在生成…', 'Generating…'),
        complete: props.workspace.simulation ? copy('模拟生成完成。请核对结果。', 'Simulation complete. Review the result.') : copy('生成完成。请核对结果。', 'Generation complete. Review the result.'),
        incomplete: copy(
            '生成未完成，已保留可恢复的文字。',
            'Generation is incomplete. Recoverable text has been kept.'
        ),
        'format-error': copy(
            '返回格式不符合要求，仅可检查或复制原始消息。',
            'The response format is invalid. Inspect or copy the raw message.'
        ),
        'unsupported-markdown': copy(
            '正文包含暂不支持的 Markdown，可使用字面 Text 预览。',
            'The body contains unsupported Markdown. A literal Text preview is available.'
        ),
        unknown: copy('无法确认返回结果的状态。', 'The response status could not be verified.'),
        failed: copy(
            '生成失败，请检查材料后重新准备预览。',
            'Generation failed. Review the materials and prepare a new preview.'
        ),
        refused: copy('模型拒绝了本次请求。', 'The model refused this request.')
    }
    return task.draft ? statuses[task.draft.status] : ''
})
watch([() => props.workspace, () => active.value?.id], ([workspace, taskId]) => {
    rememberScroll()
    paneUi.value = getPaneState(workspace, taskId)
    discardPending.value = false
    clipboardStatus.value = ''
    void restoreScroll()
})
watch(
    () => active.value?.generatedCount,
    () => {
        const task = active.value
        if (!task) return
        const state = getPaneState(props.workspace, task.id)
        if (state.generatedCount === task.generatedCount) return
        clipboardStatus.value = ''
        state.showTextPreview = false
        state.asChild = false
        state.parentId = ''
        state.acceptIncomplete = false
        state.details['raw-message'] = false
        state.generatedCount = task.generatedCount
    },
    { immediate: true }
)
watch(contentLocked, (isLocked) => {
    if (!isLocked) void restoreScroll()
})
watch(
    () => tasks.value.map((task) => task.id),
    (ids) => {
        const states = aiPaneSessionStates.get(props.workspace)
        if (states)
            for (const key of states.keys()) if (key && !ids.includes(key)) states.delete(key)
    }
)
onMounted(() => {
    void restoreScroll()
})
onBeforeUnmount(rememberScroll)
</script>
