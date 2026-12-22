import { reasoningLevelLabels, type ReasoningLevel } from "./request";

const chineseReasoningLabels: Readonly<Record<ReasoningLevel, string>> = {
  low: "低",
  medium: "中",
  high: "高",
  max: "最高",
};

export function reasoningLabelsFor(chinese: boolean) {
  return chinese ? chineseReasoningLabels : reasoningLevelLabels;
}

export function aiErrorText(message: string, chinese: boolean): string {
  const messages: Record<string, [string, string]> = {
    "invalid-request": [
      "请求无效或过大，请核对模型设置、减少材料或开启新对话。",
      "The request is invalid or too large. Check the model settings, reduce the materials or start a new chat.",
    ],
    "reasoning-effort-rejected": [
      "模型拒绝了当前推理等级。输入和选择已保留；请核对模型文档后重试或切换模型。",
      "The model rejected this reasoning level. Your request and selection are retained. Check the model documentation before retrying, or switch models.",
    ],
    "model-unavailable": [
      "请选择可用模型，可在设置中管理连接和默认模型。",
      "Choose an available model. Manage connections and the default model in settings.",
    ],
    "model-changed": [
      "模型或凭据已变化，请重试。",
      "The model or credentials changed. Please retry.",
    ],
    "source-changed": [
      "来源材料已变化，请核对后重试。",
      "Sources changed. Review them and retry.",
    ],
    "context-limit": [
      "会话和材料超过模型上下文上限，请减少材料、开启新对话或更换模型。",
      "Conversation and materials exceed the context limit. Reduce materials, start a new chat or choose another model.",
    ],
    "permission-unavailable": [
      "当前无法编辑此房间，恢复权限后可继续。",
      "This room cannot currently be edited. Continue when access returns.",
    ],
    "selection-invalid": [
      "选段已失效，请重新选择，或明确改用整篇。",
      "The selected passage is stale. Select it again or choose the whole source.",
    ],
    "task-required": ["请输入需求。", "Enter a request."],
    "Choose at least one supported Text or Markdown source.": [
      "请选择至少一个支持的文字或 Markdown 节点。",
      "Select at least one supported Text or Markdown node.",
    ],
    "parent-unavailable": [
      "父节点已不可用，请重新选择。",
      "The parent is unavailable. Choose again.",
    ],
    "unsupported-markdown": [
      "此正文包含暂不支持的 Markdown，请编辑或改用字面 Text。",
      "This Markdown is not supported. Edit it or use literal Text.",
    ],
    "empty-body": ["正文不能为空。", "The body cannot be empty."],
    "readback-timeout": [
      "服务端核对超时，草稿已保留。请核对已有结果。",
      "Server verification timed out. The draft is retained. Verify the existing result.",
    ],
    "accept-incomplete-required": [
      "请先确认接受未完成的正文。",
      "First confirm that you accept this incomplete body.",
    ],
    "invalid-conversation-history": [
      "会话前文不可用，请开启新对话。",
      "The conversation context is unavailable. Start a new chat.",
    ],
  };
  return messages[message]?.[chinese ? 0 : 1] || message;
}
