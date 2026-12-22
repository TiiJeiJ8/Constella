<template>
  <article class="ai-chat-turn" :data-task-id="task.id">
    <slot />
    <section
      class="ai-result-section"
      :aria-label="copy('助手回答', 'Assistant reply')"
    >
      <div class="ai-answer-meta">
        <span>{{
          preview?.request.target.model || copy("助手", "Assistant")
        }}</span>
        <span
          v-if="task.phase === 'running' || task.confirmationPending"
          role="status"
          >{{ copy("正在思考…", "Thinking…") }}</span
        >
        <span v-else-if="outputLimited">{{
          copy("回复达到输出上限", "Reply reached its output limit")
        }}</span>
        <span v-else-if="task.draft?.status === 'incomplete'">{{
          copy("已停止 · 保留部分回答", "Stopped · partial reply kept")
        }}</span>
      </div>
      <p v-if="draftStatus" class="ai-result-status" role="status">
        {{ draftStatus }}
      </p>
      <textarea
        v-if="editing && task.draft?.canCopyBody"
        class="ai-reviewed-body"
        :aria-label="copy('编辑回答', 'Edit reply')"
        :value="body"
        @input="
          workspace.updateReviewedBody(
            task.id,
            ($event.target as HTMLTextAreaElement).value,
          )
        "
      />
      <AiMarkdownReply
        v-else-if="body && task.format === 'markdown' && !task.draft?.formatIssue && !literal"
        :body="body"
        :streaming="task.phase === 'running'"
      />
      <pre v-else-if="body" class="ai-draft-body">{{ body }}</pre>
      <p
        v-else-if="task.phase === 'running' || task.confirmationPending"
        class="ai-hint"
      >
        {{ copy("等待回答…", "Waiting for a reply…") }}
      </p>
      <p v-if="task.error" class="ai-composer-error" role="alert">
        {{ aiErrorText(task.error, isChinese) }}
      </p>
      <p v-if="task.sourceChangedAfterSend" class="ai-warning">
        {{
          copy(
            "来源已变化，本轮依据发送时的材料回答。",
            "Sources changed. This reply uses the sources captured when sent.",
          )
        }}
      </p>
      <details
        v-if="!outputLimited && (task.draft?.formatIssue || task.draft?.reason)"
        class="ai-result-reason"
      >
        <summary>{{ copy("状态详情", "Status details") }}</summary>
        <p class="ai-warning">
          {{ task.draft.formatIssue || task.draft.reason }}
        </p>
      </details>
      <p v-if="task.draft?.transportIncomplete" class="ai-hint">
        {{
          copy(
            "连接收尾不完整，已保留收到的内容。",
            "The connection did not close cleanly. Received content is retained.",
          )
        }}
      </p>
      <div
        v-if="task.phase !== 'running' && !task.confirmationPending"
        class="ai-answer-actions"
      >
        <button
          v-if="task.draft?.canCopyBody"
          type="button"
          @click="copyBody(false)"
        >
          <CopyIcon />{{ copy("复制", "Copy") }}
        </button>
        <button
          v-if="task.draft?.canCopyBody && !task.adoption"
          type="button"
          :aria-pressed="editing"
          @click="editing = !editing"
        >
          {{
            editing ? copy("完成编辑", "Done editing") : copy("编辑", "Edit")
          }}
        </button>
        <button
          v-if="task.draft?.canPreviewAsText"
          type="button"
          :aria-pressed="literal"
          @click="literal = !literal"
        >
          {{ copy("字面 Text 预览", "Literal Text preview") }}
        </button>
        <button
          v-if="canCreate"
          type="button"
          :disabled="!mayAdopt"
          @click="createNode(null)"
        >
          <AddIcon />{{ copy("创建节点", "Create node") }}
        </button>
        <button
          v-if="canCreate && parents.length"
          type="button"
          :aria-expanded="childOpen"
          @click="openChild"
        >
          {{ copy("创建子节点", "Create child") }}
        </button>
        <button
          v-if="
            !task.draft && ['failed', 'stopped', 'stale'].includes(task.phase)
          "
          type="button"
          @click="emit('retry', task.id)"
        >
          {{ copy("重试", "Retry") }}
        </button>
      </div>
      <label
        v-if="canCreate && task.draft?.status === 'incomplete'"
        class="ai-check-label"
        ><input v-model="acceptIncomplete" type="checkbox" />{{
          copy(
            "已审阅并接受这份未完成的正文",
            "I reviewed and accept this incomplete body",
          )
        }}</label
      >
      <div v-if="childOpen && canCreate" class="ai-child-placement">
        <label :for="'ai-parent-' + task.id">{{
          copy("父节点", "Parent node")
        }}</label>
        <span class="ai-select-control">
          <select
            :id="'ai-parent-' + task.id"
            v-model="parentId"
            class="ai-themed-select"
          >
            <option value="">
              {{ copy("选择来源节点", "Choose a source node") }}
            </option>
            <option v-for="id in parents" :key="id" :value="id">
              {{ sourceLabel(id) }}
            </option>
          </select>
          <ChevronDownIcon aria-hidden="true" />
        </span>
        <button
          type="button"
          :disabled="!mayAdopt || !parents.includes(parentId)"
          @click="createNode(parentId)"
        >
          {{ copy("创建子节点", "Create child node") }}
        </button>
      </div>
      <div v-if="task.adoption" class="ai-adoption" role="status">
        <p>{{ adoptionStatus }}</p>
        <div class="ai-answer-actions">
          <button
            v-if="task.adoption.written"
            type="button"
            @click="emit('locate-result', task.adoption.nodeId)"
          >
            {{ copy("定位结果", "Locate result") }}
          </button>
          <button
            v-if="!['confirmed', 'detached'].includes(task.adoption.status)"
            type="button"
            :disabled="task.adoption.status === 'checking'"
            @click="createNode(null)"
          >
            {{ copy("核对已有结果", "Verify existing result") }}
          </button>
          <button
            v-if="!task.adoption.written && task.adoption.status !== 'checking'"
            type="button"
            @click="workspace.resetUnwrittenAdoption(task.id)"
          >
            {{ copy("重新选择位置", "Choose placement again") }}
          </button>
        </div>
      </div>
      <p v-if="clipboardStatus" class="ai-hint" role="status">
        {{ clipboardStatus }}
      </p>
      <details v-if="sources.length" class="ai-answer-sources">
        <summary>{{ copy("来源", "Sources") }} · {{ sources.length }}</summary>
        <ol>
          <li v-for="source in sources" :key="source.nodeId">
            <button
              type="button"
              :disabled="!workspace.sourceAvailable(source.nodeId)"
              @click="emit('locate-source', source.nodeId)"
            >
              {{ sourceLabel(source.nodeId) }}
            </button>
            <span
              >{{
                source.scope === "selection"
                  ? copy("选段", "Passage")
                  : copy("整篇", "Whole source")
              }}{{
                source.viaSummary ? copy(" · 前文", " · earlier turn") : ""
              }}</span
            >
            <button
              v-if="workspace.sourceAvailable(source.nodeId)"
              type="button"
              @click="emit('edit-source', source.nodeId)"
            >
              {{ copy("编辑来源", "Edit source") }}
            </button>
            <span v-else>{{ copy("已不可用", "Unavailable") }}</span>
          </li>
        </ol>
      </details>
      <details class="ai-request-details" v-if="preview">
        <summary>{{ copy("发送详情", "Request details") }}</summary>
        <p class="ai-hint">
          {{
            copy(
              "本轮发送时的材料和完整请求",
              "Materials and full request captured for this turn",
            )
          }}
          · {{ preview.request.byteLength }} B
        </p>
        <p class="ai-hint">
          {{ preview.request.target.url }} · {{ preview.request.target.model }}
        </p>
        <p v-if="preview.request.target.reasoningLevel" class="ai-hint">
          {{ copy("推理强度", "Reasoning effort") }}:
          {{ reasoningLabelsFor(isChinese)[preview.request.target.reasoningLevel] }}
          · API: {{ preview.request.target.reasoningEffort }}
        </p>
        <p class="ai-hint">
          {{
            copy(
              "本地保守估算，非模型分词或计费",
              "Conservative local estimate, not tokenization or billing",
            )
          }}
          · {{ preview.request.usage.input }} +
          {{ preview.request.target.maxOutputTokens }}
        </p>
        <ul
          v-if="preview.collection.excluded.length"
          class="ai-excluded-materials"
        >
          <li
            v-for="source in preview.collection.excluded"
            :key="source.nodeId"
          >
            {{ sourceLabel(source.nodeId) }} ·
            {{
              copy(
                "未发送：材料不可用或暂不支持",
                "Not sent: unavailable or unsupported source",
              )
            }}
          </li>
        </ul>
        <pre>{{ preview.request.body }}</pre>
      </details>
      <details v-if="task.draft?.canCopyRaw" class="ai-raw-message">
        <summary>
          {{ copy("原始模型消息（只读）", "Raw model message (read-only)") }}
        </summary>
        <pre>{{ task.draft.rawText }}</pre>
        <button type="button" @click="copyBody(true)">
          {{ copy("复制原始消息", "Copy raw message") }}
        </button>
      </details>
    </section>
  </article>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { OUTPUT_LIMIT_REASON } from "./draftStream";
import AiMarkdownReply from "./AiMarkdownReply";
import { AddIcon, ChevronDownIcon, CopyIcon } from "@/components/icons";
import type { AiWorkspaceTask, createAiWorkspace } from "./workspace";
import { aiErrorText, reasoningLabelsFor } from "./uiText";
const props = defineProps<{
  workspace: ReturnType<typeof createAiWorkspace>;
  task: AiWorkspaceTask;
}>();
const emit = defineEmits<{
  "edit-source": [id: string];
  "locate-source": [id: string];
  "locate-result": [id: string];
  retry: [id: string];
}>();
const { locale } = useI18n();
const isChinese = computed(() => locale.value === "zh-CN");
const copy = (zh: string, en: string) => (isChinese.value ? zh : en);
const editing = ref(false),
  literal = ref(false),
  childOpen = ref(false),
  parentId = ref(""),
  acceptIncomplete = ref(false),
  clipboardStatus = ref("");
const preview = computed(
  () => props.workspace.sentPreview(props.task.id) || props.task.preview,
);
const body = computed(
  () => props.task.reviewedBody ?? props.task.draft?.displayText ?? "",
);
const outputLimited = computed(
  () => props.task.draft?.reason === OUTPUT_LIMIT_REASON,
);
const draftStatus = computed(() => {
  if (outputLimited.value) {
    return body.value
      ? copy(
          "已保留部分回答。可在模型选项中调高输出上限，或要求更简短的回答。",
          "The partial reply is available below. Increase the output limit in model options or ask for a shorter reply.",
        )
      : copy(
          "上游在返回正文前用完了输出额度。可调高模型的输出上限后重试。",
          "The provider ran out of output tokens before returning text. Increase the model’s output limit and try again.",
        );
  }
  const status = props.task.draft?.status;
  if (!status || status === "streaming" || status === "complete" || (status === "failed" && props.task.error)) return "";
  const labels = {
    incomplete: [
      "生成未完成，已保留收到的正文。",
      "Generation incomplete. Received body is retained.",
    ],
    "format-error": [
      "返回格式不符合要求，请查看原始消息后重试。",
      "The response format is invalid. Inspect the raw message and retry.",
    ],
    "unsupported-markdown": [
      "暂不支持的 Markdown，可复制或使用字面 Text。",
      "Unsupported Markdown. Copy it or use literal Text.",
    ],
    unknown: [
      "无法确认返回结果，请查看原始消息后重试。",
      "The result could not be verified. Inspect the raw message and retry.",
    ],
    failed: [
      "生成失败，请检查连接后重试。",
      "Generation failed. Check the connection and retry.",
    ],
    refused: [
      "模型未提供回答，可调整需求后重试。",
      "The model did not provide an answer. Revise the request and retry.",
    ],
  };
  return labels[status]?.[isChinese.value ? 0 : 1] || "";
});
const parents = computed(() => props.workspace.parentCandidates(props.task.id));
const sources = computed(() => props.workspace.adoptionSources(props.task.id));
const canCreate = computed(
  () =>
    props.workspace.supportsAdoption &&
    !props.task.adoption &&
    props.task.phase !== "running" &&
    Boolean(
      props.task.draft?.eligibleForAdoption ||
        (literal.value && props.task.draft?.canPreviewAsText),
    ),
);
const mayAdopt = computed(
  () =>
    !props.task.locked &&
    Boolean(body.value.trim()) &&
    (props.task.draft?.status !== "incomplete" || acceptIncomplete.value),
);
const adoptionStatus = computed(() => {
  const status = props.task.adoption?.status;
  if (status === "confirmed")
    return copy(
      "节点已创建 · 可在画布中撤销或重做",
      "Node created · undo or redo on the canvas",
    );
  if (status === "detached")
    return copy(
      "节点已创建，来源关系已变化。",
      "Node created. Its source references have changed.",
    );
  if (status === "checking")
    return copy("正在核对服务端结果…", "Verifying the server result…");
  if (status === "changed" || status === "generation-changed")
    return copy(
      "已有结果已变化，草稿保留供对照。",
      "The existing result changed. The draft is retained for comparison.",
    );
  if (status === "failed")
    return copy(
      "尚未创建结果，请处理提示后重试。",
      "No result created. Resolve the error and retry.",
    );
  return copy(
    "写入尚未核实，草稿已保留。请核对已有结果。",
    "The write is not verified. The draft is retained. Verify the existing result.",
  );
});
function sourceLabel(id: string) {
  return props.workspace.materialInfo([{ nodeId: id }])[0]?.label || id;
}
function openChild() {
  childOpen.value = !childOpen.value;
  parentId.value ||= props.workspace.suggestedParent(props.task.id) || "";
}
function createNode(parent: string | null) {
  void props.workspace.adopt(props.task.id, {
    parentId: parent,
    asText: literal.value && props.task.draft?.canPreviewAsText,
    acceptIncomplete: acceptIncomplete.value,
  });
}
async function copyBody(raw: boolean) {
  try {
    await navigator.clipboard.writeText(
      raw ? props.task.draft?.rawText || "" : body.value,
    );
    clipboardStatus.value = copy("已复制", "Copied");
  } catch {
    clipboardStatus.value = copy(
      "复制失败，请选取正文复制。",
      "Copy failed. Select the reply text to copy.",
    );
  }
}
</script>
