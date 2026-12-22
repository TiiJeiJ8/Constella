import { createApp, defineComponent, h, nextTick, ref } from "vue";
import VueKonva from "vue-konva";
import CanvasView from "../src/views/CanvasView.vue";
import SettingsPanel from "../src/components/base/SettingsPanel.vue";
import { i18n } from "../src/locales";
import { registerPlugins } from "../src/plugins/register";
import {
  fixtureRooms,
  useCanvasRoom as fixtureRoom,
} from "./validate-hover-preview-view-room";
import { apiService } from "../src/services/api";
import {
  clearAuthStorage,
  expireAuthStorage,
  setAuthTokens,
  setStoredUser,
} from "../src/utils/storage";
import {
  aiRuntimeTemplates,
  ensureAiRuntime,
  getAiProviderStore,
} from "../src/features/ai/runtime";
import { currentAiIdentity } from "../src/features/ai/identity";
import { aiRoomTasks } from "../src/features/ai/roomTasksRuntime";
import "../src/style.css";

export function useCanvasRoom(options: any) {
  const room = fixtureRoom(options);
  Object.assign(room.awareness, {
    updateViewMode() {},
    updateHoveredNode() {},
  });
  room.refreshRoomPermissions = async () => true;
  return room;
}

function assert(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
async function settle() {
  await nextTick();
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
}
async function until(check: () => unknown, label: string) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Error("Web provider UI timeout: " + label);
}
function revealControl(element: Element): void {
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  )
    if (parent instanceof HTMLDetailsElement) parent.open = true;
}
function button(
  text: string,
  parent: ParentNode = document,
): HTMLButtonElement {
  const result = [...parent.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) =>
      item.textContent?.trim() === text ||
      item.getAttribute("aria-label") === text,
  );
  assert(result, "Expected visible button: " + text);
  revealControl(result);
  return result;
}
function change(
  selector: string,
  value: string,
  parent: ParentNode = document,
) {
  const input = parent.querySelector<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >(selector);
  assert(input, "Expected formal input: " + selector);
  revealControl(input);
  input.value = value;
  input.dispatchEvent(
    new Event(input instanceof HTMLSelectElement ? "change" : "input", {
      bubbles: true,
    }),
  );
}
function pane(): HTMLElement {
  const result = [
    ...document.querySelectorAll<HTMLElement>(".ai-workspace-pane"),
  ].find((item) => item.getBoundingClientRect().width > 0);
  assert(result, "Expected visible formal AI pane");
  return result;
}

let mounted: ReturnType<typeof createApp> | null = null;
let view: any;
let room: any;
let host: HTMLElement | null = null;
const settingsOpen = ref(false);
const roomId = "ai-provider-web-fixture";
const renderingErrors: string[] = [];
let writes = 0;

async function authenticate(origin: string, userId: string) {
  localStorage.setItem("serverUrl", origin);
  apiService.setBaseUrl(origin);
  setAuthTokens({ accessToken: "synthetic-auth-" + userId });
  setStoredUser({ id: userId, username: "synthetic-" + userId });
  await ensureAiRuntime();
  assert(
    currentAiIdentity.value?.userId === userId,
    "Runtime must verify the account over actual local HTTP",
  );
  assert(
    getAiProviderStore(),
    "Authenticated runtime must open its Web provider store",
  );
}
async function mount() {
  host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0";
  document.body.append(host);
  const Root = defineComponent({
    setup: () => () => [
      h(CanvasView, {
        ref: (value: unknown) => {
          view = value;
        },
        roomId,
      }),
      h(SettingsPanel, {
        modelValue: settingsOpen.value,
        initialCategory: "ai",
        "onUpdate:modelValue": (value: boolean) => {
          settingsOpen.value = value;
        },
      }),
    ],
  });
  mounted = createApp(Root).use(i18n).use(VueKonva);
  mounted.config.errorHandler = (error) => renderingErrors.push(String(error));
  mounted.mount(host);
  room = fixtureRooms.get(roomId);
  assert(room, "Formal Canvas must create the synthetic Y.Doc room");
  room.doc.transact(() => {
    for (const [id, kind, data, x] of [
      [
        "first",
        "text",
        "合成材料 Alpha beta gamma。发布前核对登录与断网恢复。",
        130,
      ],
      [
        "second",
        "markdown",
        "# 合成进展\n\nAlpha beta gamma。登录已验证，断网恢复待验证。",
        490,
      ],
    ] as const)
      room.nodes.createNode({
        id,
        x,
        y: 180,
        width: 265,
        height: 155,
        fill: "#f4f5fa",
        stroke: "#aab3ce",
        content: { kind, data, displayMode: "full" },
      });
    room.edges.createEdge({
      sourceId: "first",
      targetId: "second",
      label: "上线前核对",
      type: "straight",
      color: "#667eea",
      strokeWidth: 2,
      startArrow: "none",
      endArrow: "arrow",
      relationKind: "parent-child",
    });
  });
  writes = 0;
  room.doc.getMap("nodes").observeDeep(() => writes++);
  room.doc.getMap("edges").observeDeep(() => writes++);
  await settle();
  assert(
    !renderingErrors.length,
    "Components must mount without exceptions: " + renderingErrors.join(";"),
  );
}
function unmount() {
  settingsOpen.value = false;
  mounted?.unmount();
  mounted = null;
  host?.remove();
  host = null;
}

export async function setup(origin: string, userId = "web-user-a") {
  assert(
    typeof window.electron === "undefined",
    "Web test must expose no Electron bridge",
  );
  localStorage.setItem(
    "settings",
    JSON.stringify({
      language: "zh-CN",
      theme: "light",
      avatar:
        "data:image/svg+xml," +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#667eea"/></svg>',
        ),
    }),
  );
  await authenticate(origin, userId);
  i18n.global.locale.value = "zh-CN";
  await registerPlugins();
  await mount();
  return snapshot();
}
export async function openSettings() {
  settingsOpen.value = true;
  await settle();
  await until(
    () =>
      document.querySelector('.ai-provider-settings [name="connection-name"]'),
    "formal provider settings",
  );
  assert(
    document
      .querySelector(".ai-provider-settings")
      ?.textContent?.includes("Web 的 API Key 仅保留在本页内存"),
    "Settings must explain Web memory and CORS requirements",
  );
}
export async function closeSettings() {
  document
    .querySelector<HTMLButtonElement>(".settings-panel .close-btn")!
    .click();
  await settle();
  await until(
    () => !document.querySelector(".settings-overlay"),
    "settings close",
  );
}
export async function saveConnection(
  name: string,
  baseUrl: string,
  key: string,
) {
  document.querySelector<HTMLButtonElement>(".ai-add-connection")!.click();
  await nextTick();
  change('[name="connection-name"]', name);
  change('[name="base-url"]', baseUrl);
  change('[name="api-key"]', key);
  await nextTick();
  document.querySelector<HTMLButtonElement>(".ai-save-connection")!.click();
  await until(
    () =>
      getAiProviderStore()?.connections.value.find((item) => item.name === name)
        ?.catalogState === "complete",
    "saved connection complete catalog",
  );
  await settle();
  const connection = getAiProviderStore()!.connections.value.find(
    (item) => item.name === name,
  )!;
  assert(
    document.querySelector<HTMLInputElement>('[name="api-key"]')?.value === "",
    "Key input must clear after save",
  );
  assert(
    connection.models.length === 2 &&
      connection.models.every((model) => !model.enabled),
    "Catalog candidates start disabled",
  );
  assert(
    connection.persistence === "session",
    "Web key must remain session-only",
  );
  return {
    id: connection.id,
    models: connection.models.length,
    persistence: connection.persistence,
  };
}
export async function selectConnection(id: string) {
  document
    .querySelector<HTMLButtonElement>(
      '.ai-connection-card[data-connection-id="' + id + '"]',
    )!
    .click();
  await settle();
}
export async function replaceKey(id: string, key: string) {
  await selectConnection(id);
  change('[name="api-key"]', key);
  await nextTick();
  document.querySelector<HTMLButtonElement>(".ai-save-connection")!.click();
  await until(() => {
    const connection = getAiProviderStore()?.connections.value.find(
      (item) => item.id === id,
    );
    return connection?.hasKey && connection.catalogState === "complete";
  }, "new key reverified catalog");
  await settle();
  assert(
    document.querySelector<HTMLInputElement>('[name="api-key"]')?.value === "",
    "Replacement key input must clear",
  );
}
export async function enableModel(modelId: string, makeDefault = false) {
  const row = document.querySelector<HTMLElement>(
    '.ai-model-row[data-model-id="' + modelId + '"]',
  );
  assert(row, "Model row must exist");
  const checkbox = row.querySelector<HTMLInputElement>(
    'input[type="checkbox"]',
  )!;
  if (!checkbox.checked) checkbox.click();
  await nextTick();
  if (makeDefault)
    row.querySelector<HTMLButtonElement>(".ai-default-model")!.click();
  await settle();
}
export async function addManualModel(modelId: string) {
  change('[name="manual-model-id"]', modelId);
  await nextTick();
  button("添加模型", document.querySelector(".ai-provider-models")!).click();
  await settle();
  assert(
    document.querySelector('.ai-model-row[data-model-id="' + modelId + '"]'),
    "Manual model must appear in the real UI",
  );
}
export async function prepareTest(modelId: string) {
  const control = document.querySelector<HTMLButtonElement>(
    '.ai-model-row[data-model-id="' + modelId + '"] .ai-test-model',
  )!;
  revealControl(control);
  control.click();
  await settle();
  const details = document.querySelector(".ai-provider-test-confirm")!;
  assert(details, "Test must open the cost and complete-message review");
  const blocks = details.querySelectorAll("pre");
  return JSON.stringify(JSON.parse(blocks[blocks.length - 1]!.textContent!));
}
export async function cancelTest() {
  document.querySelector<HTMLButtonElement>(".ai-cancel-test")!.click();
  await settle();
}
export async function confirmTest() {
  const confirm =
    document.querySelector<HTMLButtonElement>(".ai-confirm-test")!;
  confirm.click();
  confirm.click();
  await until(
    () =>
      document
        .querySelector(".ai-model-row")
        ?.textContent?.includes("文字测试通过"),
    "confirmed model test",
  );
}
function fire(id: string, type: string, shiftKey = false) {
  const stage = view.$refs.canvasStageRef.getStage();
  const node = stage.findOne((item: any) => item.getAttr("nodeId") === id);
  assert(node, "Expected formal canvas node: " + id);
  node.fire(type, { evt: new MouseEvent(type, { button: 0, shiftKey }) });
}
async function preview() {
  const workspace = aiRoomTasks.workspace(roomId)!;
  await until(
    () => workspace.activeTask()?.phase === "ready",
    "internally prepared configured request",
  );
  const body = workspace.activeTask()!.preview!.request.body;
  change(".ai-instruction", workspace.activeTask()!.taskText);
  await settle();
  assert(
    !pane().textContent?.includes("本地演示"),
    "Configured tasks must use the production provider runtime",
  );
  assert(
    pane().dataset.activeTaskId === workspace.activeTask()!.id,
    "The prepared task is visible in the assistant",
  );
  return {
    body,
    taskId: pane().dataset.activeTaskId,
    model: JSON.parse(body).model,
  };
}
export async function beginCanvasTask(
  modelKey?: string,
  reasoningLevel?: string,
) {
  fire("first", "click");
  fire("second", "click", true);
  await settle();
  if (
    document
      .querySelector(".canvas-assistant")
      ?.getAttribute("data-motion-state") !== "open"
  )
    document.querySelector<HTMLButtonElement>(".canvas-assistant-orb")!.click();
  await settle();
  await until(
    () =>
      document
        .querySelector(".canvas-assistant")
        ?.getAttribute("data-motion-state") === "open",
    "AI panel transition",
  );
  await aiRoomTasks
    .workspace(roomId)!
    .createTask([{ nodeId: "first" }, { nodeId: "second" }], "canvas", {
      task: "整理所选材料",
      modelId: modelKey,
      ...(reasoningLevel ? { reasoningLevel: reasoningLevel as any } : {}),
    });
  const prepared = await preview();
  assert(
    JSON.parse(JSON.parse(prepared.body).messages[1].content).materials
      .length === 2,
    "Canvas task must contain the two selected supported materials",
  );
  return prepared;
}
export async function showPanel() {
  document.querySelector<HTMLButtonElement>(".canvas-assistant-orb")!.click();
  await until(
    () =>
      document
        .querySelector(".canvas-assistant")
        ?.getAttribute("data-motion-state") === "open",
    "AI panel transition",
  );
  await settle();
}
export async function beginFiveMarkdownTask(modelKey: string) {
  const ids = Array.from({ length: 5 }, (_, i) => "flash-note-" + i);
  room.doc.transact(() => {
    for (const [index, id] of ids.entries())
      room.nodes.createNode({
        id,
        x: 100 + index * 145,
        y: 400,
        width: 135,
        height: 100,
        fill: "#f4f5fa",
        stroke: "#aab3ce",
        content: {
          kind: "markdown",
          data: "# 简短材料 " + (index + 1) + "\n\n一项已确认，另一项待核实。",
        },
      });
  });
  writes = 0;
  await settle();
  for (const [index, id] of ids.entries()) fire(id, "click", index !== 0);
  await settle();
  if (!document.querySelector('.canvas-assistant[aria-hidden="false"]'))
    await showPanel();
  const workspace = aiRoomTasks.workspace(roomId)!;
  await workspace.createTask(
    ids.map((nodeId) => ({ nodeId })),
    "canvas",
    { task: "归纳五份短 Markdown 材料", modelId: modelKey },
  );
  const result = await preview();
  assert(
    workspace.activeTask()!.preview?.request.usage.overLimit === false,
    "Five short notes fit the configured context",
  );
  return result;
}
export async function confirmTask() {
  const confirm = pane().querySelector<HTMLButtonElement>(".ai-send-button")!;
  confirm.click();
  confirm.click();
  await until(
    () => pane().textContent?.includes("web-generated-first"),
    "real HTTP SSE initial body",
  );
}
export async function beginRejectedReasoning() {
  if (
    document
      .querySelector(".canvas-assistant")
      ?.getAttribute("data-motion-state") !== "open"
  )
    await showPanel();
  const pill = pane().querySelector<HTMLButtonElement>(
    ".ai-model-reasoning-trigger",
  )!;
  pill.click();
  await settle();
  const range = pane().querySelector<HTMLInputElement>(".ai-reasoning-range")!;
  range.dispatchEvent(
    new KeyboardEvent("keydown", { key: "End", bubbles: true }),
  );
  await settle();
  assert(
    range.getAttribute("aria-valuetext") === "最高",
    "Max reasoning is selectable",
  );
  pill.click();
  await settle();
  const modelKey = getAiProviderStore()!.defaultModelKey.value!;
  await aiRoomTasks
    .workspace(roomId)!
    .createTask([{ nodeId: "first" }], "canvas", {
      task: "Synthetic reasoning rejection",
      modelId: modelKey,
      reasoningLevel: "max",
    });
  return preview();
}
export async function inspectReasoningOptions() {
  await showPanel();
  const model = getAiProviderStore()!.resolveModel(
    getAiProviderStore()!.defaultModelKey.value!,
  )!;
  const button = pane().querySelector<HTMLButtonElement>(
    ".ai-model-reasoning-trigger",
  )!;
  button.click();
  await settle();
  const range = pane().querySelector<HTMLInputElement>(".ai-reasoning-range")!;
  const available = [];
  for (const key of ["Home", "ArrowRight", "ArrowRight", "ArrowRight"]) {
    range.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await settle();
    available.push(range.getAttribute("aria-valuetext"));
  }
  return { available, modelMappings: model.reasoningEffortOptions };
}
export async function finishTask(taskId: string) {
  await until(
    () => pane().textContent?.includes("web-generated-first-complete"),
    "real HTTP SSE completed body",
  );
  assert(
    pane().dataset.activeTaskId === taskId,
    "Generation must retain its task",
  );
  return {
    body: pane().querySelector(".ai-draft-body")?.textContent?.trim(),
    writes,
  };
}
export async function stopTask() {
  button("停止", pane()).click();
  await until(
    () =>
      pane().textContent?.includes("已停止生成") &&
      ![...pane().querySelectorAll("button")].some(
        (item) => item.textContent?.trim() === "停止",
      ),
    "stopped draft status",
  );
  assert(
    pane().querySelector(".ai-draft-body")?.textContent?.trim() ===
      "web-generated-first",
    "Stop must preserve the valid received prefix",
  );
  return {
    body: pane().querySelector(".ai-draft-body")?.textContent?.trim(),
    writes,
  };
}
export async function stoppedSnapshot() {
  await settle();
  return {
    body: pane().querySelector(".ai-draft-body")?.textContent?.trim(),
    status: pane().querySelector(".ai-result-status")?.textContent,
    stopped: pane().textContent?.includes("已停止"),
    writes,
  };
}
export async function saveTemplate() {
  change(".ai-instruction", "只列出材料中明确存在的结论。");
  button("对话选项", pane()).click();
  await settle();
  button("保存为模板", pane()).click();
  await settle();
  const review = pane().querySelector<HTMLElement>(".ai-save-template")!;
  change("input", "Web 合成个人模板", review);
  await settle();
  button("保存", review).click();
  await settle();
  assert(
    aiRuntimeTemplates.templates.value.some(
      (item) => item.name === "Web 合成个人模板",
    ),
    "Reviewed personal template must be saved",
  );
}
export async function verifyStoredMetadataWithoutKey(id: string) {
  await selectConnection(id);
  const connection = getAiProviderStore()!.connections.value.find(
    (item) => item.id === id,
  )!;
  assert(
    !connection.hasKey && connection.persistence === "none",
    "Web reload must lose the usable key",
  );
  assert(
    connection.models.find((model) => model.id === "shared-model")?.enabled,
    "Enabled model preference must persist",
  );
  assert(
    connection.models.find((model) => model.id === "manual-model")?.manual,
    "Manual model metadata must persist",
  );
  assert(
    getAiProviderStore()!.defaultModelKey.value ===
      JSON.stringify([id, "shared-model"]),
    "Default identity must persist",
  );
  assert(
    !getAiProviderStore()!.resolveModel(JSON.stringify([id, "shared-model"])),
    "Unkeyed default must not send",
  );
  assert(
    document.querySelector<HTMLButtonElement>(".ai-refresh-models")!.disabled,
    "Model refresh requires a new key",
  );
  assert(
    document.querySelector<HTMLButtonElement>(".ai-test-model")!.disabled,
    "Model test requires a new key",
  );
  assert(
    aiRuntimeTemplates.templates.value.some(
      (item) => item.name === "Web 合成个人模板",
    ),
    "Personal template must survive browser reload",
  );
  return snapshot();
}
export async function beginEditorTask(kind: "text" | "markdown") {
  const nodeId = kind === "text" ? "first" : "second";
  for (const type of ["click", "click", "dblclick"]) fire(nodeId, type);
  const selector = kind === "text" ? ".text-next-ai-ask" : ".md-next-ai-ask";
  await until(() => {
    const target = document.querySelector<HTMLButtonElement>(selector);
    return target && !target.disabled;
  }, kind + " full text AI button");
  document.querySelector<HTMLButtonElement>(selector)!.dispatchEvent(
    new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    }),
  );
  await until(
    () =>
      document
        .querySelector(".canvas-assistant")
        ?.getAttribute("data-motion-state") === "open",
    kind + " formal floating AI pane",
  );
  const prepared = await preview();
  const input = JSON.parse(JSON.parse(prepared.body).messages[1].content);
  assert(
    input.materials.length === 1 &&
      input.materials[0].text.includes("Alpha beta gamma"),
    "Editor must submit the captured full text through the real model",
  );
  return prepared;
}
export async function closeEditor(kind: "text" | "markdown") {
  document
    .querySelector<HTMLButtonElement>(
      kind === "text" ? ".text-next-close" : ".md-next-close",
    )!
    .click();
  await settle();
  await until(
    () =>
      !document.querySelector(
        kind === "text" ? ".text-next-textarea" : ".md-next-editor",
      ),
    "editor close",
  );
}
export async function switchIdentity(origin: string, userId: string) {
  unmount();
  clearAuthStorage();
  await authenticate(origin, userId);
  await mount();
  return snapshot();
}
export async function expireAndUnmount() {
  const taskId = pane().dataset.activeTaskId;
  const draft = pane().querySelector(".ai-draft-body")?.textContent;
  assert(
    taskId && draft,
    "Expiry recovery must begin with a real generated draft",
  );
  expireAuthStorage();
  await settle();
  assert(
    pane().textContent?.includes("对话暂不可用"),
    "Expiry must lock the real chat",
  );
  assert(
    !pane().querySelector(".ai-draft-body") &&
      !pane().querySelector(".ai-request-details"),
    "Expired UI must hide draft and reviewed body",
  );
  unmount();
  await settle();
  return { taskId, draft };
}
export async function reauthenticateAndRemount(
  origin: string,
  userId = "web-user-a",
) {
  await authenticate(origin, userId);
  await mount();
  await showPanel();
  return snapshot();
}
export async function verifyRecoveredDraft(expected: {
  taskId: string;
  draft: string;
}) {
  await until(
    () => pane().dataset.activeTaskId === expected.taskId,
    "same member draft restored after Canvas remount",
  );
  await until(
    () =>
      pane().querySelector(".ai-draft-body")?.textContent === expected.draft,
    "same member draft unlocked",
  );
  assert(
    !pane().querySelector(".ai-confirm-button"),
    "Recovered chat has no reusable confirmation control",
  );
  const confirm = pane().querySelector<HTMLButtonElement>(".ai-confirm-button");
  assert(
    !confirm || confirm.disabled,
    "Recovered old confirmation must not send",
  );
  assert(
    getAiProviderStore()!.connections.value.every(
      (connection) => !connection.hasKey,
    ),
    "Reauthentication must require new Web keys",
  );
  return {
    taskPreserved: true,
    draftPreserved: true,
    previousPreviewDiscarded: true,
    oldConfirmDisabled: true,
    webKeysCleared: true,
    writes,
  };
}
export async function verifyNoRecoveredTasks() {
  await settle();
  await until(
    () => !pane().dataset.activeTaskId,
    "changed member has no active recovered task",
  );
  button("对话历史", pane()).click();
  await until(
    () => pane().querySelector(".ai-history-empty"),
    "changed member has no recovered conversations",
  );
  button("对话历史", pane()).click();
  assert(
    !pane().querySelector(".ai-draft-body") &&
      !pane().querySelector(".ai-request-details"),
    "Changed member must not recover private draft or confirmation",
  );
  return {
    tasks: 0,
    draftHidden: true,
    previousPreviewDiscarded: true,
    writes,
  };
}
export function checkStorageNoKeys(keys: string[]) {
  const stored = JSON.stringify({
    local: { ...localStorage },
    session: { ...sessionStorage },
  });
  assert(
    keys.every((key) => !stored.includes(key)),
    "No synthetic AI key may appear in browser persisted storage",
  );
  return { containsApiKeys: false };
}
export function snapshot() {
  const store = getAiProviderStore();
  return {
    desktop: typeof window.electron !== "undefined",
    identity: currentAiIdentity.value && {
      serviceId: currentAiIdentity.value.serviceId,
      userId: currentAiIdentity.value.userId,
    },
    writes,
    renderingErrors: [...renderingErrors],
    defaultKey: store?.defaultModelKey.value,
    templates: aiRuntimeTemplates.templates.value.map(({ name, task }) => ({
      name,
      task,
    })),
    connections:
      store?.connections.value.map((connection) => ({
        id: connection.id,
        name: connection.name,
        hasKey: connection.hasKey,
        persistence: connection.persistence,
        catalogState: connection.catalogState,
        models: connection.models.map((model) => ({
          id: model.id,
          manual: model.manual,
          enabled: model.enabled,
          available: model.available,
          contextLimit: model.contextLimit,
          maxOutputTokens: model.maxOutputTokens,
          temperature: model.temperature,
          temperatureSupported: model.temperatureSupported,
          reasoningEffortOptions: model.reasoningEffortOptions
            ? { ...model.reasoningEffortOptions }
            : undefined,
        })),
      })) || [],
  };
}
