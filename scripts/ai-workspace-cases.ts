import { createApp, nextTick } from "vue";
import * as Y from "yjs";
import VueKonva from "vue-konva";
import CanvasView from "../src/views/CanvasView.vue";
import { i18n } from "../src/locales";
import { pluginRegistry } from "../src/plugins";
import { blankPlugin } from "../src/plugins/blank";
import { textPlugin } from "../src/plugins/text";
import { markdownPlugin } from "../src/plugins/markdown";
import { configureBuiltinAiAdapters } from "../src/plugins/aiRegistry";
import { clearAiSessionTemplates } from "../src/features/ai/templates";
import { aiRoomTasks } from "../src/features/ai/roomTasksRuntime";
import { useYjsChat } from "../src/composables/useYjsChat";
import {
  fixtureRooms,
  useCanvasRoom as useFixtureRoom,
} from "./validate-hover-preview-view-room";
import type { AiChatTransport } from "../src/features/ai/workspace";
import type { PreparedGeneration } from "../src/features/ai/request";
import {
  assistantEnabled,
  setAssistantEnabled,
} from "../src/features/ai/preferences";
import "../src/style.css";

export const scenarios = [
  "canvas-entry",
  "canvas-empty-presentation",
  "canvas-node-mention",
  "canvas-mention-boundaries",
  "canvas-code-block-actions",
  "canvas-chat-options-layer",
  "canvas-source-edit",
  "canvas-room-task-open-ack",
  "canvas-room-chat-no-history-bubble",
  "canvas-latest-button",
  "canvas-output-limit",
  "canvas-reasoning-composer",
  "canvas-model-reasoning-selector",
  "canvas-direct-send-no-selection",
  "canvas-direct-send",
  "canvas-source-race",
  "canvas-template-scope",
  "text-editor-workspace",
  "markdown-editor-workspace",
  "canvas-instruction-focus",
  "canvas-stop-preflight",
  "canvas-stop-stream",
  "canvas-permission-lock",
  "canvas-bare-response",
  "canvas-empty-response",
  "canvas-stream-disconnect",
  "canvas-stream-service-error",
  "canvas-stop-malformed",
  "canvas-finish-unknown",
  "canvas-finish-conflict",
  "canvas-markdown-literal",
  "canvas-markdown-partial",
  "text-shared-conversation",
  "text-selection-stale",
  "canvas-menu-multiple",
  "graph-menu-multiple",
  "canvas-followup",
  "canvas-user-message-edit",
  "canvas-template-keyboard",
  "canvas-assistant-toggle",
  "canvas-answer-edit",
];

let surfaceSession: Awaited<ReturnType<typeof mount>> | null = null;
let surfaceWrites = 0;
export async function prepareSurfaceCase() {
  surfaceSession = await mount();
  for (const id of ["first", "second", "markdown", "external"])
    surfaceSession.room.nodes.updateNode(id, {
      fill: "#475d87",
      stroke: "#7186ac",
    });
  await surfaceSession.select(["first", "second"]);
  surfaceWrites = surfaceSession.graphWrites();
}
export async function prepareComposerCase() {
  const reply = [
    "### 冒泡排序",
    "一次遍历比较相邻元素，把较大的值移到右边。",
    "",
    "- **交换条件**：左侧元素大于右侧元素。",
    "- **提前结束**：整轮遍历都没有发生交换。",
    "",
    "~~~python",
    "def bubble_sort(values):",
    "    for end in range(len(values) - 1, 0, -1):",
    "        swapped = False",
    "        for i in range(end):",
    "            if values[i] > values[i + 1]:",
    "                values[i], values[i + 1] = values[i + 1], values[i]",
    "                swapped = True",
    "        if not swapped:",
    "            break",
    "    return values",
    "~~~",
  ].join("\n");
  surfaceSession = await mount({
    documents: {
      first: "排序示例\n请核对冒泡排序的实现。",
      second: "测试数据\n包含正数、负数和重复值。",
      markdown: "# 性能记录\n\n对比不同实现的运行时间。",
    },
    stream: async function* () {
      yield chunk(JSON.stringify({ body: reply }), "stop");
      yield new TextEncoder().encode("data: [DONE]\n\n");
    },
  });
  surfaceWrites = surfaceSession.graphWrites();
}
export function surfaceSnapshot() {
  return {
    requests: surfaceSession?.requests.length,
    graphWrites: (surfaceSession?.graphWrites() || 0) - surfaceWrites,
    errors: surfaceSession?.renderingErrors,
  };
}
export async function surfaceShapes() {
  assert(surfaceSession, "Expected surface fixture");
  surfaceSession.room.nodes.updateNode("first", { shape: "ellipse" });
  surfaceSession.room.nodes.updateNode("second", { shape: "diamond" });
  surfaceSession.room.nodes.updateNode("markdown", { rotation: 12 });
  surfaceWrites = surfaceSession.graphWrites();
  await settle();
}
export async function surfaceGroupedSelection() {
  assert(surfaceSession, "Expected surface fixture");
  const rows = [
    ["first", "second", "top-right"],
    ["markdown", "bottom-middle", "external"],
  ];
  rows.forEach((row, y) =>
    row.forEach((id, x) => {
      const position = {
        x: 150 + x * 250,
        y: 150 + y * 165,
        width: 215,
        height: 135,
      };
      if (id === "top-right" || id === "bottom-middle") {
        surfaceSession!.room.nodes.createNode({
          id,
          ...position,
          content: { kind: "text", data: "合成卡片 " + id },
          fill: "#475d87",
          stroke: "#7186ac",
        });
      } else surfaceSession!.room.nodes.updateNode(id, position);
    }),
  );
  await settle();
  await surfaceSession.select(rows.flat().slice(1));
  surfaceWrites = surfaceSession.graphWrites();
}
export function surfaceRequests() {
  return surfaceSession?.requests.map((item) => item.request) || [];
}
export async function prepareSurfaceEditor(
  kind: "text" | "markdown",
  selectPassage = true,
) {
  assert(surfaceSession, "Surface fixture must be mounted");
  await surfaceSession.open(kind === "text" ? "first" : "markdown");
  await waitFor(
    () =>
      document.querySelector(
        kind === "text"
          ? ".text-next-ai-ask"
          : ".md-next-ai-ask:not(:disabled)",
      ),
    "source editor ready",
  );
  if (!selectPassage) return;
  if (kind === "text") {
    const textarea = document.querySelector<HTMLTextAreaElement>(
      ".text-next-textarea",
    )!;
    textarea.focus();
    textarea.setSelectionRange(11, 15, "backward");
    textarea.dispatchEvent(new Event("select", { bubbles: true }));
    await settle();
  } else await selectMarkdownText("Alpha beta gamma", 10, 6);
}
export async function closeSurfaceCase() {
  await surfaceSession?.close();
  surfaceSession = null;
}

interface FixtureConfiguration {
  checks: number;
  chat?: { live: boolean };
  check?: (
    room: any,
    count: number,
  ) => boolean | void | Promise<boolean | void>;
}

let configuration: FixtureConfiguration | null = null;

export function useCanvasRoom(options: any) {
  const room = useFixtureRoom(options);
  const current = configuration;
  Object.assign(room.awareness, {
    updateViewMode() {},
    updateHoveredNode() {},
  });
  room.refreshRoomPermissions = async () => {
    if (current)
      return (await current.check?.(room, ++current.checks)) !== false;
    return true;
  };
  if (current?.chat) {
    const fixture = current.chat;
    const chat = useYjsChat({
      getDoc: () => room.doc,
      userId: "fixture-local",
      userName: "本地成员",
      isLive: () => fixture.live,
      onNewMessage: (message) =>
        options.bubbleContainerRef.value?.addBubble?.(message),
    });
    room.chatMessages = chat.messages;
    room.unreadCount = chat.unreadCount;
    room.handleSendMessage = chat.sendMessage;
  }
  return room;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

async function settle() {
  await nextTick();
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
}

async function waitFor(check: () => unknown, label: string) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw Error("AI workspace timeout: " + label);
}

function revealControl(element: Element): void {
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  )
    if (parent instanceof HTMLDetailsElement) parent.open = true;
}
function button(text: string, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) =>
      item.textContent?.trim() === text ||
      item.getAttribute("aria-label") === text,
  );
  assert(found, "Expected visible button: " + text);
  revealControl(found);
  return found;
}

function pane(): HTMLElement {
  const found = [
    ...document.querySelectorAll<HTMLElement>(".ai-workspace-pane"),
  ].find(
    (item) =>
      item.getBoundingClientRect().width > 0 &&
      getComputedStyle(item).visibility !== "hidden",
  );
  assert(found, "The formal CanvasView must render the real AI workspace pane");
  return found;
}

function taskIdentity(): string {
  const id = pane().dataset.activeTaskId;
  assert(id, "The workspace must identify the active task");
  return id;
}

function previewBody(): string {
  const details = pane().querySelector(".ai-request-details");
  const body = details?.querySelectorAll("pre");
  const content = body?.[body.length - 1]?.textContent;
  assert(
    content,
    "The complete request body must be visible as read-only text",
  );
  return JSON.stringify(JSON.parse(content));
}

async function beginCanvasTask(
  session: Awaited<ReturnType<typeof mount>>,
  ids: string[],
) {
  await session.select(ids);
  const tab = document.querySelector<HTMLButtonElement>(
    ".canvas-assistant-orb",
  );
  assert(tab, "Formal CanvasView must offer the AI panel tab");
  tab.click();
  await waitFor(
    () =>
      document
        .querySelector(".canvas-assistant")
        ?.getAttribute("data-motion-state") === "open",
    "assistant surface open",
  );
  await waitFor(
    () => document.querySelector(".ai-instruction"),
    "chat composer",
  );
}

async function readyPreview() {
  await waitFor(() => {
    return pane().querySelector(".ai-request-details");
  }, "sent request details");
  return JSON.parse(previewBody());
}

function changeValue(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  element.value = value;
  element.dispatchEvent(
    new Event(element instanceof HTMLSelectElement ? "change" : "input", {
      bubbles: true,
    }),
  );
}

function templateContext(request: any): string {
  const input = JSON.parse(request.messages[1].content);
  return JSON.stringify({
    materials: input.materials,
    relations: input.relations,
    focusRef: input.focusRef,
    format: input.format,
    model: request.model,
    output: request.max_tokens,
  });
}

async function selectMarkdownText(text: string, start: number, end: number) {
  const editor = document.querySelector<HTMLElement>(".md-next-editor");
  assert(
    editor,
    "The actual centered Markdown editor and Muya content surface must mount",
  );
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) nodes.push(node as Text);
  const fullText = nodes.map((item) => item.textContent || "").join("");
  const textStart = fullText.indexOf(text);
  if (textStart < 0)
    throw Error("Expected visible Muya text; found: " + fullText.slice(0, 180));
  function locate(offset: number): [Text, number] {
    let remaining = offset;
    for (const textNode of nodes) {
      const length = textNode.textContent?.length || 0;
      if (remaining <= length) return [textNode, remaining];
      remaining -= length;
    }
    const last = nodes[nodes.length - 1];
    assert(last, "Muya must expose visible text nodes");
    return [last, last.textContent?.length || 0];
  }
  const [anchor, anchorOffset] = locate(textStart + start);
  const [head, headOffset] = locate(textStart + end);
  const selection = window.getSelection()!;
  selection.setBaseAndExtent(anchor, anchorOffset, head, headOffset);
  document.dispatchEvent(new Event("selectionchange"));
  await settle();
}

function chunk(content: string, reason: string | null = null): Uint8Array {
  return new TextEncoder().encode(
    "data: " +
      JSON.stringify({
        choices: [{ index: 0, delta: { content }, finish_reason: reason }],
      }) +
      "\n\n",
  );
}

function delayedTransport() {
  let release: (() => void) | undefined;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release: () => release?.(),
    async *stream() {
      yield chunk('{"body":"已收到首段');
      await delayed;
      yield chunk('，迟到尾段"}', "stop");
      yield new TextEncoder().encode("data: [DONE]\n\n");
    },
  };
}

async function mount(
  options: {
    check?: FixtureConfiguration["check"];
    documents?: Record<string, string>;
    chat?: FixtureConfiguration["chat"];
    stream?: AiChatTransport["stream"];
  } = {},
) {
  clearAiSessionTemplates();
  localStorage.clear();
  setAssistantEnabled(true);
  sessionStorage.clear();
  localStorage.setItem("user_id", "ai-fixture-user");
  localStorage.setItem("serverUrl", "https://ai-fixture.invalid");
  localStorage.setItem(
    "settings",
    JSON.stringify({
      language: "zh-CN",
      theme: "light",
      avatar:
        "data:image/svg+xml," +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="#667eea"/></svg>',
        ),
    }),
  );
  i18n.global.locale.value = "zh-CN";
  pluginRegistry.clear();
  for (const plugin of [blankPlugin, textPlugin, markdownPlugin])
    pluginRegistry.register(plugin);
  pluginRegistry.setBuiltinKinds(["blank", "text", "markdown"]);
  pluginRegistry.setFallback(blankPlugin);
  configureBuiltinAiAdapters([
    { kind: "text", load: () => import("../src/plugins/text/ai") },
    { kind: "markdown", load: () => import("../src/plugins/markdown/ai") },
  ]);
  configuration = { checks: 0, check: options.check, chat: options.chat };
  const requests: { request: PreparedGeneration; signal: AbortSignal }[] = [];
  const transport: AiChatTransport = {
    async *stream(request, signal) {
      requests.push({ request: JSON.parse(JSON.stringify(request)), signal });
      if (options.stream) {
        yield* options.stream(request, signal);
        return;
      }
      const message = chunk(
        JSON.stringify({ body: "已整理合成材料。" }),
        "stop",
      );
      for (let offset = 0; offset < message.length; offset += 7)
        yield message.slice(offset, offset + 7);
      yield new TextEncoder().encode("data: [DONE]\n\n");
    },
  };
  const roomId = "ai-workspace-fixture";
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0";
  document.body.append(host);
  const app = createApp(CanvasView, { roomId })
    .use(i18n)
    .use(VueKonva)
    .provide("ai-chat-transport", transport);
  const renderingErrors: string[] = [];
  app.config.errorHandler = (error) => renderingErrors.push(String(error));
  const view = app.mount(host);
  const room = fixtureRooms.get(roomId);
  assert(
    room,
    "Formal CanvasView must create the synthetic Yjs room through the room seam",
  );
  const edgeId = "release-relation";
  room.doc.transact(() => {
    for (const [id, kind, data, x, y] of [
      ["first", "text", "周五发布。Alpha beta gamma", 130, 180],
      ["second", "text", "断网恢复尚未验证。", 470, 180],
      [
        "markdown",
        "markdown",
        "# 进展\n\nAlpha beta gamma\n\n请看[验收清单](https://example.invalid/hidden?synthetic=1)。\n",
        130,
        410,
      ],
      [
        "external",
        "notice-card",
        "Synthetic external plugin content stays local.",
        470,
        410,
      ],
    ] as const) {
      room.nodes.createNode({
        id,
        x,
        y,
        width: 260,
        height: 155,
        fill: "#f4f5fa",
        stroke: "#aab3ce",
        content: {
          kind,
          data: options.documents?.[id] ?? data,
          displayMode: "full",
          metadata: { fixture: true },
        },
      });
    }
    room.edges.createEdge({
      id: edgeId,
      sourceId: "first",
      targetId: "second",
      label: "上线前必须通过",
      type: "straight",
      color: "#667eea",
      strokeWidth: 2,
      startArrow: "none",
      endArrow: "arrow",
      relationKind: "parent-child",
    });
  });
  await settle();
  assert(
    renderingErrors.length === 0,
    "CanvasView must mount without rendering errors: " +
      renderingErrors.join("; "),
  );
  const graph = () =>
    JSON.stringify({
      nodes: room.doc.getMap("nodes").toJSON(),
      edges: room.doc.getMap("edges").toJSON(),
    });
  const seededGraph = graph();
  const graphTransactions = new Set<unknown>();
  const recordGraphTransaction = (_events: unknown, transaction: unknown) =>
    graphTransactions.add(transaction);
  room.doc.getMap("nodes").observeDeep(recordGraphTransaction);
  room.doc.getMap("edges").observeDeep(recordGraphTransaction);
  function fire(nodeId: string, type: string, shiftKey = false) {
    const stage = (view.$refs.canvasStageRef as any)?.getStage();
    const node = stage?.findOne(
      (item: any) => item.getAttr("nodeId") === nodeId,
    );
    assert(node, "Expected a visible formal canvas node: " + nodeId);
    node.fire(type, { evt: new MouseEvent(type, { button: 0, shiftKey }) });
  }
  return {
    room,
    requests,
    edgeId,
    graph,
    seededGraph,
    renderingErrors,
    stage: () => (view.$refs.canvasStageRef as any)?.getStage(),
    graphWrites: () => graphTransactions.size,
    async select(ids: string[]) {
      ids.forEach((id, index) => fire(id, "click", index > 0));
      await settle();
    },
    async open(nodeId: string) {
      for (const type of ["click", "click", "dblclick"]) fire(nodeId, type);
      await settle();
    },
    async context(nodeId: string) {
      const stage = (view.$refs.canvasStageRef as any)?.getStage();
      const node = stage?.findOne(
        (item: any) => item.getAttr("nodeId") === nodeId,
      );
      assert(node, "Expected the real context-menu node");
      node.fire("contextmenu", {
        evt: new MouseEvent("contextmenu", {
          button: 2,
          clientX: 370,
          clientY: 220,
        }),
      });
      await settle();
    },
    async close() {
      app.unmount();
      host.remove();
      configureBuiltinAiAdapters([]);
      pluginRegistry.clear();
      configuration = null;
      await settle();
      assert(
        renderingErrors.length === 0,
        "Canvas and editors must have no rendering errors: " +
          renderingErrors.join("; "),
      );
    },
  };
}

let instructionSession: Awaited<ReturnType<typeof mount>> | null = null;
export async function prepareInstructionCase() {
  instructionSession = await mount();
  await beginCanvasTask(instructionSession, ["first", "second"]);
}
export function instructionSnapshot() {
  return {
    focused:
      document.activeElement === document.querySelector(".ai-instruction"),
    value:
      document.querySelector<HTMLTextAreaElement>(".ai-instruction")?.value,
    requests: instructionSession?.requests.length,
    writes: instructionSession?.graphWrites(),
  };
}
export async function closeInstructionCase() {
  await instructionSession?.close();
  instructionSession = null;
}

let graphSession: Awaited<ReturnType<typeof mount>> | null = null;
export async function prepareGraphCase() {
  graphSession = await mount();
  button("图谱").click();
  await waitFor(
    () => document.querySelector('.cmindmap__node[data-node-id="second"]'),
    "actual graph-mode nodes",
  );
}
export async function finishGraphCase() {
  assert(graphSession, "The graph-mode fixture must remain active");
  assert(
    document.querySelectorAll(".cmindmap__node.is-selected").length === 3,
    "Graph mode must retain the shift-selected nodes before its context menu",
  );
  button("使用 AI 生成", document.querySelector(".ct-context-menu")!).click();
  await waitFor(
    () =>
      document
        .querySelector(".canvas-assistant")
        ?.getAttribute("data-motion-state") === "open",
    "Graph menu opens assistant",
  );
  await waitFor(
    () => document.querySelector(".ai-material-chip"),
    "AI composer from Graph node menu",
  );
  assert(
    pane().querySelectorAll(".ai-material-chip").length === 3 &&
      graphSession.requests.length === 0,
    "Opening Graph AI must retain three selected nodes without sending",
  );
  await send("整理图谱材料");
  const input = JSON.parse((await readyPreview()).messages[1].content);
  assert(
    pane().querySelectorAll(".ai-material-card").length === 3 &&
      input.materials.length === 2,
    "Graph context generation must retain all selected sources and exclude unsupported material",
  );
  assert(
    input.relations.length === 1 &&
      input.relations[0].label === "上线前必须通过",
    "Graph mode must use actual stored relation direction and label",
  );
  assert(
    graphSession.requests.length === 1 && graphSession.graphWrites() === 0,
    "Graph direct send must generate once and not mutate the graph",
  );
  graphSession.room.roomCapabilities.value = {
    ...graphSession.room.roomCapabilities.value,
    can_edit: false,
  };
  graphSession.room.yjs.writeEnabled.value = false;
  await settle();
}
export async function completeGraphCase() {
  assert(
    !document
      .querySelector(".ct-context-menu")
      ?.textContent?.includes("使用 AI 生成"),
    "Graph read-only context menus must not offer generation",
  );
  return {
    scenario: "graph-menu-multiple",
    passed: true,
    realCdpInput: true,
    actualGraphMode: true,
    selectedSources: 3,
    includedMaterials: 2,
    readonlyActionHidden: true,
    generationRequests: 1,
    graphWrites: 0,
  };
}
export async function closeGraphCase() {
  await graphSession?.close();
  graphSession = null;
}

interface ResultCase {
  fragments: { content: string; finish?: string }[];
  done?: boolean;
  serviceError?: boolean;
  statusText: string;
  body?: string;
  copyBody?: boolean;
  copyRaw?: boolean;
  textPreview?: string;
  transportIncomplete?: boolean;
}
const resultCases: Record<string, ResultCase> = {
  "canvas-bare-response": {
    fragments: [{ content: "OK", finish: "stop" }],
    done: true,
    statusText: "",
    body: "OK",
    copyBody: true,
  },
  "canvas-empty-response": {
    fragments: [{ content: "", finish: "stop" }],
    done: true,
    statusText: "返回格式不符合要求",
  },
  "canvas-output-limit": {
    fragments: [{ content: '{"body":"已保留的合成回答', finish: "length" }],
    done: true,
    statusText: "已保留部分回答",
    body: "已保留的合成回答",
    copyBody: true,
  },
  "canvas-stream-disconnect": {
    fragments: [{ content: '{"body":"保留有效前缀' }],
    statusText: "生成未完成",
    body: "保留有效前缀",
    copyBody: true,
    transportIncomplete: true,
  },
  "canvas-stream-service-error": {
    fragments: [{ content: '{"body":"保留服务故障前的文字' }],
    serviceError: true,
    statusText: "生成未完成",
    body: "保留服务故障前的文字",
    copyBody: true,
    transportIncomplete: true,
  },
  "canvas-stop-malformed": {
    fragments: [{ content: '{"body":"不完整对象', finish: "stop" }],
    statusText: "返回格式不符合要求",
    copyRaw: true,
    transportIncomplete: true,
  },
  "canvas-finish-unknown": {
    fragments: [{ content: '{"body":"无法确认的文字"}', finish: "mystery" }],
    done: true,
    statusText: "无法确认返回结果",
  },
  "canvas-finish-conflict": {
    fragments: [
      { content: '{"body":"冲突的结束状态"}', finish: "stop" },
      { content: "", finish: "length" },
    ],
    done: true,
    statusText: "无法确认返回结果",
  },
  "canvas-markdown-literal": {
    fragments: [
      {
        content: '{"body":"![合成图](https://example.invalid/blocked.png)"}',
        finish: "stop",
      },
    ],
    done: true,
    statusText: "暂不支持的 Markdown",
    body: "![合成图](https://example.invalid/blocked.png)",
    copyBody: true,
    textPreview: "![合成图](https://example.invalid/blocked.png)",
  },
  "canvas-markdown-partial": {
    fragments: [
      { content: '{"body":"![合成图](https://example.invalid/blocked.png)' },
    ],
    statusText: "生成未完成",
    body: "![合成图](https://example.invalid/blocked.png)",
    copyBody: true,
    transportIncomplete: true,
  },
};

async function send(text = "整理这些材料") {
  changeValue(
    pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!,
    text,
  );
  await settle();
  const target = pane().querySelector<HTMLButtonElement>(".ai-send-button")!;
  assert(target && !target.disabled, "The composer must offer direct sending");
  target.click();
  target.click();
  await settle();
}
async function editorEntry(
  session: Awaited<ReturnType<typeof mount>>,
  kind: "text" | "markdown",
) {
  await session.open(kind === "text" ? "first" : "markdown");
  await waitFor(
    () =>
      document.querySelector(
        kind === "text"
          ? ".text-next-ai-ask"
          : ".md-next-ai-ask:not(:disabled)",
      ),
    kind + " editor ready",
  );
  if (kind === "text") {
    const input = document.querySelector<HTMLTextAreaElement>(
      ".text-next-textarea",
    )!;
    input.focus();
    input.setSelectionRange(11, 15, "backward");
    input.dispatchEvent(new Event("select", { bubbles: true }));
    await settle();
  } else await selectMarkdownText("Alpha beta gamma", 6, 10);
  const askButton = document.querySelector<HTMLButtonElement>(
    kind === "text" ? ".text-next-ai-ask" : ".md-next-ai-ask",
  )!;
  const face = askButton.querySelector<HTMLElement>(".assistant-face");
  assert(face, kind + " Ask assistant uses the animated assistant face");
  assert(
    getComputedStyle(face).width === "21px" &&
      getComputedStyle(face).height === "21px",
    kind + " assistant face stays compact beside the editor toolbar label",
  );
  document
    .querySelector<HTMLButtonElement>(
      kind === "text" ? ".text-next-ai-ask" : ".md-next-ai-ask",
    )!
    .dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
  await waitFor(
    () =>
      document
        .querySelector(".canvas-assistant")
        ?.getAttribute("data-motion-state") === "open",
    "editor companion",
  );
}
export async function run(scenario: string) {
  if (scenario === "canvas-reasoning-composer") {
    const session = await mount();
    try {
      await beginCanvasTask(session, []);
      const pill = pane().querySelector<HTMLButtonElement>(
        ".ai-model-reasoning-trigger",
      )!;
      assert(pill, "The combined model and reasoning selector is present");
      assert(
        pill.textContent?.includes("自动"),
        "New conversations start in Auto",
      );
      pill.click();
      await settle();
      assert(
        pane().querySelector(".ai-reasoning-back"),
        "The shared selector opens on the reasoning page",
      );
      const levels = ["低", "中", "高", "最高"];
      const range = pane().querySelector<HTMLInputElement>(
        ".ai-reasoning-range",
      );
      assert(
        range?.min === "0" && range.max === "3",
        "The accessible slider exposes four reasoning levels",
      );
      assert(
        !pane().querySelector(".ai-reasoning-level-labels"),
        "The redundant reasoning label row is removed",
      );
      const popup = pane().querySelector<HTMLElement>(
        ".ai-model-reasoning-popover",
      )!;
      const panel = popup.querySelector<HTMLElement>(".ai-reasoning-panel")!;
      const popupRect = popup.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      assert(
        panelRect.top >= popupRect.top &&
          panelRect.bottom <= popupRect.bottom &&
          panelRect.left >= popupRect.left &&
          panelRect.right <= popupRect.right &&
          popupRect.height - panelRect.height < 40,
        "The reasoning page fills one shared popover without a detached empty shell",
      );
      const assistant =
        document.querySelector<HTMLElement>(".canvas-assistant");
      assert(
        assistant && assistant.getBoundingClientRect().width >= 440,
        "Assistant panel is slightly wider",
      );
      const track = pane().querySelector<HTMLElement>(".ai-reasoning-track");
      assert(track, "Reasoning track is present");
      const trackRect = track.getBoundingClientRect();
      const pointerInit = (
        type: string,
        clientX: number,
      ): PointerEventInit => ({
        bubbles: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX,
        clientY: trackRect.top + trackRect.height / 2,
        pointerId: 41,
        pointerType: "mouse",
      });
      track.dispatchEvent(
        new PointerEvent(
          "pointerdown",
          pointerInit("pointerdown", trackRect.left + 4),
        ),
      );
      track.dispatchEvent(
        new PointerEvent(
          "pointermove",
          pointerInit("pointermove", trackRect.right - 4),
        ),
      );
      track.dispatchEvent(
        new PointerEvent(
          "pointerup",
          pointerInit("pointerup", trackRect.right - 4),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 360));
      assert(
        pane()
          .querySelector<HTMLElement>(".ai-model-reasoning-trigger")
          ?.textContent?.includes("最高"),
        "Pointer drag selects the max level",
      );
      const filledDots = pane().querySelectorAll<HTMLElement>(
        ".ai-reasoning-dots > .is-filled",
      );
      assert(
        filledDots.length === 4,
        "Filled reasoning dots follow the selected level: " +
          filledDots.length +
          "/" +
          levels.length,
      );
      range.focus();
      for (const [index, label] of levels.entries()) {
        range.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: index === 0 ? "Home" : "ArrowRight",
            bubbles: true,
            cancelable: true,
          }),
        );
        await settle();
        assert(
          range.getAttribute("aria-valuetext") === label &&
            pane().querySelector(".ai-reasoning-panel strong")?.textContent ===
              label &&
            range.value === String(index),
          label + " selectable one keyboard step at a time",
        );
      }
      i18n.global.locale.value = "en-US";
      await nextTick();
      for (const label of ["Max", "High", "Medium", "Low"]) {
        assert(
          range.getAttribute("aria-valuetext") === label,
          "English level " + label,
        );
        range.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
        await nextTick();
      }
      i18n.global.locale.value = "zh-CN";
      await nextTick();
      pane().querySelector<HTMLButtonElement>(".ai-reasoning-auto")!.click();
      await settle();
      await send("Use automatic reasoning");
      await waitFor(
        () => session.requests.length === 1,
        "automatic reasoning send",
      );
      assert(
        !(
          "reasoning_effort" in JSON.parse(session.requests[0]!.request.body)
        ) && session.requests[0]!.request.target.reasoningLevel === undefined,
        "Auto omits both API effort and level metadata",
      );
      return {
        scenario,
        passed: true,
        fourLevelsSelectable: true,
        keyboardSingleStep: true,
        singlePopover: true,
        labelsRemoved: true,
        autoOmittedParameter: true,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-model-reasoning-selector") {
    let rejectNext = false;
    const session = await mount({
      stream: async function* (request) {
        if (rejectNext) {
          yield new TextEncoder().encode(
            'data: {"error":{"status":400,"code":"invalid-request"}}\n\n',
          );
          return;
        }
        yield chunk(
          request.target.model === "demo-text" ? "1" : "You received **1**.",
          "stop",
        );
        yield new TextEncoder().encode("data: [DONE]\n\n");
      },
    });
    try {
      await beginCanvasTask(session, []);
      const question = "Reply with one digit";
      for (let i = 0; i < 5; i++) {
        await send(question);
        await waitFor(
          () =>
            pane().querySelectorAll(".ai-draft-body").length === i + 1 &&
            !pane().querySelector(".ai-stop-button"),
          "history before model switch",
        );
      }
      const trigger = pane().querySelector<HTMLButtonElement>(
        ".ai-model-reasoning-trigger",
      );
      assert(trigger, "A unified model and reasoning trigger is present");
      assert(
        trigger.textContent?.includes("demo-text"),
        "The selected model identifier is visible",
      );
      assert(
        trigger.textContent?.includes("自动"),
        "The selected reasoning level is visible in the same trigger",
      );
      trigger.click();
      await settle();
      let popup = pane().querySelector<HTMLElement>(
        ".ai-model-reasoning-popover",
      );
      assert(popup, "The shared selector popover opens");
      const firstRange = popup.querySelector<HTMLInputElement>(
        ".ai-reasoning-range",
      )!;
      for (let i = 0; i < 2; i++)
        firstRange.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
      await nextTick();
      assert(firstRange.value === "2", "High selected before changing model");
      const modelPage =
        popup.querySelector<HTMLButtonElement>(".ai-reasoning-back");
      assert(modelPage, "The combined selector opens on the reasoning view");
      modelPage.click();
      await waitFor(
        () =>
          pane().querySelectorAll<HTMLButtonElement>(
            ".ai-model-reasoning-popover .ai-model-list [role=option]",
          ).length === 2,
        "shared model list",
      );
      popup = pane().querySelector<HTMLElement>(".ai-model-reasoning-popover");
      assert(popup, "Model selection stays within the shared popover");
      await waitFor(
        () =>
          Boolean(
            pane().querySelector(
              ".ai-model-reasoning-popover .ai-model-page",
            ) &&
              !pane().querySelector(
                ".ai-selector-page-enter-active, .ai-selector-page-leave-active",
              ),
          ),
        "model page transition",
      );
      const options = [
        ...popup.querySelectorAll<HTMLButtonElement>(
          ".ai-model-list [role=option]",
        ),
      ];
      assert(
        options.length === 2,
        "Only enabled available models appear in the shared picker",
      );
      const largeModel = options.find((option) =>
        option.textContent?.includes("demo-text-large"),
      );
      assert(
        largeModel,
        "The alternative enabled model is searchable in the shared picker",
      );
      largeModel.click();
      await waitFor(() => {
        const popover = pane().querySelector<HTMLElement>(
          ".ai-model-reasoning-popover",
        );
        return Boolean(
          popover &&
            !popover.querySelector(".ai-model-page") &&
            popover.querySelector(".ai-reasoning-range") &&
            !popover.querySelector(
              ".ai-selector-page-enter-active, .ai-selector-page-leave-active",
            ),
        );
      }, "reasoning view after model selection");
      popup = pane().querySelector<HTMLElement>(".ai-model-reasoning-popover");
      assert(
        popup,
        "Choosing a model returns to the reasoning page in the same popover",
      );
      const range = popup.querySelector<HTMLInputElement>(
        ".ai-reasoning-range",
      );
      assert(
        range?.min === "0" && range.max === "3",
        "The shared popover exposes four mapped reasoning levels",
      );
      const knob = popup
        .querySelector(".ai-reasoning-knob")!
        .getBoundingClientRect();
      const dot = popup
        .querySelectorAll(".ai-reasoning-dots > i")[2]!
        .getBoundingClientRect();
      const fill = popup
        .querySelector(".ai-reasoning-fill")!
        .getBoundingClientRect();
      const center = knob.left + knob.width / 2;
      assert(
        range.value === "2" &&
          range.getAttribute("aria-valuetext") === "高" &&
          Math.abs(center - dot.left - dot.width / 2) < 1 &&
          Math.abs(fill.right - center) < 1,
        "After switching, the knob and fill must align with the third step before any more input",
      );
      const triggerText = trigger.textContent || "";
      assert(
        triggerText.includes("demo-text-large") && triggerText.includes("高"),
        "The trigger displays the selected model and reasoning level together",
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const context = pane().querySelector<HTMLElement>(".ai-context-usage");
      assert(
        context?.dataset.usageState === "ready",
        "Context usage comes from the actual prepared request: " +
          JSON.stringify({
            state: context?.dataset.usageState,
            usage: context?.dataset.usage,
            trigger: trigger.textContent,
          }),
      );
      assert(
        context.dataset.usageError === "",
        "Context estimator error: " + context.dataset.usageError,
      );
      const contextUsage = JSON.parse(context.dataset.usage || "{}");
      assert(
        Number.isInteger(contextUsage.used) &&
          contextUsage.used > 0 &&
          contextUsage.limit === 8192,
        "Context usage exposes the request token estimate and selected model's declared window",
      );
      assert(
        context.querySelector("svg circle[stroke-dasharray]"),
        "Context usage is rendered as a percentage ring",
      );
      await send(question);
      await waitFor(
        () =>
          session.requests.length === 6 &&
          pane().querySelectorAll(".ai-draft-body").length === 6,
        "unified selector request",
      );
      const request = session.requests[5]!.request;
      assert(
        request.messages.length === 12 &&
          JSON.parse(request.messages[10]!.content).body === "1" &&
          pane().querySelector(".ai-chat-turn:last-child .ai-draft-body strong")
            ?.textContent === "1" &&
          !pane().querySelector(".ai-result-status, .ai-composer-error"),
        "A sixth turn on the other model includes all five plain-text answers and renders Markdown",
      );
      assert(
        request.target.model === "demo-text-large",
        "The selected model is used for the request",
      );
      assert(
        request.target.reasoningEffort === "high" &&
          request.target.reasoningLevel === "high",
        "The selected reasoning level uses its configured request mapping",
      );
      rejectNext = true;
      await send(question);
      await waitFor(
        () => pane().querySelector(".ai-composer-error"),
        "repeated question failed",
      );
      assert(
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!.value ===
          question &&
          pane()
            .querySelector(".ai-composer-error")
            ?.textContent?.includes("请求无效"),
        "An earlier success with identical text must not clear a failed follow-up",
      );
      rejectNext = false;
      await send(question);
      await waitFor(
        () => pane().querySelectorAll(".ai-draft-body").length === 7,
        "retry after rejection",
      );
      assert(
        pane().querySelectorAll(".ai-chat-turn").length === 8 &&
          session.requests[7]!.request.messages.length === 14,
        "Failed turns stay visible but are excluded from subsequent requests",
      );
      return {
        scenario,
        passed: true,
        sharedPopover: true,
        modelSelectionSent: true,
        mappedReasoningSent: true,
        contextUsage: {
          used: contextUsage.used,
          limit: contextUsage.limit,
          percent: contextUsage.percent,
        },
        requests: session.requests.length,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-user-message-edit") {
    const session = await mount({
      async *stream(request) {
        const latest = request.messages[request.messages.length - 1]!;
        yield chunk(
          JSON.stringify({ body: "回答" + JSON.parse(latest.content).task }),
          "stop",
        );
        yield new TextEncoder().encode("data: [DONE]\n\n");
      },
    });
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const now = Date.now;
    let copied = "";
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copied = text;
          },
        },
      });
      await beginCanvasTask(session, ["first"]);
      const turns = () => pane().querySelectorAll<HTMLElement>(".ai-chat-turn");
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 2);
      Date.now = () => oldDate.getTime();
      await send("首问");
      Date.now = now;
      await send("第二问");
      await send("原追问");
      await waitFor(
        () => turns().length === 3 && !pane().querySelector(".ai-stop-button"),
        "three turns",
      );
      const middle = turns()[1]!;
      assert(
        turns()[0]!.querySelector("time")?.textContent === "2 天前" &&
          /^\d{2}:\d{2}$/.test(middle.querySelector("time")?.textContent || ""),
        "Older messages show elapsed calendar days and today's messages show local time",
      );
      button("复制消息", middle).click();
      await nextTick();
      assert(copied === "第二问", "Only the original user text is copied");
      await session.select(["markdown"]);
      const composer =
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!;
      changeValue(composer, "未发草稿");
      const edit = async (turn: HTMLElement) => {
        button("修改消息", turn).click();
        await settle();
        return turn.querySelector<HTMLTextAreaElement>(
          ".ai-message-editor textarea",
        )!;
      };
      const input = await edit(middle);
      assert(
        input.value === "第二问" && document.activeElement === input,
        "Edit begins in place with the sent text",
      );
      changeValue(input, "   ");
      await nextTick();
      assert(button("发送", middle).disabled, "Cannot resend an empty message");
      changeValue(input, "取消的修改");
      button("取消", middle).click();
      await settle();
      assert(
        middle.querySelector(".ai-user-message")?.textContent === "第二问" &&
          composer.value === "未发草稿" &&
          session.requests.length === 3,
        "Cancel keeps the original conversation and the independent composer draft",
      );
      const revised = await edit(middle);
      changeValue(revised, "新问题");
      revised.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
        }),
      );
      await settle();
      assert(
        session.requests.length === 3,
        "Committing IME input does not send",
      );
      const resend = button("发送", middle);
      resend.click();
      resend.click();
      await waitFor(
        () =>
          turns().length === 2 && pane().textContent?.includes("回答新问题"),
        "replacement answer",
      );
      const messages = session.requests[3]!.request.messages;
      const original = JSON.parse(
        session.requests[1]!.request.messages[3]!.content,
      );
      assert(
        messages.length === 4 &&
          messages[1]!.content ===
            session.requests[0]!.request.messages[1]!.content &&
          JSON.parse(messages[2]!.content).body === "回答首问" &&
          messages[3]!.content ===
            JSON.stringify({ ...original, task: "新问题" }) &&
          !pane().textContent?.includes("原追问") &&
          composer.value === "未发草稿",
        "Resending uses only preceding history and the edited turn's materials, retaining the composer draft",
      );
      button("上一版本", pane()).click();
      await settle();
      assert(
        turns().length === 3 && pane().textContent?.includes("回答原追问"),
        "The original continuation is recoverable",
      );
      button("下一版本", pane()).click();
      await settle();
      assert(
        turns().length === 2 && pane().textContent?.includes("回答新问题"),
        "Switch back to the edited version",
      );
      const first = await edit(turns()[0]!);
      changeValue(first, "新首问");
      first.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await waitFor(
        () =>
          turns().length === 1 && pane().textContent?.includes("回答新首问"),
        "new root answer",
      );
      assert(
        session.requests[4]!.request.messages.length === 2 &&
          !session.requests[5] &&
          pane().querySelector("[aria-label='上一版本']") &&
          !session.graphWrites(),
        "Editing the first message starts with empty history, retains earlier versions and writes no nodes",
      );
      return { scenario, passed: true, requests: session.requests.length };
    } finally {
      Date.now = now;
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      await session.close();
    }
  }
  if (scenario === "canvas-mention-boundaries") {
    let deny = false;
    const session = await mount({
      check: () => !deny,
      documents: {
        first: "同名材料\n这是甲节点的独有内容。",
        second: "同名材料\n这是乙节点的独有内容。",
        markdown: "",
      },
    });
    try {
      await beginCanvasTask(session, []);
      const composer =
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!;
      const chipCount = () =>
        pane().querySelectorAll(".ai-material-chip").length;
      changeValue(composer, "mail@example.test");
      await nextTick();
      assert(
        !pane().querySelector(".ai-node-mention-menu"),
        "Email addresses do not open source suggestions",
      );
      changeValue(composer, "@");
      await nextTick();
      assert(
        pane().querySelectorAll(".ai-node-mention-menu [role=option]")
          .length === 2,
        "Only supported nonempty nodes are suggested",
      );
      composer.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      composer.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await nextTick();
      assert(
        !pane().querySelector(".ai-node-mention-menu") &&
          session.requests.length === 0,
        "IME confirmation neither picks a node nor sends",
      );
      composer.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true }),
      );
      changeValue(composer, "@second");
      await nextTick();
      const choose = () =>
        pane()
          .querySelector<HTMLButtonElement>(
            ".ai-node-mention-menu [role=option]",
          )!
          .click();
      choose();
      await nextTick();
      assert(
        composer.value === "@同名材料 (2) " && chipCount() === 1,
        "Same titles keep a distinct chosen node ID",
      );
      changeValue(composer, "今天 " + composer.value);
      await nextTick();
      changeValue(composer, composer.value + "请整理");
      await nextTick();
      assert(chipCount() === 1, "Surrounding edits retain the reference");
      changeValue(composer, composer.value.replace("同名", "改名"));
      await nextTick();
      assert(chipCount() === 0, "Editing a reference detaches its source");
      changeValue(composer, "@first");
      await nextTick();
      choose();
      await nextTick();
      changeValue(composer, composer.value + "@second");
      await nextTick();
      choose();
      await nextTick();
      assert(chipCount() === 2, "Two same-title nodes remain two materials");
      pane()
        .querySelector<HTMLButtonElement>(
          ".ai-material-chip button[aria-label]",
        )!
        .click();
      await nextTick();
      assert(
        chipCount() === 1 && composer.value === "@同名材料 (2) ",
        "Removing one material removes only its bound reference",
      );
      await send(composer.value + "只整理引用的节点。");
      await waitFor(
        () => pane().querySelector(".ai-draft-body"),
        "same-title source reply",
      );
      const input = JSON.parse(
        session.requests[0]!.request.messages[1]!.content,
      );
      assert(
        input.materials.length === 1 &&
          input.materials[0].text.includes("乙节点") &&
          !input.materials[0].text.includes("甲节点"),
        "The request resolves the selected ID, not its duplicate title",
      );
      button("对话历史", pane()).click();
      await nextTick();
      button("新对话", pane()).click();
      await nextTick();
      assert(
        composer.value === "" && chipCount() === 0,
        "A new conversation does not inherit references",
      );
      changeValue(composer, "@first");
      await nextTick();
      choose();
      await nextTick();
      deny = true;
      const retained = composer.value + "失败后保留引用";
      await send(retained);
      await waitFor(
        () => pane().textContent?.includes("权限"),
        "preflight denied",
      );
      assert(
        composer.value === retained &&
          chipCount() === 1 &&
          session.requests.length === 1,
        "A failed first send retains the exact draft and bound source",
      );
      deny = false;
      const source = session.room.doc.getMap("nodes").get("first");
      const sourceText = source.get("contentText");
      const originalText = sourceText.toString();
      sourceText.delete(0, sourceText.length);
      await nextTick();
      assert(
        pane().querySelector<HTMLButtonElement>(".ai-send-button")!.disabled &&
          pane().querySelector(".ai-composer-error"),
        "A source emptied after reference blocks sending",
      );
      sourceText.insert(0, originalText);
      source.get("content").set("kind", "notice-card");
      await nextTick();
      assert(
        pane().querySelector<HTMLButtonElement>(".ai-send-button")!.disabled,
        "A source changed to an unsupported kind blocks sending",
      );
      source.get("content").set("kind", "text");
      await nextTick();
      assert(
        !pane().querySelector<HTMLButtonElement>(".ai-send-button")!.disabled,
        "Restoring the source permits another explicit send",
      );
      session.room.doc.getMap("nodes").delete("first");
      await nextTick();
      assert(
        pane().querySelector<HTMLButtonElement>(".ai-send-button")!.disabled &&
          pane().querySelector(".ai-composer-error"),
        "A deleted reference blocks sending and explains how to recover",
      );
      pane()
        .querySelector<HTMLButtonElement>(
          ".ai-material-chip button[aria-label]",
        )!
        .click();
      await nextTick();
      assert(
        chipCount() === 0 &&
          !pane().textContent?.includes("引用的节点已不可用"),
        "Removing the unavailable reference clears its error",
      );
      assert(
        session.graphWrites() === 5,
        "Only the five deliberate fixture source changes write the graph",
      );
      return {
        scenario,
        passed: true,
        sameTitleIds: true,
        surroundingEdits: true,
        editedReferenceDetached: true,
        sourceRemoval: true,
        emailAndIme: true,
        newChatIsolation: true,
        failedFirstSendRetained: true,
        emptyAndUnsupportedSourceBlocked: true,
        deletedSourceBlocked: true,
        generationRequests: 1,
        applicationGraphWrites: 0,
        fixtureMutationTransactions: session.graphWrites(),
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-node-mention") {
    const session = await mount();
    try {
      await session.select([]);
      document
        .querySelector<HTMLButtonElement>(".canvas-assistant-orb")!
        .click();
      await waitFor(
        () =>
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "open",
        "Assistant opens before referencing a node",
      );
      const composer =
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!;
      assert(
        !pane().textContent?.includes("先在画布选择材料"),
        "The old select-nodes placeholder is removed",
      );
      changeValue(composer, "@周");
      await waitFor(
        () => pane().querySelector(".ai-node-mention-menu [role=option]"),
        "@ node suggestions",
      );
      const option = pane().querySelector<HTMLButtonElement>(
        ".ai-node-mention-menu [role=option]",
      )!;
      assert(
        option.textContent?.includes("周五发布"),
        "Suggestions show current supported node labels",
      );
      option.click();
      await settle();
      assert(
        composer.value.includes("@周五发布。Alpha beta gamma"),
        "Selecting a suggestion inserts its visible @ reference",
      );
      assert(
        pane().querySelectorAll(".ai-material-chip").length === 1,
        "Selecting @ also pins its source as this turn's material",
      );
      changeValue(composer, composer.value + "请依据引用整理。 ");
      await send(composer.value);
      await waitFor(
        () => pane().querySelector(".ai-draft-body"),
        "answer using the mentioned source",
      );
      const input = JSON.parse(
        session.requests[0]!.request.messages[1]!.content,
      );
      assert(
        input.materials.length === 1 &&
          input.materials[0]!.text.includes("周五发布"),
        "The actual request includes the referenced node's validated source text",
      );
      assert(
        session.requests.length === 1 && session.graphWrites() === 0,
        "Mentioning and generating does not write the graph",
      );
      return {
        scenario,
        passed: true,
        currentNodeSuggestions: true,
        mentionPinsSource: true,
        requestContainsReferencedMaterial: true,
        generationRequests: 1,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-code-block-actions") {
    const code =
      "def bubble_sort(items):\n    for index in range(len(items)):\n        pass\n    return items";
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const partialBody =
      "1. 嵌套代码\n\n    ~~~python\n" +
      code
        .split("\n")
        .map((line) => "    " + line)
        .join("\n") +
      "\n    ~~~";
    const prefix = JSON.stringify({ body: partialBody }).slice(0, -2);
    const fullBody =
      partialBody +
      '\n\n~~~constella-unknown\n<img src="https://example.invalid/code-only.png" onerror="bad()">\n~~~\n\n~~~\nplain text\n~~~';
    const session = await mount({
      stream: async function* () {
        yield chunk(prefix);
        await gate;
        yield chunk(
          JSON.stringify({ body: fullBody }).slice(prefix.length),
          "stop",
        );
        yield new TextEncoder().encode("data: [DONE]\n\n");
      },
    });
    try {
      await beginCanvasTask(session, ["first"]);
      await send("保留 Python 代码块");
      await waitFor(
        () => pane().querySelector(".ai-code-block code"),
        "highlighted code block",
      );
      const block = pane().querySelector<HTMLElement>(".ai-code-block")!;
      assert(
        block.closest("li") && !block.querySelector(".hljs-keyword"),
        "Nested code renders inertly while streaming",
      );
      block
        .querySelector<HTMLButtonElement>('[data-ai-code-action="wrap"]')!
        .click();
      await nextTick();
      release();
      await waitFor(
        () => block.querySelector(".hljs-keyword"),
        "highlighting after the stream finishes",
      );
      assert(
        pane().querySelector(".ai-code-block") === block &&
          block.classList.contains("is-wrapped"),
        "Stream updates preserve the mounted block and its wrapping state",
      );
      const blocks = pane().querySelectorAll(".ai-code-block");
      assert(
        blocks.length === 3 &&
          !blocks[1]!.querySelector(".hljs-keyword") &&
          blocks[1]!.querySelector("code")!.textContent!.startsWith("<img "),
        "Unknown code languages stay exact plain text",
      );
      assert(
        !pane().querySelector(".ai-draft-body img, .ai-draft-body script"),
        "Code never mounts active markup",
      );
      assert(
        block.querySelector(".hljs-keyword"),
        "Python keywords receive syntax highlighting",
      );
      assert(
        block.querySelector('[aria-label="自动换行"]'),
        "Code block offers automatic wrapping",
      );
      assert(
        !block.textContent?.includes("运行"),
        "Generated code never gets a run action",
      );
      const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
      let copied = "";
      try {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value: string) => {
              copied = value;
            },
          },
        });
        button("复制代码", block).click();
        await nextTick();
        assert(
          copied === code + "\n",
          "Copy preserves the exact code and final line break without the fence",
        );
      } finally {
        if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
        else Reflect.deleteProperty(navigator, "clipboard");
      }
      const wrap = block.querySelector<HTMLButtonElement>(
        '[data-ai-code-action="wrap"]',
      )!;
      wrap.click();
      await nextTick();
      assert(
        !block.classList.contains("is-wrapped") &&
          wrap.getAttribute("aria-pressed") === "false",
        "Automatic wrapping can be disabled again",
      );
      wrap.click();
      await nextTick();
      assert(
        block.classList.contains("is-wrapped") &&
          wrap.getAttribute("aria-pressed") === "true",
        "Automatic wrapping is enabled accessibly",
      );
      assert(
        session.graphWrites() === 0,
        "Code block controls never write the graph",
      );
      return {
        scenario,
        passed: true,
        syntaxHighlighted: true,
        exactCopy: true,
        wrapToggle: true,
        streamingStatePreserved: true,
        nestedAndUnknownLanguage: true,
        noRunAction: true,
        graphWrites: 0,
      };
    } finally {
      release();
      await session.close();
    }
  }
  if (scenario === "canvas-chat-options-layer") {
    const session = await mount();
    try {
      await beginCanvasTask(session, []);
      const trigger = button("对话选项", pane());
      const history = button("对话历史", pane());
      history.click();
      await waitFor(
        () => pane().querySelector(".ai-history-popover"),
        "history opens",
      );
      trigger.click();
      await waitFor(
        () =>
          !pane().querySelector(".ai-history-popover") &&
          pane().querySelector(
            ".ai-chat-options-panel:not(.ai-popover-enter-active)",
          ),
        "options replace history",
      );
      const panel = pane().querySelector<HTMLElement>(
        ".ai-chat-options-panel",
      )!;
      const bounds = panel.getBoundingClientRect();
      const clock = history.getBoundingClientRect();
      const x = clock.left + clock.width / 2,
        y = clock.top + clock.height / 2;
      assert(
        x > bounds.left &&
          x < bounds.right &&
          y > bounds.top &&
          y < bounds.bottom,
        "Reproduce options overlapping the clock on an empty composer: " +
          JSON.stringify({ bounds, clock }),
      );
      assert(
        panel.contains(document.elementFromPoint(x, y)),
        "Options receive the hit at the center of the clock",
      );
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      await waitFor(
        () => !pane().querySelector(".ai-chat-options-panel"),
        "Escape dismisses the options alone",
      );
      assert(
        document.activeElement === trigger &&
          history.contains(document.elementFromPoint(x, y)),
        "Focus returns and the clock is reachable again",
      );
      return {
        scenario,
        passed: true,
        overlapHit: true,
        exclusiveMenus: true,
        focusRestored: true,
      };
    } finally {
      await session.close();
    }
  }
  const resultCase = resultCases[scenario];
  if (resultCase) {
    const session = await mount({
      stream: async function* () {
        for (const fragment of resultCase.fragments)
          yield chunk(fragment.content, fragment.finish || null);
        if (resultCase.serviceError)
          yield new TextEncoder().encode('data: {"error":{"status":503}}\n\n');
        if (resultCase.done) yield new TextEncoder().encode("data: [DONE]\n\n");
      },
    });
    try {
      await beginCanvasTask(session, ["first"]);
      await send();
      await waitFor(
        () =>
          resultCase.statusText
            ? pane()
                .querySelector(".ai-result-status")
                ?.textContent?.includes(resultCase.statusText)
            : pane().querySelector(".ai-draft-body") &&
              !pane().querySelector(".ai-stop-button, .ai-result-status"),
        scenario,
      );
      const result = pane().querySelector<HTMLElement>(".ai-result-section")!;
      const labels = [...result.querySelectorAll("button")].map((item) =>
        item.textContent?.trim(),
      );
      assert(
        labels.includes("复制") === Boolean(resultCase.copyBody),
        "Only verified bodies can be copied",
      );
      assert(
        labels.includes("复制原始消息") === Boolean(resultCase.copyRaw),
        "Raw copy follows the verified response state",
      );
      assert(
        labels.includes("字面 Text 预览") === Boolean(resultCase.textPreview),
        "Literal fallback requires a complete valid body",
      );
      assert(
        (result.querySelector(".ai-draft-body")?.textContent?.trim() || "") ===
          (resultCase.body || ""),
        "Only the verified body is presented",
      );
      assert(
        Boolean(result.textContent?.includes("连接收尾不完整")) ===
          Boolean(resultCase.transportIncomplete),
        "Transport completion is disclosed separately",
      );
      if (resultCase.textPreview) {
        button("字面 Text 预览", result).click();
        await settle();
        assert(
          result.querySelector("pre.ai-draft-body")?.textContent ===
            resultCase.textPreview,
          "Text fallback preserves exact literal",
        );
      }
      assert(
        !result.querySelector(
          ".ai-draft-body img, .ai-draft-body iframe, .ai-draft-body a",
        ),
        "Replies must not embed unsupported resources",
      );
      assert(
        session.requests.length === 1 && session.graphWrites() === 0,
        "Review never retries or writes the graph",
      );
      return {
        scenario,
        passed: true,
        status: resultCase.statusText,
        generationRequests: 1,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-entry") {
    const session = await mount();
    try {
      await beginCanvasTask(session, ["first", "second"]);
      assert(
        pane().querySelectorAll(".ai-material-chip").length === 2,
        "Opening immediately shows the actual two selected materials",
      );
      assert(
        !pane().querySelector(".ai-confirm-button,.ai-send-review"),
        "No redundant confirmation step remains",
      );
      assert(
        ![...pane().querySelectorAll("button")].some((item) =>
          ["展开", "收起"].includes(item.textContent?.trim() || ""),
        ),
        "Size expansion controls are removed",
      );
      assert(
        session.requests.length === 0 && session.graphWrites() === 0,
        "Opening must not generate or write",
      );
      return {
        scenario,
        passed: true,
        selectedMaterials: 2,
        requests: 0,
        graphWrites: 0,
        removedExpansion: true,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-empty-presentation") {
    const session = await mount();
    try {
      await beginCanvasTask(session, ["first"]);
      const scroll = pane().querySelector<HTMLElement>(".ai-workspace-scroll")!;
      const empty = scroll.querySelector<HTMLElement>(".ai-empty-state")!;
      const emptyBounds = empty.getBoundingClientRect(),
        scrollBounds = scroll.getBoundingClientRect();
      assert(
        getComputedStyle(empty).userSelect === "none",
        "Empty-state copy must not be selectable",
      );
      assert(
        getComputedStyle(empty).textAlign === "center" &&
          Math.abs(
            (emptyBounds.top + emptyBounds.bottom) / 2 -
              (scrollBounds.top + scrollBounds.bottom) / 2,
          ) < 10,
        "Empty-state copy must be centered in the free conversation area",
      );
      assert(
        !pane().querySelector(".ai-task-picker") &&
          pane().querySelector(".ai-history-trigger svg"),
        "History uses the Time icon action instead of a native conversation picker",
      );
      pane().querySelector<HTMLButtonElement>(".ai-history-trigger")!.click();
      await settle();
      assert(
        pane().querySelector('[role="menu"].ai-history-popover') &&
          pane().textContent?.includes("还没有已发送的对话"),
        "The history action opens a clear empty-history menu",
      );
      pane().querySelector<HTMLButtonElement>(".ai-history-trigger")!.click();
      assert(
        pane().querySelectorAll(".ai-heading-actions button").length === 1,
        "Canvas assistant header only has the close button",
      );
      button("对话选项", pane()).click();
      await settle();
      button("管理模型和连接", pane()).click();
      await waitFor(
        () => document.querySelector(".settings-overlay"),
        "composer menu opens the real supplier settings",
      );
      return {
        scenario,
        passed: true,
        centeredEmptyState: true,
        nonSelectable: true,
        historyIconMenu: true,
        composerSettingsRoute: true,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-source-edit") {
    const session = await mount();
    try {
      for (const [node, editor, close] of [
        ["first", ".text-next-textarea", ".text-next-close"],
        [
          "markdown",
          '.md-next-editor [contenteditable="true"]',
          ".md-next-close",
        ],
      ]) {
        await session.select([node]);
        document
          .querySelector<HTMLButtonElement>(".canvas-assistant-orb")!
          .click();
        await waitFor(
          () =>
            document
              .querySelector(".canvas-assistant")
              ?.getAttribute("data-motion-state") === "open",
          node + " assistant opens without creating an AI task",
        );
        assert(
          !pane().dataset.activeTaskId,
          "Opening source selection does not require an AI task",
        );
        const materials = pane().querySelector<HTMLDetailsElement>(
          ".ai-composer-materials",
        )!;
        if (!materials.open) materials.querySelector("summary")!.click();
        await settle();
        button("编辑来源", materials).click();
        await waitFor(
          () =>
            document
              .querySelector(".canvas-assistant")
              ?.getAttribute("data-motion-state") === "closed" &&
            document.querySelector(editor)?.getBoundingClientRect().width,
          node + " source editor opens after the assistant closes",
        );
        document.querySelector<HTMLButtonElement>(close)!.click();
        await waitFor(
          () => !document.querySelector(editor),
          node + " editor closes",
        );
      }
      return {
        scenario,
        passed: true,
        sourceEditorOpenedWithoutPriorTask: true,
        editorKinds: ["Text", "Markdown"],
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-room-task-open-ack") {
    const session = await mount();
    let sessionClosed = false;
    try {
      aiRoomTasks.requestOpen("ai-workspace-fixture", "explicit-notice-task");
      window.dispatchEvent(
        new CustomEvent("constella-open-ai-task", {
          detail: {
            roomId: "ai-workspace-fixture",
            taskId: "explicit-notice-task",
          },
        }),
      );
      await waitFor(
        () =>
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "open",
        "explicit room-task return opens the assistant",
      );
      assert(
        aiRoomTasks.requestedRoom.value === "",
        "A mounted room acknowledges an explicit return request immediately",
      );
      await session.close();
      sessionClosed = true;
      const reopened = await mount();
      try {
        await settle();
        assert(
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "closed",
          "Re-entering later does not replay the consumed room-task request",
        );
        return {
          scenario,
          passed: true,
          explicitOpenAcknowledged: true,
          laterRoomEntryClosed: true,
        };
      } finally {
        await reopened.close();
      }
    } finally {
      if (!sessionClosed) await session.close();
    }
  }
  if (scenario === "canvas-room-chat-no-history-bubble") {
    const chat = { live: false };
    const session = await mount({ chat });
    const remote = new Y.Doc();
    const remoteChat = remote.getArray<Y.Map<unknown>>("_chat_messages");
    function append(id: string, content: string) {
      remoteChat.push([
        new Y.Map<unknown>(
          Object.entries({
            id,
            content,
            userId: "fixture-remote",
            userName: "远端成员",
            userColor: "#4176a6",
            timestamp: Date.now(),
          }),
        ),
      ]);
      Y.applyUpdate(
        session.room.doc,
        Y.encodeStateAsUpdate(remote),
        "fixture-sync",
      );
    }
    try {
      append("seed-history", "房间打开前的历史");
      await settle();
      assert(
        session.room.chatMessages.value.length === 1,
        "Initial remote sync loads old chat history",
      );
      assert(
        !document.querySelector(".chat-bubble"),
        "Historical messages never become bubbles on room entry",
      );
      document.querySelector<HTMLButtonElement>(".canvas-room-chat")!.click();
      await waitFor(
        () =>
          document
            .querySelector(".chat-panel")
            ?.getAttribute("data-motion-state") === "open",
        "room chat opens",
      );
      assert(
        document
          .querySelector(".chat-messages")
          ?.textContent?.includes("房间打开前的历史"),
        "Old messages remain in the chat panel",
      );
      document
        .querySelector<HTMLButtonElement>(".chat-panel .close-btn")!
        .click();
      chat.live = true;
      append("live-message", "打开之后的新消息");
      await waitFor(
        () =>
          document
            .querySelector(".chat-bubble")
            ?.textContent?.includes("打开之后的新消息"),
        "a live remote message produces a bubble",
      );
      chat.live = false;
      append("reconnect-history", "断线期间的历史");
      await settle();
      assert(
        ![...document.querySelectorAll(".chat-bubble")].some((bubble) =>
          bubble.textContent?.includes("断线期间的历史"),
        ),
        "Reconnect catch-up never creates historical bubbles",
      );
      session.room.handleSendMessage("我现在发送的新消息");
      await waitFor(
        () =>
          [...document.querySelectorAll(".chat-bubble")].some((bubble) =>
            bubble.textContent?.includes("我现在发送的新消息"),
          ),
        "an explicit local send still produces a bubble",
      );
      return {
        scenario,
        passed: true,
        synchronizedHistoryVisibleInChat: true,
        initialAndReconnectHistorySilent: true,
        liveRemoteAndExplicitLocalBubbles: true,
      };
    } finally {
      remote.destroy();
      await session.close();
    }
  }
  if (scenario === "canvas-latest-button") {
    const session = await mount();
    try {
      await beginCanvasTask(session, ["first"]);
      for (let index = 0; index < 8; index++) {
        await send("第 " + (index + 1) + " 轮");
        await waitFor(
          () =>
            pane().querySelectorAll(".ai-draft-body").length === index + 1 &&
            !pane().querySelector(".ai-stop-button"),
          "reply " + (index + 1),
        );
      }
      const scroll = pane().querySelector<HTMLElement>(".ai-workspace-scroll")!;
      scroll.scrollTop = 0;
      scroll.dispatchEvent(new Event("scroll", { bubbles: true }));
      await settle();
      const jump = pane().querySelector<HTMLButtonElement>(".ai-jump-latest")!;
      const input =
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!;
      assert(
        jump.getAttribute("aria-label") === "查看最新回答" &&
          jump.querySelector("svg"),
        "Latest navigation uses the accessible TDesign down-arrow icon",
      );
      assert(
        jump.getBoundingClientRect().bottom <=
          input.getBoundingClientRect().top,
        "The circular latest button sits above the instruction input",
      );
      jump.click();
      await waitFor(
        () =>
          scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 64 &&
          !pane().querySelector(".ai-jump-latest"),
        "Jumping reaches the latest answer and hides the control",
      );
      return {
        scenario,
        passed: true,
        iconButtonAboveComposer: true,
        reachesLatestAnswer: true,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-direct-send") {
    const session = await mount();
    try {
      await beginCanvasTask(session, [
        "second",
        "external",
        "first",
        "markdown",
      ]);
      await send("整理材料，保留证据");
      await waitFor(
        () => pane().querySelector(".ai-draft-body"),
        "direct reply",
      );
      const request = JSON.parse(previewBody()),
        input = JSON.parse(request.messages[1].content);
      assert(
        session.requests.length === 1,
        "Double clicking produces one request",
      );
      assert(
        input.materials.length === 3 &&
          input.materials.map((item: any) => item.ref).join(",") === "1,2,3",
        "Three supported sources use local refs",
      );
      assert(
        !previewBody().includes("Synthetic external") &&
          !previewBody().includes("example.invalid"),
        "Unsupported content and hidden Markdown destinations stay local",
      );
      assert(
        input.relations.length === 1 &&
          input.relations[0].label === "上线前必须通过",
        "Actual relation direction and label are retained",
      );
      assert(
        session.requests[0]!.request.body === previewBody(),
        "Per-answer details equal the immutable sent body",
      );
      assert(
        session.requests[0]!.request.byteLength ===
          new TextEncoder().encode(previewBody()).length,
        "UTF-8 accounting is exact",
      );
      assert(
        pane().querySelector<HTMLDetailsElement>(".ai-request-details")
          ?.open === false,
        "Request details remain optional",
      );
      assert(
        session.graph() === session.seededGraph && session.graphWrites() === 0,
        "Generating does not create shared content",
      );
      return {
        scenario,
        passed: true,
        included: 3,
        excluded: 1,
        oneSend: true,
        immutableDetails: true,
        generationRequests: 1,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-direct-send-no-selection") {
    const session = await mount();
    try {
      await beginCanvasTask(session, []);
      assert(
        pane().querySelectorAll(".ai-material-chip").length === 0,
        "No source is required for a direct question",
      );
      await send("不引用画布材料，直接回答这个问题");
      await waitFor(
        () => pane().querySelector(".ai-draft-body"),
        "direct no-source reply",
      );
      const request = JSON.parse(previewBody());
      assert(
        JSON.parse(request.messages[1].content).materials.length === 0,
        "A direct question sends an empty material list",
      );
      assert(session.requests.length === 1, "A direct question sends once");
      return {
        scenario,
        passed: true,
        noSelectionRequired: true,
        emptyMaterialsSent: true,
        generationRequests: 1,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-source-race") {
    const session = await mount({
      check: (room, count) => {
        if (count === 2)
          room.doc
            .getMap("edges")
            .get("release-relation")
            .set("label", "上线后补测");
      },
    });
    try {
      await beginCanvasTask(session, ["first", "second"]);
      await send();
      await waitFor(
        () => pane().textContent?.includes("来源材料已变化"),
        "last access source race",
      );
      assert(
        session.requests.length === 0,
        "Changes during the last permission check prevent sending",
      );
      await send();
      await waitFor(
        () => pane().querySelector(".ai-draft-body"),
        "explicit retry reply",
      );
      const sent = session.requests[0]!.request.body;
      assert(
        sent.includes("上线后补测") && session.requests.length === 1,
        "Explicit retry uses current relation once",
      );
      session.room.doc
        .getMap("edges")
        .get(session.edgeId)
        .set("label", "发送后的材料修改");
      await settle();
      assert(
        pane().textContent?.includes("来源已变化") &&
          !sent.includes("发送后的材料修改"),
        "Later changes are explained without modifying sent history",
      );
      return {
        scenario,
        passed: true,
        requestsBeforeRetry: 0,
        requestsAfterRetry: 1,
        applicationGraphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (
    scenario === "canvas-template-scope" ||
    scenario === "canvas-template-keyboard"
  ) {
    const session = await mount();
    try {
      await beginCanvasTask(session, ["first", "second"]);
      const input =
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!;
      changeValue(input, "/");
      await settle();
      assert(
        pane().querySelectorAll('.ai-slash-menu [role="option"]').length >= 4,
        "Slash opens actual templates",
      );
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
      assert(
        input.value.includes("层级提纲") &&
          !pane().querySelector(".ai-slash-menu") &&
          session.requests.length === 0,
        "Choosing a template only fills the prompt",
      );
      input.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
      assert(session.requests.length === 0, "IME confirmation never sends");
      input.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
      assert(session.requests.length === 0, "Shift+Enter never sends");
      changeValue(input, "/");
      await settle();
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
      assert(
        !pane().querySelector(".ai-slash-menu") &&
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "open",
        "Escape dismisses only the template menu",
      );
      await send("按层级梳理");
      await waitFor(() => session.requests.length === 1, "templated request");
      assert(
        JSON.parse(session.requests[0]!.request.messages[1]!.content).materials
          .length === 2 && session.graphWrites() === 0,
        "Templates preserve materials",
      );
      return {
        scenario,
        passed: true,
        slash: true,
        keyboard: true,
        imeGuard: true,
        oneSend: true,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-followup" || scenario === "canvas-answer-edit") {
    const session = await mount();
    try {
      await beginCanvasTask(session, ["first", "second"]);
      pane()
        .querySelector<HTMLButtonElement>(".ai-model-reasoning-trigger")!
        .click();
      await settle();
      const modelPage =
        pane().querySelector<HTMLButtonElement>(".ai-reasoning-back");
      assert(
        modelPage,
        "The unified selector exposes model selection from the reasoning page",
      );
      modelPage.click();
      await waitFor(
        () =>
          Boolean(
            pane().querySelector(
              ".ai-model-reasoning-popover .ai-model-page input[type=search]",
            ) &&
              pane().querySelectorAll(".ai-model-list [role=option]").length ===
                2 &&
              !pane().querySelector(
                ".ai-selector-page-enter-active, .ai-selector-page-leave-active",
              ),
          ),
        "model picker page",
      );
      const largeModel = [
        ...pane().querySelectorAll<HTMLButtonElement>(
          ".ai-model-list [role=option]",
        ),
      ].find((option) => option.textContent?.includes("demo-text-large"));
      assert(largeModel, "Searchable model picker exposes enabled model ids");
      largeModel.click();
      await waitFor(
        () =>
          Boolean(
            pane().querySelector(
              ".ai-model-reasoning-popover .ai-reasoning-track",
            ) &&
              !pane().querySelector(
                ".ai-selector-page-enter-active, .ai-selector-page-leave-active",
              ),
          ),
        "selected model reasoning page",
      );
      await send("第一问");
      await waitFor(
        () => pane().querySelector(".ai-draft-body"),
        "first answer",
      );
      assert(
        session.requests[0]!.request.target.model === "demo-text-large",
        "The current chat can use a temporary model",
      );
      const first = taskIdentity(),
        oldBody = session.requests[0]!.request.body;
      button("编辑", pane()).click();
      await settle();
      changeValue(
        pane().querySelector<HTMLTextAreaElement>(".ai-reviewed-body")!,
        "用户审阅后的第一答",
      );
      button("完成编辑", pane()).click();
      await settle();
      await session.select(["markdown"]);
      await send("依据前文继续梳理");
      await waitFor(
        () =>
          pane().querySelectorAll(".ai-chat-turn").length === 2 &&
          !pane().querySelector(".ai-stop-button"),
        "second turn",
      );
      assert(
        taskIdentity() !== first &&
          pane().querySelectorAll(".ai-draft-body").length === 2,
        "A follow-up retains the original turn",
      );
      const request = session.requests[1]!.request;
      assert(
        request.messages.map((item) => item.role).join(",") ===
          "system,user,assistant,user",
        "True ordered conversation context",
      );
      assert(
        JSON.parse(request.messages[2]!.content).body === "用户审阅后的第一答",
        "Context uses the visible reviewed answer",
      );
      assert(
        JSON.parse(request.messages[3]!.content).materials.length === 1 &&
          session.requests[0]!.request.body === oldBody,
        "New selection updates only this turn",
      );
      const firstTurn = pane().querySelector<HTMLElement>(".ai-chat-turn")!;
      button("编辑", firstTurn).click();
      await settle();
      changeValue(
        firstTurn.querySelector<HTMLTextAreaElement>(".ai-reviewed-body")!,
        "第二轮后再审阅首答",
      );
      button("完成编辑", firstTurn).click();
      await settle();
      await session.select([]);
      await send("不加新材料再追问");
      await waitFor(
        () =>
          pane().querySelectorAll(".ai-chat-turn").length === 3 &&
          !pane().querySelector(".ai-stop-button"),
        "third turn",
      );
      assert(
        session.requests[2]!.request.messages.length === 6 &&
          JSON.parse(session.requests[2]!.request.messages[2]!.content).body ===
            "第二轮后再审阅首答",
        "Later follow-ups use the currently reviewed older answers",
      );
      assert(
        JSON.parse(request.messages[2]!.content).body ===
          "用户审阅后的第一答" &&
          session.requests[2]!.request.messages[1]!.content ===
            session.requests[0]!.request.messages[1]!.content,
        "Previously sent requests and user materials stay frozen",
      );
      pane().querySelector<HTMLButtonElement>(".ai-history-trigger")!.click();
      await settle();
      button("新对话", pane()).click();
      await settle();
      await session.select(["markdown"]);
      await send("独立新问题");
      await waitFor(() => session.requests.length === 4, "new conversation");
      assert(
        session.requests[3]!.request.messages.length === 2 &&
          session.graphWrites() === 0,
        "New chats are isolated; editing answers never writes canvas",
      );
      assert(
        session.requests[3]!.request.target.model === "demo-text",
        "An explicit new chat returns to the default model",
      );
      pane().querySelector<HTMLButtonElement>(".ai-history-trigger")!.click();
      await settle();
      const oldConversation = [
        ...pane().querySelectorAll<HTMLButtonElement>(
          ".ai-history-list > button",
        ),
      ].find((item) => item.textContent?.includes("第一问"));
      assert(
        oldConversation,
        "The history menu lists the earlier conversation by its first prompt",
      );
      oldConversation.click();
      await settle();
      assert(
        pane().querySelectorAll(".ai-chat-turn").length === 3 &&
          pane()
            .querySelector(".ai-user-message")
            ?.textContent?.includes("第一问"),
        "Selecting a prior conversation restores its latest turn and full thread",
      );
      return {
        scenario,
        passed: true,
        turns: 3,
        reviewedContext: true,
        olderAnswerReviewReflected: true,
        isolatedNewConversation: true,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-menu-multiple") {
    const session = await mount();
    try {
      await session.select(["first", "second", "external"]);
      await session.context("second");
      button(
        "使用 AI 生成",
        document.querySelector(".ct-context-menu")!,
      ).click();
      await waitFor(
        () =>
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "open",
        "context menu opens assistant",
      );
      await waitFor(
        () => pane().querySelectorAll(".ai-material-chip").length === 3,
        "selected menu materials",
      );
      assert(
        session.requests.length === 0,
        "Context menu opens without sending",
      );
      await send();
      await waitFor(() => session.requests.length === 1, "menu send");
      assert(
        JSON.parse(session.requests[0]!.request.messages[1]!.content).materials
          .length === 2,
        "Unsupported selected cards do not enter requests",
      );
      session.room.roomCapabilities.value = {
        ...session.room.roomCapabilities.value,
        can_edit: false,
      };
      session.room.yjs.writeEnabled.value = false;
      await settle();
      await session.context("second");
      assert(
        !document
          .querySelector(".ct-context-menu")
          ?.textContent?.includes("使用 AI 生成"),
        "Readonly menus hide generation",
      );
      return {
        scenario,
        passed: true,
        selected: 3,
        included: 2,
        readonlyActionHidden: true,
        graphWrites: session.graphWrites(),
      };
    } finally {
      await session.close();
    }
  }
  if (scenario === "canvas-stop-preflight") {
    let release: ((value: boolean) => void) | undefined;
    const session = await mount({
      check: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    try {
      await beginCanvasTask(session, ["first"]);
      await send();
      await waitFor(
        () => release && pane().querySelector(".ai-stop-button"),
        "preflight stop",
      );
      button("停止", pane()).click();
      release!(true);
      await settle();
      assert(
        session.requests.length === 0 &&
          !pane().querySelector(".ai-stop-button"),
        "Stopped permission checks never issue late requests",
      );
      assert(
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!.value ===
          "整理这些材料",
        "Cancellation keeps the unsent instruction",
      );
      return {
        scenario,
        passed: true,
        requests: 0,
        instructionPreserved: true,
        graphWrites: 0,
      };
    } finally {
      release?.(true);
      await session.close();
    }
  }
  if (
    [
      "canvas-stop-stream",
      "canvas-permission-lock",
      "canvas-assistant-toggle",
      "text-shared-conversation",
    ].includes(scenario)
  ) {
    const delayed = delayedTransport(),
      session = await mount({ stream: delayed.stream });
    try {
      await beginCanvasTask(session, ["first", "second"]);
      await send("请保留这条指令");
      await waitFor(
        () =>
          pane().querySelector(".ai-draft-body")?.textContent?.trim() ===
          "已收到首段",
        "streamed body",
      );
      if (scenario === "canvas-permission-lock") {
        session.room.roomCapabilities.value = {
          ...session.room.roomCapabilities.value,
          can_edit: false,
        };
        session.room.yjs.writeEnabled.value = false;
        await settle();
        pane().querySelector<HTMLButtonElement>(".ai-history-trigger")!.click();
        await settle();
        assert(
          !pane().querySelector(
            ".ai-draft-body,.ai-user-message,.ai-request-details",
          ) &&
            !pane()
              .querySelector(".ai-history-popover")
              ?.textContent?.includes("请保留这条指令"),
          "Locked chat hides all content and labels",
        );
        pane().querySelector<HTMLButtonElement>(".ai-history-trigger")!.click();
        assert(
          pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!
            .disabled,
          "Locked composer cannot send",
        );
        delayed.release();
        await settle();
        session.room.roomCapabilities.value = {
          ...session.room.roomCapabilities.value,
          can_edit: true,
        };
        session.room.yjs.writeEnabled.value = true;
        await settle();
      } else if (scenario === "canvas-assistant-toggle") {
        setAssistantEnabled(false);
        await settle();
        await waitFor(
          () =>
            !document.querySelector(".canvas-assistant-orb,.ai-workspace-pane"),
          "assistant disable transition",
        );
        assert(
          !assistantEnabled.value &&
            !document.querySelector(".canvas-assistant-orb,.ai-workspace-pane"),
          "Disabling hides entry and panel",
        );
        assert(
          localStorage.getItem("constella.ai.assistant.enabled.v1") === "false",
          "Preference persists locally",
        );
        delayed.release();
        await settle();
        setAssistantEnabled(true);
        await settle();
        document
          .querySelector<HTMLButtonElement>(".canvas-assistant-orb")!
          .click();
        await waitFor(
          () =>
            document
              .querySelector(".canvas-assistant")
              ?.getAttribute("data-motion-state") === "open",
          "re-enabled assistant",
        );
      } else if (scenario === "text-shared-conversation") {
        const id = taskIdentity();
        await session.open("first");
        await settle();
        assert(
          taskIdentity() === id && session.requests.length === 1,
          "Editor shares the same live conversation",
        );
        button("停止", pane()).click();
        delayed.release();
        await settle();
      } else {
        button("停止", pane()).click();
        delayed.release();
        await settle();
      }
      assert(
        session.requests[0]!.signal.aborted &&
          pane().querySelector(".ai-draft-body")?.textContent?.trim() ===
            "已收到首段",
        "Stop aborts and retains the received prefix",
      );
      assert(
        !pane().textContent?.includes("迟到尾段") &&
          session.graphWrites() === 0,
        "Late fragments cannot alter retained drafts or shared data",
      );
      return {
        scenario,
        passed: true,
        partialBodyRetained: true,
        lateTailIgnored: true,
        aborted: true,
        generationRequests: 1,
        graphWrites: 0,
      };
    } finally {
      delayed.release();
      setAssistantEnabled(true);
      await session.close();
    }
  }
  if (
    [
      "text-editor-workspace",
      "markdown-editor-workspace",
      "text-selection-stale",
    ].includes(scenario)
  ) {
    const kind = scenario.startsWith("markdown") ? "markdown" : "text",
      session = await mount();
    try {
      await editorEntry(session, kind);
      if (innerWidth > 900) {
        const dialog = document.querySelector(
          kind === "text" ? ".text-next-dialog" : ".md-next-dialog",
        )!;
        const gap =
          document.querySelector(".canvas-assistant")!.getBoundingClientRect()
            .left - dialog.getBoundingClientRect().right;
        assert(
          gap >= 19.5,
          kind + " editor needs room beside the assistant: " + gap,
        );
      }
      assert(
        pane()
          .querySelector(".ai-material-chip")
          ?.textContent?.includes("选段") && session.requests.length === 0,
        "Editor exposes a captured passage without sending",
      );
      const id = taskIdentity(),
        editor = document.querySelector(
          kind === "text" ? ".text-next-textarea" : ".md-next-editor",
        );
      if (scenario === "text-selection-stale") {
        session.room.doc
          .getMap("nodes")
          .get("first")
          .get("contentText")
          .insert(0, "协作更新：");
        await settle();
        await send();
        await waitFor(
          () => pane().textContent?.includes("选段已失效"),
          "stale passage",
        );
        assert(
          session.requests.length === 0,
          "Stale passages never silently expand to whole text",
        );
        return {
          scenario,
          passed: true,
          staleRangeBlocked: true,
          generationRequests: 0,
          applicationGraphWrites: 0,
        };
      }
      changeValue(
        pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!,
        "整理所选段落",
      );
      await settle();
      button("返回编辑", pane()).click();
      await waitFor(
        () =>
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "closed",
        "return to editor",
      );
      assert(
        document.querySelector(
          kind === "text" ? ".text-next-textarea" : ".md-next-editor",
        ) === editor,
        "Source editor stays mounted",
      );
      if (kind === "text") {
        const input = editor as HTMLTextAreaElement;
        assert(
          input.selectionStart === 11 &&
            input.selectionEnd === 15 &&
            input.selectionDirection === "backward",
          "Directed Text selection survives",
        );
      } else
        assert(
          window.getSelection()?.toString() === "beta",
          "Muya selection survives",
        );
      document
        .querySelector<HTMLButtonElement>(".canvas-assistant-orb")!
        .click();
      await waitFor(
        () =>
          document
            .querySelector(".canvas-assistant")
            ?.getAttribute("data-motion-state") === "open",
        "reopen companion",
      );
      assert(
        taskIdentity() === id &&
          pane().querySelector<HTMLTextAreaElement>(".ai-instruction")!
            .value === "整理所选段落",
        "Reopening retains task and prompt",
      );
      await send("整理所选段落");
      await waitFor(() => session.requests.length === 1, "editor send");
      const input = JSON.parse(
        session.requests[0]!.request.messages[1]!.content,
      );
      assert(
        input.materials.length === 1 &&
          input.materials[0].text === "beta" &&
          session.graphWrites() === 0,
        "Only exact passage is sent with no graph write",
      );
      return {
        scenario,
        passed: true,
        exactPassage: "beta",
        sameEditor: true,
        selectionRestored: true,
        oneSend: true,
        graphWrites: 0,
      };
    } finally {
      await session.close();
    }
  }
  throw Error("Unknown AI workspace integration scenario: " + scenario);
}
