<template>
  <section class="ai-workspace-pane" :data-active-task-id="active?.id || ''">
    <header class="ai-workspace-heading">
      <div class="ai-assistant-identity">
        <AssistantFace :busy="Boolean(running)" />
        <div>
          <h2>{{ copy("智能助手", "Assistant") }}</h2>
          <p class="ai-hint">
            {{ copy("一起梳理想法", "Make sense of your ideas") }}
          </p>
        </div>
      </div>
      <div class="ai-heading-actions">
        <button
          v-if="canReturnToEditor"
          type="button"
          @click="emit('return-to-editor')"
        >
          {{ copy("返回编辑", "Back to editor") }}
        </button>
        <button
          type="button"
          :aria-label="
            copy('关闭助手，保留对话', 'Close assistant and keep chats')
          "
          @click="emit('close')"
        >
          <CloseIcon />
        </button>
      </div>
    </header>
    <div v-if="discardPending" class="ai-inline-confirm" role="alert">
      <p>
        {{
          copy(
            "删除此对话及其回答？已创建的画布节点会保留。",
            "Delete this chat and its replies? Created canvas nodes remain.",
          )
        }}
      </p>
      <div class="ai-button-row">
        <button type="button" @click="discardConversation">
          {{ copy("删除对话", "Delete chat") }}</button
        ><button type="button" @click="discardPending = false">
          {{ copy("取消", "Cancel") }}
        </button>
      </div>
    </div>
    <div
      ref="scrollElement"
      class="ai-workspace-scroll"
      @scroll="rememberScroll"
    >
      <div v-if="contentLocked" class="ai-empty-state" role="status">
        <strong>{{
          copy("对话暂不可用", "Chat temporarily unavailable")
        }}</strong>
        <p>
          {{
            copy(
              "恢复房间编辑权限后，可以继续查看和对话。",
              "Restore room editing access to view and continue this chat.",
            )
          }}
        </p>
      </div>
      <div v-else-if="!turns.length" class="ai-empty-state">
        <strong>{{
          copy("有什么想一起整理？", "What would you like to work on?")
        }}</strong>
        <p>
          {{
            copy(
              "直接输入需求，也可以选中画布节点或输入 @ 引用节点。",
              "Ask directly, or select canvas nodes and type @ to reference one.",
            )
          }}
        </p>
      </div>
      <template v-else>
        <AiChatAnswer
          v-for="turn in turns"
          :key="turn.id"
          :workspace="workspace"
          :task="turn"
          @retry="retry"
          @edit-source="(id) => emit('edit-source', id)"
          @locate-source="(id) => emit('locate-source', id)"
          @locate-result="(id) => emit('locate-result', id)"
        >
          <AiUserMessage
            :task="turn"
            :today="today"
            :versions="versionsFor(turn)"
            :editing="editingId === turn.id"
            :busy="
              Boolean(
                running || sending || (editingId && editingId !== turn.id),
              )
            "
            :can-send="Boolean(selectedModelKey)"
            @edit="editingId = turn.id"
            @cancel="editingId = ''"
            @send="(text) => resend(turn.id, text)"
            @select-version="selectVersion"
          />
        </AiChatAnswer>
      </template>
    </div>
    <footer class="ai-composer" :class="{ 'is-locked': contentLocked }">
      <div class="ai-composer-topbar">
        <div
          ref="historyMenu"
          class="ai-history-control"
          @keydown="historyKeydown"
        >
          <button
            ref="historyTrigger"
            type="button"
            class="ai-icon-button ai-history-trigger"
            :title="copy('对话历史', 'Chat history')"
            :aria-label="copy('对话历史', 'Chat history')"
            :aria-expanded="historyOpen"
            aria-haspopup="menu"
            @click="toggleHistory"
          >
            <TimeIcon />
          </button>
          <Transition name="ai-popover">
            <div
              v-if="historyOpen"
              ref="historyPopover"
              class="ai-history-popover"
              role="menu"
              :aria-label="copy('对话历史', 'Chat history')"
            >
              <div class="ai-history-heading">
                <strong>{{ copy("对话历史", "Chat history") }}</strong>
                <button
                  type="button"
                  class="ai-icon-button"
                  :aria-label="copy('关闭', 'Close')"
                  @click="closeHistory(true)"
                >
                  <CloseIcon />
                </button>
              </div>
              <button
                type="button"
                class="ai-history-new"
                role="menuitem"
                :disabled="!canGenerate"
                @click="startConversation"
              >
                <AddIcon />{{ copy("新对话", "New chat") }}
              </button>
              <div v-if="conversations.length" class="ai-history-list">
                <button
                  v-for="conversation in conversations"
                  :key="conversation.id"
                  type="button"
                  role="menuitemradio"
                  :aria-checked="conversation.id === activeConversationId"
                  :class="{
                    'is-current': conversation.id === activeConversationId,
                  }"
                  @click="selectConversation(conversation.latestId)"
                >
                  <span>{{ conversation.label }}</span>
                  <span
                    v-if="conversation.id === activeConversationId"
                    class="ai-history-current"
                    >{{ copy("当前", "Current") }}</span
                  >
                </button>
              </div>
              <p v-else class="ai-history-empty">
                {{ copy("还没有已发送的对话", "No sent conversations yet") }}
              </p>
              <button
                v-if="active"
                type="button"
                class="ai-history-delete"
                role="menuitem"
                @click="beginDiscardConversation"
              >
                {{ copy("删除当前对话…", "Delete current chat…") }}
              </button>
            </div>
          </Transition>
        </div>
        <button
          v-if="!state.atBottom && turns.length"
          class="ai-icon-button ai-jump-latest"
          type="button"
          :title="copy('查看最新回答', 'Jump to latest reply')"
          :aria-label="copy('查看最新回答', 'Jump to latest reply')"
          @click="scrollToBottom"
        >
          <ArrowDownIcon />
        </button>
      </div>
      <div
        v-if="!contentLocked && (materials.length || contextTurns)"
        class="ai-material-chips"
        :aria-label="copy('本轮材料', 'Sources for this turn')"
      >
        <span v-if="contextTurns" class="ai-context-chip"
          >{{ copy("会话前文", "Chat context") }} · {{ contextTurns
          }}{{ copy("轮", " turns") }}</span
        >
        <span
          v-for="source in materials"
          :key="source.nodeId"
          class="ai-material-chip"
          :title="source.label"
        >
          <button type="button" @click="emit('locate-source', source.nodeId)">
            {{ source.label
            }}<small>{{
              source.range ? copy("选段", "Passage") : copy("整篇", "Whole")
            }}</small>
          </button>
          <button
            type="button"
            :aria-label="copy('移除材料：', 'Remove source: ') + source.label"
            @click="removeMaterial(source.nodeId)"
          >
            ×
          </button>
        </span>
      </div>
      <details
        v-if="!contentLocked && materials.length"
        class="ai-composer-materials"
      >
        <summary>
          {{ copy("查看材料", "View sources") }} · {{ materials.length }}
        </summary>
        <div
          v-for="source in materials"
          :key="source.nodeId"
          class="ai-material-card"
        >
          <strong>{{ source.label }}</strong>
          <div class="ai-material-actions">
            <button type="button" @click="emit('edit-source', source.nodeId)">
              {{ copy("编辑来源", "Edit source") }}</button
            ><button
              v-if="source.range"
              type="button"
              @click="useWholeSource(source.nodeId)"
            >
              {{ copy("改用整篇", "Use whole source") }}
            </button>
          </div>
        </div>
      </details>
      <div ref="inputArea" class="ai-input-area">
        <div
          v-if="mentionOpen"
          id="ai-node-mention-list"
          class="ai-node-mention-menu"
          role="listbox"
          :aria-label="copy('引用节点', 'Reference a node')"
        >
          <button
            v-for="(node, index) in filteredNodeChoices"
            :id="'ai-node-mention-' + index"
            :key="node.nodeId"
            type="button"
            role="option"
            :aria-selected="index === mentionIndex"
            :class="{ 'is-active': index === mentionIndex }"
            @pointerdown.prevent
            @click="chooseNodeMention(node)"
          >
            <strong :title="node.label">{{ node.label }}</strong>
            <span>{{ node.kind === "markdown" ? "Markdown" : "Text" }}</span>
          </button>
          <p v-if="!filteredNodeChoices.length" class="ai-hint">
            {{ copy("没有匹配的节点", "No matching nodes") }}
          </p>
        </div>
        <div
          v-if="templatesOpen && !contentLocked"
          class="ai-slash-menu"
          role="listbox"
          :aria-label="copy('指令模板', 'Prompt templates')"
          id="ai-template-list"
        >
          <p>
            {{
              copy(
                "选择模板填入输入框",
                "Choose a template to fill the composer",
              )
            }}
          </p>
          <button
            v-for="(template, index) in filteredTemplates"
            :key="template.key"
            type="button"
            role="option"
            :id="'ai-template-' + index"
            :aria-selected="templateIndex === index"
            :class="{ 'is-active': templateIndex === index }"
            @pointerdown.prevent
            @click="applyTemplate(template.task)"
          >
            <strong>{{ template.name }}</strong
            ><span>{{ template.task }}</span>
          </button>
          <p v-if="!filteredTemplates.length">
            {{ copy("没有匹配的模板", "No matching templates") }}
          </p>
        </div>
        <textarea
          ref="composer"
          v-model="draftText"
          class="ai-instruction"
          :disabled="contentLocked"
          :placeholder="
            copy(
              '说明需求，@ 引用节点，/ 使用模板',
              'Ask a question, @ a node or / for templates',
            )
          "
          :aria-label="copy('指令', 'Instruction')"
          :aria-controls="
            mentionOpen
              ? 'ai-node-mention-list'
              : templatesOpen
                ? 'ai-template-list'
                : undefined
          "
          :aria-expanded="templatesOpen || mentionOpen"
          :aria-activedescendant="
            mentionOpen
              ? filteredNodeChoices.length
                ? 'ai-node-mention-' + mentionIndex
                : undefined
              : templatesOpen && filteredTemplates.length
                ? 'ai-template-' + templateIndex
                : undefined
          "
          @keydown="composerKeydown"
          @input="onInput"
          @click="rememberComposerCursor"
          @keyup="rememberComposerCursor"
          @select="rememberComposerCursor"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        />
      </div>
      <div class="ai-composer-tools">
        <div class="ai-composer-options">
          <button
            type="button"
            class="ai-shortcut"
            :disabled="contentLocked"
            :aria-label="copy('使用模板', 'Use template')"
            :aria-expanded="templatesOpen"
            @click="toggleTemplates"
          >
            <span aria-hidden="true">/</span>
          </button>
          <button
            type="button"
            class="ai-reference-trigger ai-shortcut"
            :disabled="contentLocked"
            :aria-expanded="mentionOpen"
            :title="copy('引用节点', 'Reference a node')"
            :aria-label="copy('引用节点', 'Reference a node')"
            @mousedown.prevent
            @click="insertNodeMentionPrefix"
          >
            @
          </button>
          <div class="ai-model-reasoning-menu" ref="modelReasoningMenu">
            <button
              type="button"
              class="ai-composer-pill ai-model-reasoning-trigger"
              :disabled="contentLocked || !availableModels.length"
              :aria-expanded="selectorOpen"
              aria-haspopup="dialog"
              :aria-label="
                copy('模型：', 'Model: ') +
                (selectedModel?.label || copy('选择模型', 'Choose model')) +
                ' · ' +
                copy('推理强度：', 'Reasoning effort: ') +
                currentReasoningLabel
              "
              @click="toggleSelector"
            >
              <span class="ai-model-reasoning-copy">
                <strong>{{
                  selectedModel?.label || copy("选择模型", "Choose model")
                }}</strong>
                <small
                  >{{
                    selectedModel?.model?.model ||
                    copy("先配置模型", "Set up a model first")
                  }}<span class="ai-selector-separator" aria-hidden="true">
                    · </span
                  ><span>{{ currentReasoningLabel }}</span></small
                >
              </span>
              <ChevronDownIcon aria-hidden="true" />
            </button>
            <Transition name="ai-selector-popover">
              <section
                v-if="selectorOpen"
                ref="modelReasoningPopover"
                class="ai-model-reasoning-popover"
                role="dialog"
                :aria-label="
                  copy(
                    '选择模型和推理强度',
                    'Choose model and reasoning effort',
                  )
                "
                @keydown.esc.stop.prevent="selectorEscape"
              >
                <Transition name="ai-selector-page" mode="out-in">
                  <div
                    v-if="selectorPage === 'models'"
                    key="models"
                    class="ai-model-page"
                  >
                    <header class="ai-selector-page-header">
                      <span aria-hidden="true"></span>
                      <div>
                        <strong>{{ copy("选择模型", "Choose model") }}</strong
                        ><small>{{
                          copy("已启用模型", "Enabled models")
                        }}</small>
                      </div>
                      <span aria-hidden="true"></span>
                    </header>
                    <input
                      ref="modelSearch"
                      v-model="modelSearchText"
                      type="search"
                      class="ai-model-search"
                      :placeholder="copy('搜索模型', 'Search models')"
                      :aria-label="copy('搜索模型', 'Search models')"
                      @keydown="modelMenuKeydown"
                      @input="modelMenuIndex = 0"
                    />
                    <div
                      class="ai-model-list"
                      role="listbox"
                      :aria-label="copy('已启用模型', 'Enabled models')"
                    >
                      <button
                        v-for="(model, index) in filteredModels"
                        :key="model.key"
                        type="button"
                        role="option"
                        :aria-selected="model.key === selectedModelKey"
                        :class="{
                          'is-selected': model.key === selectedModelKey,
                          'is-active': index === modelMenuIndex,
                        }"
                        @mouseenter="modelMenuIndex = index"
                        @click="selectComposerModel(model.key)"
                      >
                        <span class="ai-model-option-copy">
                          <strong>{{ model.label }}</strong>
                          <small>{{ model.model?.model || model.key }}</small>
                        </span>
                        <span
                          v-if="model.key === selectedModelKey"
                          class="ai-model-check"
                          aria-hidden="true"
                          >✓</span
                        >
                      </button>
                      <p
                        v-if="!filteredModels.length"
                        class="ai-model-menu-empty"
                      >
                        {{
                          copy("没有匹配的启用模型", "No enabled models match")
                        }}
                      </p>
                    </div>
                  </div>
                  <section
                    v-else
                    key="reasoning"
                    ref="reasoningPanel"
                    class="ai-reasoning-panel"
                    :aria-label="copy('推理强度', 'Reasoning effort')"
                    @keydown="reasoningMenuKeydown"
                  >
                    <header>
                      <button
                        type="button"
                        class="ai-reasoning-back"
                        :aria-label="copy('选择模型', 'Choose model')"
                        @click="showModelPage"
                      >
                        ‹
                      </button>
                      <div>
                        <strong>{{ currentReasoningLabel }}</strong>
                        <span>{{ selectedModel?.label || "" }}</span>
                      </div>
                      <button
                        type="button"
                        class="ai-reasoning-auto"
                        :aria-pressed="state.reasoningLevel === null"
                        @click="setReasoningLevel(null)"
                      >
                        {{ copy("自动", "Auto") }}
                      </button>
                    </header>
                    <p class="ai-reasoning-hint">
                      {{
                        copy(
                          "按当前模型的 API 映射发送所选等级。模型拒绝时不会自动降级或重试。",
                          "The selected level is sent using this model’s API mapping. Rejection will not trigger an automatic downgrade or retry.",
                        )
                      }}
                    </p>
                    <div
                      ref="reasoningTrack"
                      class="ai-reasoning-track"
                      :style="{
                        '--reasoning-progress':
                          visualReasoningPosition /
                          (reasoningLevels.length - 1),
                      }"
                      :class="{
                        'is-dragging': reasoningDragging,
                        'is-springing': reasoningSpringing,
                        'is-reduced-motion': reducedMotion,
                      }"
                      @pointerdown="startReasoningDrag"
                      @pointermove="moveReasoningDrag"
                      @pointerup="finishReasoningDrag"
                      @pointercancel="cancelReasoningDrag"
                      @pointerleave="clearReasoningHover"
                      @animationend="reasoningAnimationEnd"
                    >
                      <span class="ai-reasoning-rail" aria-hidden="true">
                        <span class="ai-reasoning-fill"></span>
                        <span class="ai-reasoning-dots">
                          <i
                            v-for="(level, index) in reasoningLevels"
                            :key="level"
                            :style="{ '--stop': index }"
                            :class="{
                              'is-filled':
                                index <= visualReasoningPosition + 0.001,
                              'is-hovered': reasoningHoveredIndex === index,
                            }"
                          ></i>
                        </span>
                      </span>
                      <span
                        ref="reasoningKnob"
                        class="ai-reasoning-knob"
                        aria-hidden="true"
                      ></span>
                      <input
                        class="ai-reasoning-range"
                        type="range"
                        min="0"
                        :max="reasoningLevels.length - 1"
                        step="any"
                        :value="reasoningLevelIndex"
                        :aria-valuetext="currentReasoningLabel"
                        :aria-label="
                          copy('推理强度等级', 'Reasoning effort level')
                        "
                        @input="setReasoningIndex($event)"
                      />
                    </div>
                    <footer>
                      <span>{{ copy("更轻更快", "Lighter and faster") }}</span>
                      <span>{{ copy("更强更慢", "More effort, slower") }}</span>
                    </footer>
                  </section>
                </Transition>
              </section>
            </Transition>
          </div>
          <div
            class="ai-context-usage"
            :class="'is-' + contextUsage.state"
            :data-usage-state="contextUsage.state"
            :data-usage="JSON.stringify(contextUsage)"
            :data-usage-error="contextUsageError"
            role="img"
            :aria-label="contextUsageLabel"
            :title="contextUsageLabel"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle
                cx="10"
                cy="10"
                r="8"
                fill="none"
                stroke="currentColor"
                stroke-opacity=".25"
                stroke-width="2"
              />
              <circle
                cx="10"
                cy="10"
                r="8"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                :stroke-dasharray="
                  contextUsage.percent === null
                    ? '0 50.27'
                    : String(contextUsage.percent * 0.5027) + ' 50.27'
                "
                transform="rotate(-90 10 10)"
              />
            </svg>
            <span>{{
              contextUsage.percent === null
                ? "—"
                : String(contextUsage.percent) + "%"
            }}</span>
          </div>
          <div
            class="ai-chat-options"
            ref="chatOptions"
            @keydown.esc="optionsEscape"
          >
            <button
              type="button"
              class="ai-chat-options-trigger"
              :title="copy('对话选项', 'Chat options')"
              :aria-label="copy('对话选项', 'Chat options')"
              aria-haspopup="dialog"
              :aria-expanded="chatOptionsOpen"
              @click="toggleChatOptions"
            >
              ···
            </button>
            <Transition name="ai-popover">
              <div
                v-if="chatOptionsOpen"
                class="ai-chat-options-panel"
                role="dialog"
                :aria-label="copy('对话选项', 'Chat options')"
              >
                <label
                  >{{ copy("回答格式", "Reply format")
                  }}<span class="ai-select-control">
                    <select v-model="state.format" class="ai-themed-select">
                      <option value="markdown">Markdown</option>
                      <option value="text">Text</option>
                    </select>
                    <ChevronDownIcon aria-hidden="true" /> </span
                ></label>
                <button
                  v-if="workspace.canSavePersonalTemplates"
                  type="button"
                  :disabled="!state.text.trim()"
                  @click="openTemplateForm"
                >
                  {{ copy("保存为模板", "Save as template") }}
                </button>
                <details
                  v-if="workspace.personalTemplates.value.length"
                  class="ai-personal-templates"
                >
                  <summary>
                    {{ copy("管理个人模板", "Manage personal templates") }}
                  </summary>
                  <div
                    v-for="(template, index) in workspace.personalTemplates
                      .value"
                    :key="index"
                  >
                    <span>{{ template.name }}</span
                    ><button
                      type="button"
                      @click="workspace.deletePersonalTemplate(index)"
                    >
                      {{ copy("删除", "Delete") }}
                    </button>
                  </div>
                </details>
                <button
                  type="button"
                  @click="
                    closeChatOptions();
                    emit('open-settings');
                  "
                >
                  {{ copy("管理模型和连接", "Manage models and connections") }}
                </button>
              </div>
            </Transition>
          </div>
        </div>
        <button
          v-if="running"
          type="button"
          class="ai-stop-button"
          @click="workspace.stop(running.id)"
        >
          {{ copy("停止", "Stop") }}
        </button>
        <button
          v-else
          type="button"
          class="ai-primary-button ai-send-button"
          :disabled="!maySend"
          @click="send"
        >
          {{
            sending ? copy("准备中…", "Preparing…") : copy("发送 ↑", "Send ↑")
          }}
        </button>
      </div>
      <div v-if="savingTemplate" class="ai-save-template">
        <input
          ref="templateInput"
          v-model="templateName"
          :placeholder="copy('模板名称', 'Template name')"
          :aria-label="copy('模板名称', 'Template name')"
          @keydown.enter.prevent="saveTemplate"
        /><button type="button" @click="saveTemplate">
          {{ copy("保存", "Save") }}</button
        ><button type="button" @click="savingTemplate = false">
          {{ copy("取消", "Cancel") }}
        </button>
        <p v-if="templateError" role="alert">{{ templateError }}</p>
      </div>
      <p
        v-if="!contentLocked && unavailableMention"
        class="ai-composer-error"
        role="alert"
      >
        {{
          copy(
            "引用的节点已不可用，请移除或重新选择。",
            "Remove or reselect the unavailable node.",
          )
        }}
      </p>
      <p v-else-if="sendError" class="ai-composer-error" role="alert">
        {{ aiErrorText(sendError, isChinese) }}
      </p>
    </footer>
  </section>
</template>

<script lang="ts">
import type { AiSelection } from "./workspace";
import {
  reasoningLevels,
  type DraftFormat,
  type ReasoningLevel,
} from "./request";
import type { NodeMention } from "./nodeMentions";
import { aiErrorText, reasoningLabelsFor } from "./uiText";
interface ComposerState {
  text: string;
  modelId: string;
  reasoningLevel: ReasoningLevel | null;
  format: DraftFormat;
  excluded: string[];
  whole: string[];
  mentions: NodeMention[];
  scrollTop: number;
  atBottom: boolean;
}
interface ComposerModelChoice {
  key: string;
  label: string;
  model: import("./request").GenerationModel | null;
  reason: string;
}
const composerStates = new WeakMap<object, Map<string, ComposerState>>();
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
  watch,
} from "vue";
import { useI18n } from "vue-i18n";
import {
  AddIcon,
  ArrowDownIcon,
  ChevronDownIcon,
  CloseIcon,
  TimeIcon,
} from "@/components/icons";
import type { AiWorkspaceTask, createAiWorkspace } from "./workspace";
import AssistantFace from "./AssistantFace.vue";
import AiChatAnswer from "./AiChatAnswer.vue";
import AiUserMessage from "./AiUserMessage.vue";
import { mentionQuery, updateMentions } from "./nodeMentions";
import "./AiSelect.css";
import "./AiWorkspacePane.css";
const props = defineProps<{
  workspace: ReturnType<typeof createAiWorkspace>;
  canGenerate: boolean;
  selectedNodeIds: string[];
  canReturnToEditor?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  "open-settings": [];
  "return-to-editor": [];
  "edit-source": [id: string];
  "locate-source": [id: string];
  "locate-result": [id: string];
}>();
const { locale } = useI18n();
const isChinese = computed(() => locale.value === "zh-CN");
const copy = (zh: string, en: string) => (isChinese.value ? zh : en);
const tasks = computed(() =>
  props.workspace.tasks.value.map((task) => props.workspace.getTask(task.id)!),
);
const active = computed(() => props.workspace.activeTask());
const conversationId = computed(
  () => active.value?.conversationId || active.value?.id || "",
);
const activeConversationId = computed(() => conversationId.value);
const conversationTasks = computed(() =>
  tasks.value.filter(
    (task) => (task.conversationId || task.id) === conversationId.value,
  ),
);
const editingId = ref("");
const today = ref(new Date());
let midnightTimer: ReturnType<typeof setTimeout>;
function refreshDay() {
  const now = new Date();
  today.value = now;
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  midnightTimer = setTimeout(refreshDay, tomorrow.getTime() - now.getTime());
}
const versions = computed(() => {
  const byPrevious = new Map<string, string[]>();
  for (const task of conversationTasks.value) {
    const key = task.previousTurnId ?? task.parentTaskId ?? "";
    const siblings = byPrevious.get(key) ?? [];
    siblings.push(task.id);
    byPrevious.set(key, siblings);
  }
  return byPrevious;
});
function versionsFor(task: AiWorkspaceTask) {
  return versions.value.get(task.previousTurnId ?? task.parentTaskId ?? "")!;
}
function selectVersion(id: string) {
  // Switch the whole continuation, including any follow-ups on that version.
  let latest = id;
  while (versions.value.has(latest)) {
    const replies = versions.value.get(latest)!;
    latest = replies[replies.length - 1]!;
  }
  props.workspace.selectTask(latest);
  editingId.value = "";
}
const turns = computed(() => {
  const path: AiWorkspaceTask[] = [];
  let next = active.value?.id;
  for (
    let index = conversationTasks.value.length - 1;
    index >= 0 && next;
    index--
  ) {
    const task = conversationTasks.value[index]!;
    if (task.id !== next) continue;
    path.push(task);
    next = task.previousTurnId ?? task.parentTaskId;
  }
  return path
    .reverse()
    .filter(
      (task) =>
        task.conversationId &&
        (task.generatedCount > 0 ||
          task.confirmationPending ||
          task.error ||
          ["preparing", "failed", "stopped", "stale"].includes(task.phase)),
    );
});
const conversations = computed(() => {
  const groups = new Map<
    string,
    { id: string; latestId: string; label: string }
  >();
  for (const task of tasks.value) {
    const id = task.conversationId || task.id;
    if (!groups.has(id))
      groups.set(id, {
        id,
        latestId: task.id,
        label:
          !props.canGenerate || task.locked
            ? copy("对话", "Chat") +
              " " +
              (groups.size + 1) +
              copy(" · 已锁定", " · Locked")
            : task.taskText.replace(/\s+/g, " ").slice(0, 32) ||
              copy("新对话", "New chat"),
      });
    else groups.get(id)!.latestId = task.id;
  }
  return [...groups.values()].reverse();
});
const contentLocked = computed(
  () => !props.canGenerate || Boolean(active.value?.locked),
);
const running = computed(() =>
  tasks.value.find(
    (task) => task.phase === "running" || task.confirmationPending,
  ),
);
const parent = computed(() =>
  [...turns.value]
    .reverse()
    .find(
      (task) =>
        !task.locked && task.draft?.canCopyBody && task.phase !== "running",
    ),
);
const contextTurns = computed(() =>
  parent.value ? (parent.value.history?.length || 0) / 2 + 1 : 0,
);
const availableModels = computed(
  () =>
    props.workspace.models.filter(
      (entry) => entry.model,
    ) as ComposerModelChoice[],
);
const reasoningLabels = computed(() => reasoningLabelsFor(isChinese.value));
const selectedModel = computed(() =>
  availableModels.value.find((entry) => entry.key === selectedModelKey.value),
);
const selectorOpen = ref(false);
const selectorPage = ref<"models" | "reasoning">("reasoning");
const modelReasoningMenu = ref<HTMLElement | null>(null);
const modelReasoningPopover = ref<HTMLElement | null>(null);
const reasoningPanel = ref<HTMLElement | null>(null);
const modelSearchText = ref("");
const modelMenuIndex = ref(0);
const modelSearch = ref<HTMLInputElement | null>(null);
const reasoningTrack = ref<HTMLElement | null>(null);
const reasoningKnob = ref<HTMLElement | null>(null);
const visualReasoningPosition = ref(0);
const reasoningHoveredIndex = ref(-1);
const reasoningDragging = ref(false);
const reasoningSpringing = ref(false);
const reducedMotion = ref(false);
let reasoningPointerId: number | null = null;
let reasoningRawPosition = 0;
let reasoningTargetPosition = 0;
let reasoningMotionFrame: number | null = null;
let reasoningReleasePending = false;
let reducedMotionQuery: MediaQueryList | null = null;
let reducedMotionListener: ((event: MediaQueryListEvent) => void) | null = null;
const filteredModels = computed(() => {
  const query = modelSearchText.value.trim().toLocaleLowerCase();
  return availableModels.value.filter(
    (item) =>
      !query ||
      (item.label + " " + (item.model?.model || ""))
        .toLocaleLowerCase()
        .includes(query),
  );
});
const currentReasoningLabel = computed(() =>
  state.value.reasoningLevel
    ? reasoningLabels.value[state.value.reasoningLevel]
    : copy("自动", "Auto"),
);
const reasoningLevelIndex = computed(() =>
  state.value.reasoningLevel
    ? reasoningLevels.indexOf(state.value.reasoningLevel)
    : 0,
);
const contextUsage = ref(props.workspace.contextUsage());
const contextUsageError = ref("");
const contextUsageLabel = computed(() => {
  if (contextUsage.value.state === "unknown")
    return copy("上下文窗口大小未知", "Context window size unknown");
  const percent = String(contextUsage.value.percent) + "%";
  return contextUsage.value.overLimit
    ? copy(
        "预计上下文超出模型窗口：",
        "Estimated context exceeds the model window: ",
      ) + percent
    : copy("预计上下文占用：", "Estimated context usage: ") + percent;
});
function getState() {
  let states = composerStates.get(props.workspace);
  if (!states) {
    states = new Map();
    composerStates.set(props.workspace, states);
  }
  let value = states.get(conversationId.value);
  if (!value) {
    value = reactive({
      text: "",
      modelId: active.value?.modelId || "",
      reasoningLevel: active.value?.reasoningLevel ?? null,
      format: active.value?.format || "markdown",
      excluded: [],
      whole: [],
      mentions: [],
      scrollTop: 0,
      atBottom: true,
    });
    states.set(conversationId.value, value);
  }
  return value;
}
const state = shallowRef(getState());
const draftText = computed({
  get: () => state.value.text,
  set(text: string) {
    const draft = state.value;
    draft.mentions = updateMentions(
      draft.mentions,
      draft.text,
      text,
      composer.value?.selectionStart ?? text.length,
    );
    draft.text = text;
  },
});
const selectedModelKey = computed({
  get() {
    const key = state.value.modelId || props.workspace.defaultModelKey;
    if (!key) return availableModels.value[0]?.key || "";
    return availableModels.value.some((entry) => entry.key === key) ? key : "";
  },
  set(key: string) {
    state.value.modelId = key;
  },
});
const baseSelections = computed<AiSelection[]>(() => {
  const current =
    active.value?.origin === "editor" && active.value.generatedCount === 0
      ? active.value.selections
      : props.selectedNodeIds.map((nodeId) => ({ nodeId }));
  const byId = new Map(
    current.map((selection) => [selection.nodeId, selection]),
  );
  for (const { nodeId } of state.value.mentions) {
    if (!byId.has(nodeId)) byId.set(nodeId, { nodeId });
  }
  return [...byId.values()];
});
const selections = computed(() =>
  baseSelections.value
    .filter((item) => !state.value.excluded.includes(item.nodeId))
    .map((item) =>
      state.value.whole.includes(item.nodeId) ? { nodeId: item.nodeId } : item,
    ),
);
const materials = computed(() =>
  props.workspace.materialInfo(selections.value),
);
let contextEstimateRevision = 0;
let contextEstimateTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => [
    state.value.text,
    selectedModelKey.value,
    selectedModel.value?.model?.contextLimit,
    selectedModel.value?.model?.maxOutputTokens,
    selectedModel.value?.model?.structuredOutput,
    state.value.format,
    state.value.reasoningLevel,
    conversationId.value,
    props.workspace.tasks.value
      .map((task) => {
        const draft = props.workspace.getTask(task.id);
        return (
          task.id + ":" + task.phase + ":" + draft?.draft?.displayText.length
        );
      })
      .join("|"),
    active.value?.generatedCount ?? -1,
    active.value?.parentTaskId || parent.value?.id || "",
    active.value?.focusNodeId || "",
    selections.value
      .map(
        (item) =>
          item.nodeId +
          ":" +
          (item.range?.start ?? "") +
          ":" +
          (item.range?.end ?? ""),
      )
      .join("|"),
    materials.value
      .map((item) => item.nodeId + ":" + item.contentRevision)
      .join("|"),
  ],
  () => {
    const revision = ++contextEstimateRevision;
    if (contextEstimateTimer) clearTimeout(contextEstimateTimer);
    contextUsage.value = {
      state: "unknown",
      used: 0,
      limit: null,
      percent: null,
      overLimit: false,
    };
    contextUsageError.value = "";
    if (!selectedModelKey.value) return;
    const input = {
      text: state.value.text,
      selections: selections.value,
      modelId: selectedModelKey.value,
      format: state.value.format,
      reasoningLevel: state.value.reasoningLevel,
      ...(active.value?.generatedCount === 0 && active.value.parentTaskId
        ? { parentTaskId: active.value.parentTaskId }
        : parent.value
          ? { parentTaskId: parent.value.id }
          : {}),
      ...(active.value?.focusNodeId
        ? { focusNodeId: active.value.focusNodeId }
        : {}),
    };
    contextEstimateTimer = setTimeout(() => {
      void props.workspace
        .estimateContextUsage(input)
        .then((usage) => {
          if (revision === contextEstimateRevision) contextUsage.value = usage;
        })
        .catch((error: unknown) => {
          if (revision === contextEstimateRevision) {
            contextUsageError.value =
              error instanceof Error ? error.message : String(error);
            contextUsage.value = {
              state: "unknown",
              used: 0,
              limit: null,
              percent: null,
              overLimit: false,
            };
          }
        });
    }, 120);
  },
  { immediate: true },
);
const sending = ref(false),
  composing = ref(false),
  sendError = ref(""),
  discardPending = ref(false),
  savingTemplate = ref(false),
  templateName = ref(""),
  templateError = ref("");
const maySend = computed(
  () =>
    !contentLocked.value &&
    !editingId.value &&
    !sending.value &&
    !running.value &&
    Boolean(state.value.text.trim()) &&
    !unavailableMention.value &&
    Boolean(selectedModelKey.value),
);
const composer = ref<HTMLTextAreaElement | null>(null),
  scrollElement = ref<HTMLElement | null>(null),
  inputArea = ref<HTMLElement | null>(null),
  historyMenu = ref<HTMLElement | null>(null);
const unavailableMention = computed(() =>
  state.value.mentions.some(
    ({ nodeId }) =>
      !materials.value.some(
        (material) =>
          material.nodeId === nodeId &&
          material.available &&
          material.hasText &&
          (material.kind === "text" || material.kind === "markdown"),
      ),
  ),
);
const historyOpen = ref(false);
const historyTrigger = ref<HTMLButtonElement | null>(null);
const historyPopover = ref<HTMLElement | null>(null);
const chatOptionsOpen = ref(false);
const chatOptions = ref<HTMLElement | null>(null);
const templateInput = ref<HTMLInputElement | null>(null);
const mentionIndex = ref(0);
const mentionCursor = ref(0);
const mentionDismissed = ref(false);
const slashDismissed = ref(false),
  explicitTemplates = ref(false),
  templateIndex = ref(0);
const templatesOpen = computed(
  () =>
    !contentLocked.value &&
    !composing.value &&
    !mentionOpen.value &&
    (explicitTemplates.value ||
      (!slashDismissed.value && /^\/[^\n]*$/.test(state.value.text))),
);
const filteredTemplates = computed(() => {
  const all = [
    ...props.workspace.builtinTemplates.map((template, index) => ({
      key: "builtin-" + index,
      name: isChinese.value ? template.name : template.en,
      task: isChinese.value ? template.task : template.taskEn,
    })),
    ...props.workspace.personalTemplates.value.map((template, index) => ({
      key: "personal-" + index,
      ...template,
    })),
  ];
  const query = state.value.text.startsWith("/")
    ? state.value.text.slice(1).trim().toLocaleLowerCase()
    : "";
  return query
    ? all.filter((template) =>
        (template.name + " " + template.task)
          .toLocaleLowerCase()
          .includes(query),
      )
    : all;
});
const nodeMention = computed(() => {
  if (contentLocked.value || composing.value || mentionDismissed.value)
    return null;
  return mentionQuery(
    state.value.text,
    mentionCursor.value,
    state.value.mentions,
  );
});
const mentionOpen = computed(() => nodeMention.value !== null);
// Keep graph reads out of ordinary typing and the hidden assistant.
const nodeChoices = computed(() =>
  mentionOpen.value ? props.workspace.nodeChoices() : [],
);
const filteredNodeChoices = computed(() => {
  const query = nodeMention.value?.query;
  if (!query) return nodeChoices.value;
  return nodeChoices.value.filter(
    (node) =>
      node.label.toLocaleLowerCase().includes(query) ||
      node.nodeId.toLocaleLowerCase().includes(query),
  );
});
watch(filteredTemplates, () => {
  templateIndex.value = 0;
});
watch(filteredNodeChoices, () => {
  mentionIndex.value = 0;
});
function onInput() {
  rememberComposerCursor();
  mentionDismissed.value = false;
  slashDismissed.value = false;
  explicitTemplates.value = false;
  resizeComposer();
}
function rememberComposerCursor() {
  const input = composer.value;
  mentionCursor.value =
    input && input.selectionStart === input.selectionEnd
      ? input.selectionStart
      : 0;
}
function replaceRange(start: number, end: number, replacement: string) {
  const draft = state.value;
  const text = draft.text.slice(0, start) + replacement + draft.text.slice(end);
  const cursor = start + replacement.length;
  draft.mentions = updateMentions(draft.mentions, draft.text, text, cursor);
  draft.text = text;
  mentionCursor.value = cursor;
  void nextTick(() => {
    if (draft !== state.value) return;
    resizeComposer();
    composer.value?.focus();
    composer.value?.setSelectionRange(cursor, cursor);
  });
}
function insertNodeMentionPrefix() {
  if (!composer.value || contentLocked.value) return;
  dismissSuggestions();
  const { selectionStart: start, selectionEnd: end } = composer.value;
  const prefix = /[\w.+-]/.test(state.value.text[start - 1] || "") ? " @" : "@";
  replaceRange(start, end, prefix);
  mentionDismissed.value = false;
}
function chooseNodeMention(node: { nodeId: string; label: string }) {
  const match = nodeMention.value;
  if (!match || !props.workspace.sourceAvailable(node.nodeId)) return;
  const token = "@" + node.label;
  const suffix = state.value.text.slice(match.end);
  replaceRange(match.start, match.end, token + (/^\s/.test(suffix) ? "" : " "));
  state.value.mentions.push({
    nodeId: node.nodeId,
    start: match.start,
    end: match.start + token.length,
  });
  state.value.excluded = state.value.excluded.filter(
    (id) => id !== node.nodeId,
  );
  dismissSuggestions();
}
function removeMaterial(nodeId: string) {
  const mentions = state.value.mentions
    .filter((item) => item.nodeId === nodeId)
    .sort((a, b) => b.start - a.start);
  for (const { start, end } of mentions) {
    replaceRange(start, end + Number(state.value.text[end] === " "), "");
  }
  state.value.excluded.push(nodeId);
  dismissSuggestions();
}
function dismissSuggestions() {
  mentionDismissed.value = true;
  explicitTemplates.value = false;
  slashDismissed.value = true;
}
function closeChatOptions() {
  chatOptionsOpen.value = false;
}
function closeComposerSelectors(restoreFocus = false) {
  const wasOpen = selectorOpen.value;
  selectorOpen.value = false;
  if (modelSearchText.value) modelSearchText.value = "";
  if (restoreFocus && wasOpen) {
    void nextTick(() => {
      modelReasoningMenu.value
        ?.querySelector<HTMLButtonElement>(".ai-model-reasoning-trigger")
        ?.focus();
    });
  }
}
watch(modelSearch, (input) => input?.focus({ preventScroll: true }));
watch(reasoningPanel, (panel) => {
  panel
    ?.querySelector<HTMLInputElement>(".ai-reasoning-range")
    ?.focus({ preventScroll: true });
});
function syncReasoningPosition() {
  if (reasoningMotionFrame !== null) cancelAnimationFrame(reasoningMotionFrame);
  reasoningMotionFrame = null;
  reasoningRawPosition = reasoningLevelIndex.value;
  reasoningTargetPosition = reasoningLevelIndex.value;
  reasoningReleasePending = false;
  reasoningSpringing.value = false;
  setVisualReasoningPosition(reasoningLevelIndex.value);
}
function toggleSelector() {
  if (selectorOpen.value) return closeComposerSelectors(true);
  dismissSuggestions();
  closeHistory();
  closeChatOptions();
  selectorPage.value = "reasoning";
  modelSearchText.value = "";
  selectorOpen.value = true;
  syncReasoningPosition();
}
function showModelPage() {
  selectorPage.value = "models";
  modelSearchText.value = "";
  modelMenuIndex.value = Math.max(
    0,
    filteredModels.value.findIndex(
      (item) => item.key === selectedModelKey.value,
    ),
  );
}
function selectComposerModel(key: string) {
  selectedModelKey.value = key;
  selectorPage.value = "reasoning";
  modelSearchText.value = "";
  syncReasoningPosition();
}
function selectorEscape(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  closeComposerSelectors(true);
}
function selectorDocumentKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || !selectorOpen.value) return;
  event.preventDefault();
  event.stopPropagation();
  closeComposerSelectors(true);
}
function modelMenuKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeComposerSelectors(true);
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!filteredModels.value.length) return;
    event.preventDefault();
    const count = filteredModels.value.length;
    modelMenuIndex.value =
      (modelMenuIndex.value + (event.key === "ArrowDown" ? 1 : -1) + count) %
      count;
    void nextTick(() =>
      modelReasoningMenu.value
        ?.querySelectorAll<HTMLButtonElement>("[role=option]")
        [modelMenuIndex.value]?.scrollIntoView({ block: "nearest" }),
    );
    return;
  }
  if (event.key === "Enter" && filteredModels.value.length) {
    event.preventDefault();
    selectComposerModel(filteredModels.value[modelMenuIndex.value]!.key);
  }
}
function setReasoningLevel(level: ReasoningLevel | null) {
  state.value.reasoningLevel = level;
  syncReasoningPosition();
  closeComposerSelectors(true);
}
function setReasoningIndex(eventOrIndex: Event | number, keepOpen = false) {
  const raw =
    typeof eventOrIndex === "number"
      ? eventOrIndex
      : Number((eventOrIndex.target as HTMLInputElement).value);
  const index = Math.max(
    0,
    Math.min(reasoningLevels.length - 1, Math.round(raw)),
  );
  const level = reasoningLevels[index];
  if (level) state.value.reasoningLevel = level;
  const range = reasoningPanel.value?.querySelector<HTMLInputElement>(
    ".ai-reasoning-range",
  );
  if (range) range.value = String(index);
  syncReasoningPosition();
  if (!keepOpen) closeComposerSelectors(true);
}
function setVisualReasoningPosition(position: number) {
  visualReasoningPosition.value = Math.max(
    0,
    Math.min(reasoningLevels.length - 1, position),
  );
}
function reasoningPositionFromPointer(event: PointerEvent) {
  const track = reasoningTrack.value;
  if (!track) return reasoningRawPosition;
  const inset = (reasoningKnob.value?.offsetWidth ?? 30) / 2;
  const usableWidth = Math.max(1, track.clientWidth - inset * 2);
  return Math.max(
    0,
    Math.min(
      reasoningLevels.length - 1,
      ((event.clientX - track.getBoundingClientRect().left - inset) /
        usableWidth) *
        (reasoningLevels.length - 1),
    ),
  );
}
function updateReasoningDragPosition(position: number) {
  reasoningRawPosition = Math.max(
    0,
    Math.min(reasoningLevels.length - 1, position),
  );
  const nearest = Math.round(reasoningRawPosition);
  const level = reasoningLevels[nearest];
  if (level) state.value.reasoningLevel = level;
  const snapDistance = 0.1;
  reasoningTargetPosition =
    Math.abs(reasoningRawPosition - nearest) <= snapDistance
      ? nearest
      : reasoningRawPosition;
  if (reasoningDragging.value)
    setVisualReasoningPosition(reasoningTargetPosition);
  requestReasoningMotion();
}
function startReasoningDrag(event: PointerEvent) {
  if (
    event.button !== 0 ||
    reasoningPointerId !== null ||
    !selectedModelKey.value ||
    contentLocked.value
  )
    return;
  event.preventDefault();
  reasoningPointerId = event.pointerId;
  reasoningDragging.value = true;
  reasoningSpringing.value = false;
  reasoningReleasePending = false;
  reasoningPanel.value
    ?.querySelector<HTMLInputElement>(".ai-reasoning-range")
    ?.focus({ preventScroll: true });
  try {
    reasoningTrack.value?.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic pointer events and older browsers can omit pointer capture support.
  }
  updateReasoningDragPosition(reasoningPositionFromPointer(event));
}
function moveReasoningDrag(event: PointerEvent) {
  if (reasoningDragging.value && event.pointerId === reasoningPointerId) {
    event.preventDefault();
    updateReasoningDragPosition(reasoningPositionFromPointer(event));
    return;
  }
  if (reasoningDragging.value || !reasoningTrack.value) return;
  const position = reasoningPositionFromPointer(event);
  const nearest = Math.round(position);
  const inset = (reasoningKnob.value?.offsetWidth ?? 30) / 2;
  const distance =
    (Math.abs(position - nearest) *
      Math.max(1, reasoningTrack.value.clientWidth - inset * 2)) /
    (reasoningLevels.length - 1);
  reasoningHoveredIndex.value = distance <= 10 ? nearest : -1;
}
function clearReasoningHover() {
  if (!reasoningDragging.value) reasoningHoveredIndex.value = -1;
}
function finishReasoningDrag(event: PointerEvent) {
  if (!reasoningDragging.value || event.pointerId !== reasoningPointerId)
    return;
  updateReasoningDragPosition(reasoningPositionFromPointer(event));
  const index = Math.round(reasoningRawPosition);
  const level = reasoningLevels[index];
  if (level) state.value.reasoningLevel = level;
  const range = reasoningPanel.value?.querySelector<HTMLInputElement>(
    ".ai-reasoning-range",
  );
  if (range) range.value = String(index);
  reasoningPointerId = null;
  reasoningDragging.value = false;
  reasoningHoveredIndex.value = -1;
  reasoningTargetPosition = index;
  reasoningReleasePending = true;
  requestReasoningMotion();
}
function cancelReasoningDrag(event: PointerEvent) {
  if (!reasoningDragging.value || event.pointerId !== reasoningPointerId)
    return;
  reasoningPointerId = null;
  reasoningDragging.value = false;
  reasoningHoveredIndex.value = -1;
  reasoningTargetPosition = Math.round(reasoningRawPosition);
  reasoningReleasePending = false;
  requestReasoningMotion();
}
function requestReasoningMotion() {
  if (reasoningMotionFrame !== null) return;
  const tick = () => {
    const delta = reasoningTargetPosition - visualReasoningPosition.value;
    if (Math.abs(delta) < 0.001) {
      setVisualReasoningPosition(reasoningTargetPosition);
      reasoningMotionFrame = null;
      if (reasoningReleasePending) {
        reasoningReleasePending = false;
        reasoningSpringing.value = !reducedMotion.value;
      }
      return;
    }
    const response = reducedMotion.value
      ? 1
      : reasoningDragging.value
        ? 0.22
        : 0.34;
    setVisualReasoningPosition(
      visualReasoningPosition.value + delta * response,
    );
    reasoningMotionFrame = requestAnimationFrame(tick);
  };
  reasoningMotionFrame = requestAnimationFrame(tick);
}
function reasoningAnimationEnd(event: AnimationEvent) {
  if (
    event.animationName === "ai-reasoning-arrival" &&
    event.target === reasoningKnob.value
  )
    reasoningSpringing.value = false;
}
function reasoningMenuKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeComposerSelectors(true);
    return;
  }
  if (
    event.target instanceof HTMLButtonElement &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")
  ) {
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    setReasoningIndex(
      Math.max(
        0,
        Math.min(reasoningLevels.length - 1, reasoningLevelIndex.value + delta),
      ),
      true,
    );
    return;
  }
  if (
    event.target instanceof HTMLInputElement &&
    event.target.type === "range"
  ) {
    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp"
    ) {
      event.preventDefault();
      const delta =
        event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
      setReasoningIndex(
        Math.max(
          0,
          Math.min(
            reasoningLevels.length - 1,
            reasoningLevelIndex.value + delta,
          ),
        ),
        true,
      );
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setReasoningIndex(
        event.key === "Home" ? 0 : reasoningLevels.length - 1,
        true,
      );
    }
    return;
  }
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    setReasoningIndex(
      Math.max(
        0,
        Math.min(reasoningLevels.length - 1, reasoningLevelIndex.value + delta),
      ),
      true,
    );
  }
}
function toggleChatOptions() {
  dismissSuggestions();
  closeHistory();
  chatOptionsOpen.value = !chatOptionsOpen.value;
}
function optionsEscape(event: KeyboardEvent) {
  if (!chatOptionsOpen.value) return;
  if (
    CSS.supports("selector(:open)") &&
    chatOptions.value?.querySelector("select:open")
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  closeChatOptions();
  chatOptions.value
    ?.querySelector<HTMLButtonElement>(".ai-chat-options-trigger")
    ?.focus();
}
function openTemplateForm() {
  closeChatOptions();
  savingTemplate.value = true;
  void nextTick(() => templateInput.value?.focus());
}
function toggleTemplates() {
  const open = !templatesOpen.value;
  dismissSuggestions();
  closeChatOptions();
  explicitTemplates.value = open;
  void nextTick(() => composer.value?.focus());
}
function applyTemplate(task: string) {
  state.value.text = task;
  state.value.mentions = [];
  dismissSuggestions();
  void nextTick(() => {
    resizeComposer();
    composer.value?.focus();
  });
}
function composerKeydown(event: KeyboardEvent) {
  if (event.isComposing || composing.value || event.keyCode === 229) return;
  if (mentionOpen.value) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      mentionDismissed.value = true;
      return;
    }
    if (
      filteredNodeChoices.value.length &&
      (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      const count = filteredNodeChoices.value.length;
      mentionIndex.value =
        (mentionIndex.value + (event.key === "ArrowDown" ? 1 : -1) + count) %
        count;
      void nextTick(() =>
        document
          .getElementById("ai-node-mention-" + mentionIndex.value)
          ?.scrollIntoView({ block: "nearest" }),
      );
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const node = filteredNodeChoices.value[mentionIndex.value];
      if (node) chooseNodeMention(node);
      return;
    }
  }
  if (templatesOpen.value) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      explicitTemplates.value = false;
      slashDismissed.value = true;
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      templateIndex.value =
        (templateIndex.value +
          (event.key === "ArrowDown" ? 1 : -1) +
          Math.max(1, filteredTemplates.value.length)) %
        Math.max(1, filteredTemplates.value.length);
      void nextTick(() =>
        document
          .getElementById("ai-template-" + templateIndex.value)
          ?.scrollIntoView({ block: "nearest" }),
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const template = filteredTemplates.value[templateIndex.value];
      if (template) applyTemplate(template.task);
      return;
    }
  }
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void send();
  }
}
function resizeComposer() {
  if (composer.value) {
    composer.value.style.height = "auto";
    composer.value.style.height =
      Math.min(140, composer.value.scrollHeight) + "px";
  }
}
function rememberScroll() {
  const element = scrollElement.value;
  if (element) {
    state.value.scrollTop = element.scrollTop;
    state.value.atBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 64;
  }
}
async function scrollToBottom() {
  await nextTick();
  if (scrollElement.value)
    scrollElement.value.scrollTop = scrollElement.value.scrollHeight;
  state.value.atBottom = true;
}
async function resend(id: string, text: string) {
  if (
    id !== editingId.value ||
    !text.trim() ||
    contentLocked.value ||
    sending.value ||
    running.value ||
    !selectedModelKey.value
  )
    return;
  sending.value = true;
  sendError.value = "";
  const draft = state.value;
  draft.atBottom = true;
  try {
    const replacement = await props.workspace.sendMessage({
      text,
      editTaskId: id,
      selections: [],
      modelId: selectedModelKey.value,
      reasoningLevel: draft.reasoningLevel,
    });
    if (!replacement && state.value === draft)
      sendError.value = "invalid-conversation-history";
  } catch (error) {
    sendError.value = error instanceof Error ? error.message : String(error);
  } finally {
    sending.value = false;
  }
}
async function send() {
  if (!maySend.value) return;
  const inputState = state.value,
    text = inputState.text.trim(),
    current = active.value,
    modelId = selectedModelKey.value;
  sending.value = true;
  sendError.value = "";
  dismissSuggestions();
  chatOptionsOpen.value = false;
  const selected = selections.value;
  const pendingTask =
    current && current.generatedCount === 0 && !current.confirmationPending
      ? current
      : undefined;
  try {
    await scrollToBottom();
    const id = await props.workspace.sendMessage({
      text,
      selections: selected,
      taskId: pendingTask?.id,
      parentTaskId: pendingTask ? undefined : parent.value?.id,
      modelId,
      format: inputState.format,
      reasoningLevel: inputState.reasoningLevel,
      origin: pendingTask?.origin || "canvas",
    });
    const task = id ? props.workspace.getTask(id) : null;
    if (
      task?.generatedCount &&
      task.phase === "complete" &&
      (task.draft?.status === "complete" ||
        task.draft?.status === "unsupported-markdown")
    ) {
      clearSentDraft(inputState, text);
    }
  } catch (error) {
    sendError.value = error instanceof Error ? error.message : String(error);
  } finally {
    sending.value = false;
    resizeComposer();
  }
}
function clearSentDraft(draft: ComposerState, text: string) {
  if (draft.text.trim() !== text) return;
  draft.text = "";
  draft.mentions = [];
}
function retry(id: string) {
  const task = props.workspace.getTask(id);
  if (!task) return;
  if (state.value.text.trim() !== task.taskText) {
    state.value.text = task.taskText;
    state.value.mentions = [];
  }
  state.value.excluded = [];
  props.workspace.selectTask(id);
  void nextTick(() => composer.value?.focus());
}
function useWholeSource(id: string) {
  state.value.whole = [...state.value.whole, id];
}
function closeHistory(restoreFocus = false) {
  historyOpen.value = false;
  if (restoreFocus) historyTrigger.value?.focus({ preventScroll: true });
}
function historyItems() {
  return Array.from(
    historyPopover.value?.querySelectorAll<HTMLButtonElement>(
      "button[role]:not(:disabled)",
    ) ?? [],
  );
}
async function toggleHistory() {
  if (historyOpen.value) return closeHistory(true);
  closeChatOptions();
  dismissSuggestions();
  historyOpen.value = true;
  await nextTick();
  const items = historyItems();
  (
    items.find((item) => item.getAttribute("aria-checked") === "true") ||
    items[0]
  )?.focus();
}
function historyKeydown(event: KeyboardEvent) {
  if (!historyOpen.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeHistory(true);
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = historyItems();
  if (!items.length) return;
  event.preventDefault();
  const current = items.findIndex((item) => item === document.activeElement);
  let index = 0;
  if (event.key === "End") index = items.length - 1;
  if (event.key === "ArrowDown") index = (current + 1) % items.length;
  if (event.key === "ArrowUp")
    index = current <= 0 ? items.length - 1 : current - 1;
  items[index]?.focus();
}
function startConversation() {
  composerStates.get(props.workspace)?.delete("");
  props.workspace.selectTask("");
  state.value = getState();
  sendError.value = "";
  historyOpen.value = false;
  void nextTick(() => {
    resizeComposer();
    composer.value?.focus();
  });
}
function selectConversation(id: string) {
  if (id) props.workspace.selectTask(id);
  else startConversation();
  closeHistory(true);
}
function beginDiscardConversation() {
  historyOpen.value = false;
  discardPending.value = true;
}
function discardConversation() {
  const ids = conversationTasks.value.map((task) => task.id);
  for (const id of ids) props.workspace.discard(id);
  discardPending.value = false;
  props.workspace.selectTask("");
  historyOpen.value = false;
}
function saveTemplate() {
  if (
    props.workspace.savePersonalTemplate(templateName.value, state.value.text)
  ) {
    savingTemplate.value = false;
    templateName.value = "";
    templateError.value = "";
  } else
    templateError.value = copy(
      "保存失败，请检查名称与登录状态。",
      "Could not save. Check the name and sign-in state.",
    );
}
function dismissOutside(event: Event) {
  if (!(event.target instanceof Element)) return;
  if (!historyMenu.value?.contains(event.target as Node))
    historyOpen.value = false;
  if (
    !inputArea.value?.contains(event.target) &&
    !event.target.closest(".ai-shortcut")
  )
    dismissSuggestions();
  if (!chatOptions.value?.contains(event.target)) closeChatOptions();
  if (
    !modelReasoningMenu.value?.contains(event.target) &&
    !modelReasoningPopover.value?.contains(event.target)
  )
    closeComposerSelectors();
}
watch(
  [() => props.workspace, conversationId],
  ([workspace, id], [previousWorkspace, previousId]) => {
    // The first send gives the empty chat an id. Keep its draft and bound @ references through preflight.
    const drafts = composerStates.get(workspace);
    if (
      workspace === previousWorkspace &&
      !previousId &&
      id &&
      sending.value &&
      drafts &&
      !drafts.has(id)
    ) {
      drafts.set(id, state.value);
      drafts.delete("");
    }
    state.value = getState();
    editingId.value = "";
    discardPending.value = false;
    chatOptionsOpen.value = false;
    selectorOpen.value = false;
    selectorPage.value = "reasoning";
    mentionCursor.value = 0;
    mentionDismissed.value = true;
    slashDismissed.value = false;
    explicitTemplates.value = false;
    void nextTick(() => {
      if (scrollElement.value)
        scrollElement.value.scrollTop = state.value.scrollTop;
      resizeComposer();
    });
  },
);
watch(
  () => active.value?.id,
  () => {
    editingId.value = "";
  },
);
watch(
  () => props.selectedNodeIds.join("|"),
  () => {
    state.value.excluded = [];
    state.value.whole = [];
  },
);
watch(
  () =>
    turns.value
      .map(
        (task) =>
          task.id + "/" + task.phase + "/" + task.draft?.displayText.length,
      )
      .join("|"),
  () => {
    if (state.value.atBottom) void scrollToBottom();
  },
);
watch(contentLocked, (locked) => {
  if (locked) {
    editingId.value = "";
    closeChatOptions();
    dismissSuggestions();
  }
  if (!locked)
    void nextTick(() => {
      if (scrollElement.value)
        scrollElement.value.scrollTop = state.value.scrollTop;
    });
});
onMounted(() => {
  refreshDay();
  reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  reducedMotion.value = reducedMotionQuery.matches;
  const syncReducedMotion = (event: MediaQueryListEvent) => {
    reducedMotion.value = event.matches;
    if (event.matches) reasoningSpringing.value = false;
  };
  reducedMotionQuery.addEventListener("change", syncReducedMotion);
  reducedMotionListener = syncReducedMotion;
  document.addEventListener("pointerdown", dismissOutside);
  document.addEventListener("focusin", dismissOutside);
  document.addEventListener("keydown", selectorDocumentKeydown, true);
  resizeComposer();
  if (scrollElement.value)
    scrollElement.value.scrollTop = state.value.scrollTop;
});
onBeforeUnmount(() => {
  clearTimeout(midnightTimer);
  contextEstimateRevision++;
  if (contextEstimateTimer) clearTimeout(contextEstimateTimer);
  if (reasoningMotionFrame !== null) cancelAnimationFrame(reasoningMotionFrame);
  if (reducedMotionQuery && reducedMotionListener)
    reducedMotionQuery.removeEventListener("change", reducedMotionListener);
  rememberScroll();
  document.removeEventListener("pointerdown", dismissOutside);
  document.removeEventListener("focusin", dismissOutside);
  document.removeEventListener("keydown", selectorDocumentKeydown, true);
});
</script>
