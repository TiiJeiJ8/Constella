<template>
  <div v-if="editing" class="ai-message-editor" @keydown.stop="editorKeydown">
    <textarea
      ref="editor"
      v-model="text"
      rows="2"
      :aria-label="copy('修改消息', 'Edit message')"
      :disabled="busy"
      @input="resize"
    />
    <div class="ai-message-editor-actions">
      <button type="button" @click="cancel">
        {{ copy("取消", "Cancel") }}
      </button>
      <button
        type="button"
        class="ai-message-resend"
        :disabled="busy || !canSend || !text.trim()"
        @click="submit"
      >
        {{ copy("发送", "Send") }}
      </button>
    </div>
  </div>
  <div v-else class="ai-user-turn">
    <div class="ai-user-message">{{ task.taskText }}</div>
    <div class="ai-user-actions">
      <template v-if="versions.length > 1">
        <button
          type="button"
          :aria-label="copy('上一版本', 'Previous version')"
          :disabled="busy || versionIndex === 0"
          @click="emit('select-version', versions[versionIndex - 1]!)"
        >
          <ChevronLeftIcon />
        </button>
        <span>{{ versionIndex + 1 }}/{{ versions.length }}</span>
        <button
          type="button"
          :aria-label="copy('下一版本', 'Next version')"
          :disabled="busy || versionIndex === versions.length - 1"
          @click="emit('select-version', versions[versionIndex + 1]!)"
        >
          <ChevronLeftIcon class="ai-version-next" />
        </button>
      </template>
      <time
        v-if="sent"
        :datetime="sent.toISOString()"
        :title="sent.toLocaleString(locale)"
        >{{ timeLabel }}</time
      >
      <button
        type="button"
        class="ai-copy-message"
        :title="copyLabel"
        :aria-label="copyLabel"
        @click="copyMessage"
      >
        <CheckIcon v-if="copied" />
        <CopyIcon v-else />
      </button>
      <button
        ref="editButton"
        type="button"
        class="ai-edit-message"
        :title="copy('修改消息', 'Edit message')"
        :aria-label="copy('修改消息', 'Edit message')"
        :disabled="busy || task.locked"
        @click="startEdit"
      >
        <EditIcon />
      </button>
    </div>
    <span v-if="copyFailed" class="ai-hint" role="status">{{
      copy(
        "复制失败，请选取消息复制。",
        "Copy failed. Select the message to copy it.",
      )
    }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
  CheckIcon,
  ChevronLeftIcon,
  CopyIcon,
  EditIcon,
} from "@/components/icons";
import type { AiWorkspaceTask } from "./workspace";

const props = defineProps<{
  task: AiWorkspaceTask;
  today: Date;
  versions: string[];
  editing: boolean;
  busy: boolean;
  canSend: boolean;
}>();
const emit = defineEmits<{
  edit: [];
  cancel: [];
  send: [text: string];
  "select-version": [id: string];
}>();
const { locale, t } = useI18n();
const copy = (zh: string, en: string) => (locale.value === "zh-CN" ? zh : en);
const versionIndex = computed(() => props.versions.indexOf(props.task.id));
const sent = computed(() =>
  props.task.sentAt ? new Date(props.task.sentAt) : null,
);
function calendarDay(date: Date) {
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
  );
}
const timeLabel = computed(() => {
  const date = sent.value;
  if (!date) return "";
  const days = calendarDay(props.today) - calendarDay(date);
  if (days === 1 && locale.value !== "zh-CN") return "1 day ago";
  if (days > 0) return t("recent.daysAgo", { n: days });
  return date.toTimeString().slice(0, 5);
});
const copied = ref(false);
const copyFailed = ref(false);
const copyLabel = computed(() =>
  copied.value ? copy("已复制", "Copied") : copy("复制消息", "Copy message"),
);
let feedbackTimer: ReturnType<typeof setTimeout>;
async function copyMessage() {
  clearTimeout(feedbackTimer);
  try {
    await navigator.clipboard.writeText(props.task.taskText);
    copied.value = true;
    copyFailed.value = false;
  } catch {
    copied.value = false;
    copyFailed.value = true;
  }
  feedbackTimer = setTimeout(() => {
    copied.value = copyFailed.value = false;
  }, 1800);
}
onBeforeUnmount(() => clearTimeout(feedbackTimer));

const editor = ref<HTMLTextAreaElement | null>(null);
const editButton = ref<HTMLButtonElement | null>(null);
const text = ref("");
function resize() {
  const input = editor.value;
  if (!input) return;
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
}
async function startEdit() {
  text.value = props.task.taskText;
  emit("edit");
  await nextTick();
  resize();
  editor.value?.focus();
  editor.value?.setSelectionRange(text.value.length, text.value.length);
}
async function cancel() {
  emit("cancel");
  await nextTick();
  editButton.value?.focus({ preventScroll: true });
}
function submit() {
  if (!props.busy && props.canSend && text.value.trim())
    emit("send", text.value.trim());
}
function editorKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Escape") {
    event.preventDefault();
    void cancel();
  } else if (
    event.target === editor.value &&
    event.key === "Enter" &&
    !event.shiftKey
  ) {
    event.preventDefault();
    submit();
  }
}
</script>
