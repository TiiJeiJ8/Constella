<template>
  <div class="ai-code-block" :class="{ 'is-wrapped': wrapped }">
    <div class="ai-code-toolbar">
      <span><CodeIcon aria-hidden="true" />{{ displayLanguage }}</span>
      <button
        type="button"
        data-ai-code-action="wrap"
        :title="wrapLabel"
        :aria-label="wrapLabel"
        :aria-pressed="wrapped"
        @click="wrapped = !wrapped"
      >
        <TextformatWrapIcon aria-hidden="true" />
      </button>
      <button
        type="button"
        data-ai-code-action="copy"
        :title="copyLabel"
        :aria-label="copyLabel"
        @click="copyCode"
      >
        <CheckIcon v-if="feedback === 'copied'" aria-hidden="true" />
        <CopyIcon v-else aria-hidden="true" />
      </button>
    </div>
    <pre
      tabindex="0"
    ><code v-if="highlighted" class="hljs" v-html="highlighted" /><code v-else>{{ code }}</code></pre>
    <span
      role="status"
      :class="feedback === 'failed' ? 'ai-code-error' : 'ai-visually-hidden'"
      >{{ feedback ? copyLabel : "" }}</span
    >
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import {
  CodeIcon,
  CopyIcon,
  CheckIcon,
  TextformatWrapIcon,
} from "@/components/icons";

const props = defineProps<{
  code: string;
  language: string;
  streaming: boolean;
}>();
const { locale } = useI18n();
const zh = computed(() => locale.value === "zh-CN");
const wrapped = ref(false);
const feedback = ref<"copied" | "failed" | "">("");
const wrapLabel = computed(() => (zh.value ? "自动换行" : "Wrap lines"));
const copyLabel = computed(() => {
  if (feedback.value === "copied")
    return zh.value ? "代码已复制" : "Code copied";
  if (feedback.value === "failed")
    return zh.value
      ? "复制失败，请手动选择代码"
      : "Copy failed. Select the code manually.";
  return zh.value ? "复制代码" : "Copy code";
});
const language = computed(() =>
  /^[a-z0-9_+#.-]{1,32}$/i.test(props.language) ? props.language : "",
);
const result = computed(() => {
  // Avoid re-detecting a language for every partial token in a live reply.
  if (props.streaming || props.code.length > 50000) return null;
  try {
    if (language.value && hljs.getLanguage(language.value)) {
      return hljs.highlight(props.code, {
        language: language.value,
        ignoreIllegals: true,
      });
    }
    if (props.language) return null;
    const guess = hljs.highlightAuto(props.code, [
      "python",
      "javascript",
      "typescript",
      "java",
      "cpp",
      "css",
      "xml",
      "json",
      "sql",
      "bash",
    ]);
    return guess.relevance >= 3 ? guess : null;
  } catch {
    return null;
  }
});
const displayLanguage = computed(() => {
  const name = language.value || result.value?.language;
  return name
    ? hljs.getLanguage(name)?.name || name
    : zh.value
      ? "代码"
      : "Code";
});
const highlighted = computed(
  () =>
    result.value &&
    DOMPurify.sanitize(result.value.value, {
      ALLOWED_TAGS: ["span"],
      ALLOWED_ATTR: ["class"],
    }),
);
let reset: ReturnType<typeof setTimeout> | undefined;
async function copyCode() {
  try {
    await navigator.clipboard.writeText(props.code);
    feedback.value = "copied";
  } catch {
    feedback.value = "failed";
  }
  clearTimeout(reset);
  reset = setTimeout(() => {
    feedback.value = "";
  }, 2000);
}
onBeforeUnmount(() => clearTimeout(reset));
</script>
