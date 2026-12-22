import { reactive, readonly, ref, shallowReactive } from "vue";
import { deriveDocumentTitle } from "../../utils/documentText";
import { collectMaterials } from "./materials";
import {
  loadBuiltinAiAdapter,
  type AiTextRange,
  type NodeAiAdapter,
} from "../../plugins/aiRegistry";
import { createDraftStream, type DraftSnapshot } from "./draftStream";
import { consumeChatStream } from "./chatStream";
import { checkMarkdownFormat } from "./markdownFormat";
import type { AiAdoptionOperation, AiSourceReference } from "./adoption";
import {
  builtinAiTemplates,
  createAiTemplateLibrary,
  type AiTemplateLibrary,
} from "./templates";
import {
  defaultReasoningEffortOptions,
  prepareGeneration,
  simulationModels,
  type DraftFormat,
  type ReasoningLevel,
  type GenerationModel,
  type GenerationInput,
  type PreparedGeneration,
  type GenerationHistoryMessage,
} from "./request";

export interface AiGraphNode {
  id: string;
  kind: string;
  document: string;
}
export interface AiGraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relationKind?: unknown;
  startArrow?: unknown;
  endArrow?: unknown;
  label?: string;
}
export interface AiGraphSnapshot {
  nodes: AiGraphNode[];
  edges: AiGraphEdge[];
  generation?: object;
}
export interface AiSelection {
  nodeId: string;
  range?: AiTextRange;
}
export interface AiChatTransport {
  stream(
    request: PreparedGeneration,
    signal: AbortSignal,
  ): AsyncIterable<Uint8Array>;
}
export interface AiWorkspaceModelOption {
  key: string;
  label: string;
  model: GenerationModel | null;
  reason: string;
}
export interface AiWorkspaceModelSource {
  models(): readonly AiWorkspaceModelOption[];
  defaultKey(): string | null;
  resolve(key: string): GenerationModel | null;
  isCurrent(model: Readonly<GenerationModel>): boolean;
}
export interface AiTaskPreview {
  version: number;
  request: PreparedGeneration;
  collection: ReturnType<typeof collectMaterials>;
}
export interface AiContextUsage {
  state: "ready" | "unknown" | "over-limit";
  used: number;
  limit: number | null;
  percent: number | null;
  overLimit: boolean;
}
export interface AiContextEstimateInput {
  text: string;
  selections: AiSelection[];
  modelId: string;
  format: DraftFormat;
  reasoningLevel: ReasoningLevel | null;
  parentTaskId?: string;
  focusNodeId?: string;
}
export interface AiWorkspaceTask {
  id: string;
  roomId: string;
  origin: "canvas" | "editor";
  selections: AiSelection[];
  format: DraftFormat;
  taskText: string;
  modelId: string;
  reasoningLevel: ReasoningLevel | null;
  preview: AiTaskPreview | null;
  draft: DraftSnapshot | null;
  phase:
    | "preparing"
    | "ready"
    | "stale"
    | "running"
    | "complete"
    | "stopped"
    | "failed";
  error: string;
  sourceChangedAfterSend: boolean;
  generatedCount: number;
  focusNodeId?: string;
  locked: boolean;
  confirmationPending: boolean;
  conversationId?: string;
  sentAt?: number;
  // Failed turns stay visible but cannot be the parent of a model request.
  previousTurnId?: string;
  parentTaskId?: string;
  history?: GenerationHistoryMessage[];
  contextSources?: AiSourceReference[];
  reviewedBody?: string;
  adoption?: AiAdoptionOperation;
}
export interface AiWorkspaceAdoption {
  prepare(input: {
    body: string;
    kind: DraftFormat;
    sources: AiSourceReference[];
    parentId: string | null;
  }): AiAdoptionOperation;
  commit(operation: AiAdoptionOperation): Promise<void>;
  cancel(): void;
}
export interface AiWorkspaceLockedState {
  roomId: string;
  activeTaskId: string | null;
  previewVersion: number;
  tasks: AiWorkspaceTask[];
  sentPreviews: {
    taskId: string;
    preview: AiTaskPreview;
    generation: object | undefined;
  }[];
  adapters: [string, NodeAiAdapter][];
}
export interface AiWorkspaceOptions {
  roomId: string;
  readGraph: () => AiGraphSnapshot;
  canGenerate: () => boolean;
  checkAccess: () => Promise<boolean>;
  loadAdapter?: (
    kind: string,
  ) => Promise<{ adapter: NodeAiAdapter } | { reason: string }>;
  transport?: AiChatTransport;
  templateLibrary?: AiTemplateLibrary;
  modelSource?: AiWorkspaceModelSource;
  onDiscard?: (taskId: string) => void;
  adoption?: AiWorkspaceAdoption;
}
function makeSimulation(): AiChatTransport {
  const encoder = new TextEncoder();
  return {
    async *stream(request, signal) {
      const userMessage = [...request.messages]
        .reverse()
        .find((message) => message.role === "user");
      const input = userMessage
        ? (JSON.parse(userMessage.content) as GenerationInput)
        : null;
      const content = JSON.stringify({
        body: `[本地模拟结果 / Local simulation]\n${input?.materials.map((material, index) => `${index + 1}. ${material.text}`).join("\n") || ""}`,
      });
      const events = [
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: content.slice(0, 17) }, finish_reason: null }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: content.slice(17) }, finish_reason: "stop" }] })}\n\n`,
        "data: [DONE]\n\n",
      ];
      for (const event of events) {
        if (signal.aborted) return;
        const bytes = encoder.encode(event);
        for (let offset = 0; offset < bytes.length; offset += 9) {
          if (signal.aborted) return;
          yield bytes.slice(offset, offset + 9);
          await new Promise((resolve) => setTimeout(resolve, 6));
        }
      }
    },
  };
}
function createId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ||
    `ai-${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

function sourceTitle(node: AiGraphNode): string {
  const title =
    node.kind === "markdown"
      ? deriveDocumentTitle(node.document, "Markdown")
      : node.document.trim().split(/\r?\n/, 1)[0];
  return title?.trim().slice(0, 42) || node.kind || "…";
}
function contentRevision(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++)
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return hash >>> 0;
}

export function createAiWorkspace(options: AiWorkspaceOptions) {
  const tasks = ref<AiWorkspaceTask[]>([]),
    activeTaskId = ref<string | null>(null);
  const templates = options.templateLibrary || createAiTemplateLibrary(false);
  const inFlight = new Map<string, symbol>();
  const confirming = new Map<string, symbol>();
  const running = new Map<
    string,
    {
      controller: AbortController;
      stream: ReturnType<typeof createDraftStream>;
      token: symbol;
    }
  >();
  const consumed = new Set<number>(),
    revisions = new Map<string, number>(),
    adapterCache = new Map<string, NodeAiAdapter>();
  const generations = new Map<number, object | undefined>();
  const sentPreviews = shallowReactive(new Map<string, AiTaskPreview>());
  let pendingSend: symbol | null = null;
  const loadAdapter = options.loadAdapter || loadBuiltinAiAdapter,
    transport = options.transport || makeSimulation();
  const modelSource: AiWorkspaceModelSource = options.modelSource || {
    models: () =>
      simulationModels.map((model) => ({
        key: model.model,
        label: model.model,
        model,
        reason: "",
      })),
    defaultKey: () => simulationModels[0]!.model,
    resolve: (key) =>
      simulationModels.find((model) => model.model === key) || null,
    isCurrent: (model) =>
      simulationModels.some(
        (item) => item.model === model.model && item.version === model.version,
      ),
  };
  let previewVersion = 0;
  const graphRevision = ref(0);
  const getTask = (id: string) => tasks.value.find((task) => task.id === id);
  const activeTask = () => getTask(activeTaskId.value || "") || null;

  async function loadAdapters(selections: AiSelection[]) {
    const graph = options.readGraph();
    const pairs = await Promise.all(
      [
        ...new Set(
          selections
            .map(
              (selection) =>
                graph.nodes.find((node) => node.id === selection.nodeId)?.kind,
            )
            .filter((kind): kind is string => Boolean(kind)),
        ),
      ].map(async (kind) => [kind, await loadAdapter(kind)] as const),
    );
    const adapters = new Map<string, NodeAiAdapter>();
    for (const [kind, result] of pairs) {
      if ("adapter" in result) {
        adapters.set(kind, result.adapter);
        adapterCache.set(kind, result.adapter);
      } else adapterCache.delete(kind);
    }
    return adapters;
  }
  function collectNow(
    task: AiWorkspaceTask,
    adapters: Map<string, NodeAiAdapter>,
  ) {
    const graph = options.readGraph();
    const collection = collectMaterials(
      task.selections,
      graph.nodes,
      graph.edges,
      adapters,
      task.focusNodeId,
    );
    return { graph, collection };
  }

  async function refresh(taskId: string): Promise<AiTaskPreview | null> {
    const task = getTask(taskId);
    if (
      !task ||
      task.phase === "running" ||
      task.adoption ||
      confirming.has(taskId) ||
      task.locked ||
      !options.canGenerate()
    )
      return task?.preview || null;
    const revision = (revisions.get(taskId) || 0) + 1;
    revisions.set(taskId, revision);
    task.preview = null;
    task.phase = "preparing";
    task.error = "";
    try {
      const adapters = await loadAdapters(task.selections);
      if (
        getTask(taskId) !== task ||
        revisions.get(taskId) !== revision ||
        task.locked ||
        !options.canGenerate()
      )
        return null;
      const { graph, collection } = collectNow(task, adapters);
      if (
        task.selections.some(
          (selection) =>
            selection.range &&
            collection.excluded.some(
              (item) => item.nodeId === selection.nodeId,
            ),
        )
      )
        throw Error("selection-invalid");
      if (
        task.selections.length &&
        !collection.materials.length &&
        !task.history?.length
      )
        throw Error(
          collection.excluded.map((item) => item.reason).join("; ") ||
            "Choose at least one supported Text or Markdown source.",
        );
      const model = modelSource.resolve(task.modelId);
      if (!model) throw Error("model-unavailable");
      const mappedEffort = task.reasoningLevel
        ? model.reasoningEffortOptions?.[task.reasoningLevel] ||
          defaultReasoningEffortOptions[task.reasoningLevel]
        : undefined;
      const requestModel = mappedEffort
        ? {
            ...model,
            reasoningEffort: mappedEffort,
            reasoningLevel: task.reasoningLevel!,
          }
        : model;
      const input: GenerationInput = {
        task: task.taskText.trim(),
        format: task.format,
        materials: collection.materials.map(({ ref, text }) => ({ ref, text })),
        relations: collection.relations.map(({ from, to, kind, label }) => ({
          from,
          to,
          kind,
          ...(label ? { label } : {}),
        })),
        ...(collection.focusRef === undefined
          ? {}
          : { focusRef: collection.focusRef }),
      };
      const request = prepareGeneration(input, requestModel, task.history);
      generations.set(++previewVersion, graph.generation);
      task.preview = { version: previewVersion, request, collection };
      task.phase = "ready";
      return task.preview;
    } catch (error) {
      if (getTask(taskId) !== task || revisions.get(taskId) !== revision)
        return null;
      task.preview = null;
      task.phase = "failed";
      task.error = error instanceof Error ? error.message : String(error);
      return null;
    }
  }

  function contextUsageFrom(
    request: PreparedGeneration | null,
  ): AiContextUsage {
    const used = request?.usage.total ?? 0;
    const limit = request?.target.contextLimit;
    if (!request || !limit)
      return {
        state: "unknown",
        used,
        limit: null,
        percent: null,
        overLimit: false,
      };
    const overLimit = request.usage.overLimit;
    return {
      state: overLimit ? "over-limit" : "ready",
      used,
      limit,
      percent: Math.min(100, Math.ceil((used / limit) * 100)),
      overLimit,
    };
  }

  async function estimateContextUsage(
    input: AiContextEstimateInput,
  ): Promise<AiContextUsage> {
    const model = modelSource.resolve(input.modelId);
    if (!model) return contextUsageFrom(null);
    const parent = input.parentTaskId ? getTask(input.parentTaskId) : undefined;
    const adapters = await loadAdapters(input.selections);
    const graph = options.readGraph();
    const collection = collectMaterials(
      input.selections,
      graph.nodes,
      graph.edges,
      adapters,
      input.focusNodeId,
    );
    const mappedEffort = input.reasoningLevel
      ? model.reasoningEffortOptions?.[input.reasoningLevel] ||
        defaultReasoningEffortOptions[input.reasoningLevel]
      : undefined;
    const requestModel = mappedEffort
      ? {
          ...model,
          reasoningEffort: mappedEffort,
          reasoningLevel: input.reasoningLevel!,
        }
      : model;
    const generationInput: GenerationInput = {
      task: input.text.trim() || "x",
      format: input.format,
      materials: collection.materials.map(({ ref, text }) => ({ ref, text })),
      relations: collection.relations.map(({ from, to, kind, label }) => ({
        from,
        to,
        kind,
        ...(label ? { label } : {}),
      })),
      ...(collection.focusRef === undefined
        ? {}
        : { focusRef: collection.focusRef }),
    };
    return contextUsageFrom(
      prepareGeneration(
        generationInput,
        requestModel,
        conversationHistory(parent),
      ),
    );
  }

  function conversationHistory(
    parent?: AiWorkspaceTask,
  ): GenerationHistoryMessage[] {
    const parentPreview = parent ? sentPreviews.get(parent.id) : undefined;
    const history: GenerationHistoryMessage[] =
      parent && parentPreview
        ? [
            ...parentPreview.request.messages.slice(1).map((message) => ({
              role: message.role as "user" | "assistant",
              content: message.content,
            })),
            {
              role: "assistant",
              content: JSON.stringify({
                body: parent.reviewedBody ?? parent.draft?.displayText ?? "",
              }),
            },
          ]
        : [];
    const visited = new Set<string>();
    let ancestor = parent;
    while (ancestor && !visited.has(ancestor.id)) {
      visited.add(ancestor.id);
      const sent = sentPreviews.get(ancestor.id);
      const index = sent ? sent.request.messages.length - 1 : -1;
      if (
        !ancestor.locked &&
        ancestor.draft?.canCopyBody &&
        history[index]?.role === "assistant"
      ) {
        history[index] = {
          role: "assistant",
          content: JSON.stringify({
            body: ancestor.reviewedBody ?? ancestor.draft.displayText,
          }),
        };
      }
      ancestor = ancestor.parentTaskId
        ? getTask(ancestor.parentTaskId)
        : undefined;
    }
    return history;
  }

  async function createTask(
    selections: AiSelection[],
    origin: AiWorkspaceTask["origin"],
    initial: {
      task?: string;
      format?: DraftFormat;
      parentTaskId?: string;
      editTaskId?: string;
      modelId?: string;
      reasoningLevel?: ReasoningLevel | null;
    } = {},
  ): Promise<string | null> {
    if (!options.canGenerate()) return null;
    const edited = initial.editTaskId ? getTask(initial.editTaskId) : undefined;
    if (
      initial.editTaskId &&
      (!edited?.conversationId ||
        edited.locked ||
        edited.phase === "running" ||
        edited.confirmationPending)
    )
      return null;
    const parentId = edited ? edited.parentTaskId : initial.parentTaskId;
    const parent = parentId ? getTask(parentId) : undefined;
    const parentPreview = parent ? sentPreviews.get(parent.id) : undefined;
    if (
      parentId &&
      (!parent ||
        parent.locked ||
        parent.phase === "running" ||
        !parentPreview ||
        !parent.draft?.canCopyBody ||
        !(parent.reviewedBody ?? parent.draft.displayText).trim())
    )
      return null;
    const history = conversationHistory(parent);
    const current = activeTask();
    const conversationId =
      edited?.conversationId ?? parent?.conversationId ?? parent?.id;
    // Keep unsuccessful attempts visible without adding them to the model's context.
    const previousTurnId = edited
      ? edited.previousTurnId
      : parent &&
          current?.parentTaskId === parent.id &&
          !current.draft?.canCopyBody
        ? current.id
        : undefined;
    const task: AiWorkspaceTask = reactive({
      id: createId(),
      roomId: options.roomId,
      conversationId,
      previousTurnId,
      origin: edited?.origin ?? origin,
      focusNodeId: edited?.focusNodeId,
      selections: (edited?.selections ?? selections).map((item) => ({
        ...item,
        ...(item.range ? { range: { ...item.range } } : {}),
      })),
      format: edited?.format ?? initial.format ?? "markdown",
      taskText: initial.task || builtinAiTemplates[0]!.task,
      modelId:
        initial.modelId || parent?.modelId || modelSource.defaultKey() || "",
      reasoningLevel:
        initial.reasoningLevel !== undefined
          ? initial.reasoningLevel
          : (parent?.reasoningLevel ?? null),
      ...(parent
        ? {
            parentTaskId: parent.id,
            history,
            contextSources: adoptionSources(parent.id).map((source) => ({
              ...source,
              viaSummary: true,
            })),
          }
        : {}),
      preview: null,
      draft: null,
      phase: "preparing",
      error: "",
      sourceChangedAfterSend: false,
      generatedCount: 0,
      locked: false,
      confirmationPending: false,
    });
    tasks.value = [...tasks.value, task];
    activeTaskId.value = task.id;
    await refresh(task.id);
    return task.id;
  }

  async function sendMessage(input: {
    text: string;
    selections: AiSelection[];
    origin?: AiWorkspaceTask["origin"];
    taskId?: string;
    editTaskId?: string;
    parentTaskId?: string;
    modelId?: string;
    format?: DraftFormat;
    reasoningLevel?: ReasoningLevel | null;
  }): Promise<string | null> {
    if (
      !input.text.trim() ||
      (input.editTaskId && input.taskId) ||
      !options.canGenerate() ||
      pendingSend ||
      inFlight.has(options.roomId)
    )
      return null;
    const reservation = Symbol("send");
    pendingSend = reservation;
    try {
      let task = input.taskId ? getTask(input.taskId) : undefined;
      if (task && (!editable(task) || task.generatedCount > 0)) return null;
      if (!task) {
        const id = await createTask(
          input.selections,
          input.origin || "canvas",
          {
            task: input.text.trim(),
            format: input.format,
            parentTaskId: input.parentTaskId,
            editTaskId: input.editTaskId,
            modelId: input.modelId,
            reasoningLevel: input.reasoningLevel,
          },
        );
        if (!id) return null;
        task = getTask(id);
        if (!task) return null;
        task.conversationId ||= task.id;
      } else {
        task.conversationId ||= task.id;
        task.taskText = input.text.trim();
        task.selections = input.selections.map((item) => ({
          ...item,
          ...(item.range ? { range: { ...item.range } } : {}),
        }));
        task.focusNodeId = task.selections.some(
          (item) => item.nodeId === task!.focusNodeId,
        )
          ? task.focusNodeId
          : undefined;
        if (input.modelId) task.modelId = input.modelId;
        if (input.reasoningLevel !== undefined)
          task.reasoningLevel = input.reasoningLevel;
        if (input.format) task.format = input.format;
        await refresh(task.id);
      }
      task.sentAt = Date.now();
      if (task.preview && task.phase === "ready" && options.canGenerate()) {
        const confirmation = confirm(task.id, task.preview.version);
        if (pendingSend === reservation) pendingSend = null;
        await confirmation;
      }
      return task.id;
    } finally {
      if (pendingSend === reservation) pendingSend = null;
    }
  }

  async function confirm(taskId: string, version: number): Promise<void> {
    const task = getTask(taskId),
      preview = task?.preview;
    if (
      !task ||
      task.locked ||
      task.adoption ||
      !preview ||
      preview.version !== version ||
      task.phase !== "ready" ||
      consumed.has(version) ||
      inFlight.has(task.roomId)
    )
      return;
    const token = Symbol(taskId);
    const revision = revisions.get(taskId);
    inFlight.set(task.roomId, token);
    confirming.set(taskId, token);
    consumed.add(version);
    task.confirmationPending = true;
    task.phase = "preparing";
    try {
      if (!options.canGenerate() || !(await options.checkAccess()))
        throw Error("permission-unavailable");
      if (
        inFlight.get(task.roomId) !== token ||
        getTask(taskId) !== task ||
        revisions.get(taskId) !== revision ||
        task.preview !== preview
      )
        return;
      const adapters = await loadAdapters(task.selections);
      if (
        inFlight.get(task.roomId) !== token ||
        getTask(taskId) !== task ||
        revisions.get(taskId) !== revision ||
        task.preview !== preview
      )
        return;
      const latest = collectNow(task, adapters);
      if (
        latest.graph.generation !== generations.get(version) ||
        latest.collection.fingerprint !== preview.collection.fingerprint
      ) {
        task.phase = "stale";
        task.preview = null;
        task.error = "source-changed";
        return;
      }
      if (
        !options.canGenerate() ||
        !(await options.checkAccess()) ||
        !options.canGenerate()
      )
        throw Error("permission-unavailable");
      if (
        inFlight.get(task.roomId) !== token ||
        getTask(taskId) !== task ||
        revisions.get(taskId) !== revision ||
        task.preview !== preview
      )
        return;
      const finalMaterials = collectNow(task, adapters);
      if (!modelSource.isCurrent(preview.request.target)) {
        task.phase = "stale";
        task.preview = null;
        task.error = "model-changed";
        return;
      }
      if (
        finalMaterials.graph.generation !== generations.get(version) ||
        finalMaterials.collection.fingerprint !== preview.collection.fingerprint
      ) {
        task.phase = "stale";
        task.preview = null;
        task.error = "source-changed";
        return;
      }
      if (preview.request.usage.overLimit) {
        task.phase = "failed";
        task.error = "context-limit";
        return;
      }
      const controller = new AbortController(),
        stream = createDraftStream(task.format, { allowPlainText: true });
      task.confirmationPending = false;
      sentPreviews.set(taskId, preview);
      running.set(task.id, { controller, stream, token });
      task.phase = "running";
      task.draft = null;
      task.reviewedBody = undefined;
      task.adoption = undefined;
      task.sourceChangedAfterSend = false;
      task.generatedCount++;
      const result = await consumeChatStream(
        transport.stream(preview.request, controller.signal),
        stream,
        controller.signal,
        (snapshot) => {
          if (running.get(task.id)?.token === token && getTask(taskId) === task)
            task.draft = snapshot;
        },
      );
      if (running.get(task.id)?.token !== token || getTask(taskId) !== task)
        return;
      task.draft = result;
      if (result.errorCode) task.error = result.errorCode;
      task.phase =
        task.draft.status === "complete" ||
        task.draft.status === "unsupported-markdown"
          ? "complete"
          : task.draft.status === "incomplete"
            ? "stopped"
            : "failed";
      const latestResult = collectNow(task, adapterCache);
      task.sourceChangedAfterSend =
        latestResult.graph.generation !== generations.get(version) ||
        latestResult.collection.fingerprint !== preview.collection.fingerprint;
    } catch (error) {
      if (
        inFlight.get(task.roomId) === token &&
        getTask(taskId) === task &&
        !task.locked
      ) {
        task.phase = "failed";
        task.error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (running.get(taskId)?.token === token) running.delete(taskId);
      if (confirming.get(taskId) === token) {
        confirming.delete(taskId);
        task.confirmationPending = false;
      }
      if (inFlight.get(task.roomId) === token) inFlight.delete(task.roomId);
    }
  }

  function stop(taskId: string): void {
    const task = getTask(taskId);
    if (!task) return;
    const operation = running.get(taskId);
    if (operation) {
      task.draft = operation.stream.settle("stopped");
      operation.controller.abort("user-stopped");
      running.delete(taskId);
    }
    if (
      task.phase !== "running" &&
      task.phase !== "preparing" &&
      !confirming.has(taskId)
    )
      return;
    revisions.set(taskId, (revisions.get(taskId) || 0) + 1);
    const token = confirming.get(taskId);
    if (token && inFlight.get(task.roomId) === token)
      inFlight.delete(task.roomId);
    confirming.delete(taskId);
    task.confirmationPending = false;
    task.phase = "stopped";
    task.error = "";
  }
  function editable(
    task: AiWorkspaceTask | undefined,
  ): task is AiWorkspaceTask {
    return (
      !!task &&
      !task.locked &&
      task.phase !== "running" &&
      !confirming.has(task.id) &&
      !task.adoption &&
      options.canGenerate()
    );
  }
  function invalidate(task: AiWorkspaceTask): void {
    const needsSourceReview = task.phase === "stale";
    revisions.set(task.id, (revisions.get(task.id) || 0) + 1);
    task.preview = null;
    task.phase = needsSourceReview ? "stale" : "ready";
    if (!needsSourceReview) void refresh(task.id);
  }
  function applyTemplate(taskId: string, taskText: string): void {
    const task = getTask(taskId);
    if (editable(task)) {
      task.taskText = taskText;
      invalidate(task);
    }
  }
  function updateFormat(taskId: string, format: DraftFormat): void {
    const task = getTask(taskId);
    if (editable(task)) {
      task.format = format;
      invalidate(task);
    }
  }
  function updateModel(taskId: string, modelId: string): void {
    const task = getTask(taskId);
    if (
      editable(task) &&
      modelSource.models().some((model) => model.key === modelId)
    ) {
      task.modelId = modelId;
      invalidate(task);
    }
  }
  function addSelections(
    taskId: string,
    selections: AiSelection[],
    replace = false,
  ): void {
    const task = getTask(taskId);
    if (!editable(task)) return;
    const next = replace ? [] : [...task.selections];
    for (const selection of selections)
      if (!next.some((item) => item.nodeId === selection.nodeId))
        next.push({
          ...selection,
          ...(selection.range ? { range: { ...selection.range } } : {}),
        });
    task.selections = next;
    if (!next.some((item) => item.nodeId === task.focusNodeId))
      task.focusNodeId = undefined;
    invalidate(task);
  }
  function removeSelection(taskId: string, nodeId: string): void {
    const task = getTask(taskId);
    if (!editable(task)) return;
    task.selections = task.selections.filter(
      (selection) => selection.nodeId !== nodeId,
    );
    if (task.focusNodeId === nodeId) task.focusNodeId = undefined;
    invalidate(task);
  }
  function markSourceChanged(taskId: string): void {
    const task = getTask(taskId);
    if (!task) return;
    if (task.phase === "running") task.sourceChangedAfterSend = true;
    else if (task.preview) {
      task.phase = "stale";
      task.error = "source-changed";
    }
  }
  function stopAndLock(): void {
    options.adoption?.cancel();
    for (const task of tasks.value) {
      task.locked = true;
      stop(task.id);
      revisions.set(task.id, (revisions.get(task.id) || 0) + 1);
      task.preview = null;
      task.phase = "failed";
      task.error = "permission-unavailable";
    }
  }
  function suspendAccess(): void {
    options.adoption?.cancel();
    for (const task of tasks.value) {
      task.locked = true;
      if (task.confirmationPending) stop(task.id);
      revisions.set(task.id, (revisions.get(task.id) || 0) + 1);
      task.preview = null;
    }
  }
  function unlock(): void {
    if (!options.canGenerate()) return;
    for (const task of tasks.value)
      if (task.locked) {
        task.locked = false;
        task.error = "";
        task.phase = running.has(task.id)
          ? "running"
          : task.draft?.status === "complete" ||
              task.draft?.status === "unsupported-markdown"
            ? "complete"
            : task.draft
              ? "stopped"
              : "ready";
      }
    checkSources();
  }
  function copyLockedTask(task: AiWorkspaceTask): AiWorkspaceTask {
    return {
      ...task,
      selections: task.selections.map((selection) => ({
        ...selection,
        ...(selection.range ? { range: { ...selection.range } } : {}),
      })),
      draft: task.draft ? { ...task.draft } : null,
      ...(task.history
        ? { history: task.history.map((message) => ({ ...message })) }
        : {}),
      ...(task.contextSources
        ? {
            contextSources: task.contextSources.map((source) => ({
              ...source,
            })),
          }
        : {}),
      preview: null,
      locked: true,
      confirmationPending: false,
      phase: "failed",
      error: "permission-unavailable",
    };
  }
  function exportLockedState(): AiWorkspaceLockedState {
    stopAndLock();
    inFlight.clear();
    confirming.clear();
    running.clear();
    return {
      roomId: options.roomId,
      activeTaskId: activeTaskId.value,
      previewVersion,
      tasks: tasks.value.map(copyLockedTask),
      sentPreviews: [...sentPreviews].map(([taskId, preview]) => ({
        taskId,
        preview,
        generation: generations.get(preview.version),
      })),
      adapters: [...adapterCache],
    };
  }
  function restoreLockedState(state: AiWorkspaceLockedState): boolean {
    if (state.roomId !== options.roomId || tasks.value.length) return false;
    tasks.value = state.tasks.map((task) => reactive(copyLockedTask(task)));
    activeTaskId.value =
      getTask(state.activeTaskId || "")?.id || tasks.value[0]?.id || null;
    previewVersion = Math.max(previewVersion, state.previewVersion);
    for (const [kind, adapter] of state.adapters)
      adapterCache.set(kind, adapter);
    for (const { taskId, preview, generation } of state.sentPreviews) {
      if (!getTask(taskId)) continue;
      sentPreviews.set(taskId, preview);
      generations.set(preview.version, generation);
    }
    return true;
  }
  function removeTask(taskId: string): void {
    const task = getTask(taskId);
    stop(taskId);
    if (task?.preview) generations.delete(task.preview.version);
    const sent = sentPreviews.get(taskId);
    if (sent) generations.delete(sent.version);
    sentPreviews.delete(taskId);
    tasks.value = tasks.value.filter((item) => item.id !== taskId);
    revisions.delete(taskId);
    if (activeTaskId.value === taskId)
      activeTaskId.value = tasks.value[tasks.value.length - 1]?.id || null;
  }
  function discard(taskId: string): void {
    if (!getTask(taskId)) return;
    removeTask(taskId);
    options.onDiscard?.(taskId);
  }
  function savePersonalTemplate(name: string, task: string): boolean {
    return templates.save(name, task);
  }
  function deletePersonalTemplate(index: number): void {
    templates.remove(index);
  }
  function selectTask(id: string): void {
    if (!id || getTask(id)) activeTaskId.value = id || null;
  }
  function setFocus(taskId: string, nodeId?: string): void {
    const task = getTask(taskId);
    if (!editable(task)) return;
    task.focusNodeId =
      nodeId && task.selections.some((item) => item.nodeId === nodeId)
        ? nodeId
        : undefined;
    invalidate(task);
  }
  function useWholeSource(taskId: string, nodeId: string): void {
    const task = getTask(taskId);
    if (!editable(task)) return;
    task.selections = task.selections.map((item) =>
      item.nodeId === nodeId ? { nodeId } : item,
    );
    invalidate(task);
  }
  function useSourceSelection(taskId: string, selection: AiSelection): void {
    const task = getTask(taskId);
    if (!editable(task)) return;
    const captured = {
      ...selection,
      ...(selection.range ? { range: { ...selection.range } } : {}),
    };
    const index = task.selections.findIndex(
      (item) => item.nodeId === selection.nodeId,
    );
    if (index >= 0) task.selections[index] = captured;
    else task.selections.push(captured);
    invalidate(task);
  }
  function checkSources(): void {
    graphRevision.value++;
    for (const task of tasks.value) {
      if (task.locked) continue;
      const sent = sentPreviews.get(task.id);
      const preview =
        task.phase === "running" || task.draft ? sent : task.preview;
      if (!preview) continue;
      const latest = collectNow(task, adapterCache);
      const changed =
        latest.graph.generation !== generations.get(preview.version) ||
        latest.collection.fingerprint !== preview.collection.fingerprint;
      if (task.phase === "running" || task.draft)
        task.sourceChangedAfterSend = changed;
      if (
        task.phase !== "running" &&
        task.preview &&
        !consumed.has(task.preview.version)
      ) {
        const current = collectNow(task, adapterCache);
        if (
          current.graph.generation !== generations.get(task.preview.version) ||
          current.collection.fingerprint !== task.preview.collection.fingerprint
        )
          markSourceChanged(task.id);
      }
    }
  }
  function checkModels(): void {
    for (const task of tasks.value) {
      if (!task.preview || task.phase === "running" || task.locked) continue;
      if (!modelSource.isCurrent(task.preview.request.target)) {
        stop(task.id);
        task.preview = null;
        task.phase = "stale";
        task.error = "model-changed";
      }
    }
  }
  function adoptionSources(taskId: string): AiSourceReference[] {
    const current =
      sentPreviews.get(taskId)?.collection.materials.map((source) => ({
        nodeId: source.nodeId,
        scope: source.scope,
        viaSummary: false,
      })) || [];
    return [
      ...current,
      ...(getTask(taskId)?.contextSources || []).filter(
        (source) => !current.some((item) => item.nodeId === source.nodeId),
      ),
    ];
  }
  function parentCandidates(taskId: string): string[] {
    void graphRevision.value;
    const graph = options.readGraph();
    return adoptionSources(taskId)
      .filter((source) =>
        graph.nodes.some(
          (node) => node.id === source.nodeId && adapterCache.has(node.kind),
        ),
      )
      .map((source) => source.nodeId);
  }
  function sourceAvailable(nodeId: string): boolean {
    void graphRevision.value;
    return options.readGraph().nodes.some((node) => node.id === nodeId);
  }
  function contextUsage(taskId?: string): AiContextUsage {
    const task = taskId ? getTask(taskId) : activeTask();
    const request = task?.preview?.request;
    const used = request?.usage.total ?? 0;
    const limit = request?.target.contextLimit;
    if (!request || !limit)
      return {
        state: "unknown",
        used,
        limit: null,
        percent: null,
        overLimit: false,
      };
    const overLimit = request.usage.overLimit;
    return {
      state: overLimit ? "over-limit" : "ready",
      used,
      limit,
      percent: Math.min(100, Math.ceil((used / limit) * 100)),
      overLimit,
    };
  }
  function suggestedParent(taskId: string): string | null {
    const collection = sentPreviews.get(taskId)?.collection;
    if (!collection?.materials.length) return null;
    const sources = collection.materials;
    if (sources.length === 1)
      return parentCandidates(taskId).includes(sources[0]!.nodeId)
        ? sources[0]!.nodeId
        : null;
    const relations = collection.relations;
    if (
      relations.length !== sources.length - 1 ||
      relations.some((edge) => edge.kind !== "parent-child")
    )
      return null;
    const incoming = new Map(sources.map((source) => [source.ref, 0])),
      outgoing = new Map<number, number>();
    for (const relation of relations) {
      if (outgoing.has(relation.from) || (incoming.get(relation.to) || 0) > 0)
        return null;
      outgoing.set(relation.from, relation.to);
      incoming.set(relation.to, 1);
    }
    const starts = sources.filter((source) => incoming.get(source.ref) === 0);
    if (starts.length !== 1) return null;
    const visited = new Set<number>();
    let current = starts[0]!.ref;
    while (!visited.has(current)) {
      visited.add(current);
      const next = outgoing.get(current);
      if (next === undefined) break;
      current = next;
    }
    const tail = sources.find((source) => source.ref === current)?.nodeId;
    return visited.size === sources.length &&
      tail &&
      parentCandidates(taskId).includes(tail)
      ? tail
      : null;
  }
  function updateReviewedBody(taskId: string, body: string): void {
    const task = getTask(taskId);
    if (editable(task) && task.draft?.canCopyBody) task.reviewedBody = body;
  }
  async function adopt(
    taskId: string,
    selection: {
      parentId: string | null;
      asText?: boolean;
      acceptIncomplete?: boolean;
    },
  ): Promise<void> {
    const task = getTask(taskId);
    if (
      !task ||
      task.locked ||
      !options.canGenerate() ||
      !options.adoption ||
      !task.draft ||
      task.phase === "running"
    )
      return;
    if (
      task.adoption?.status === "confirmed" ||
      task.adoption?.status === "detached"
    )
      return;
    try {
      if (!task.adoption) {
        const draft = task.draft;
        const revision = revisions.get(taskId);
        if (
          !task.draft.eligibleForAdoption &&
          !(selection.asText && task.draft.canPreviewAsText)
        )
          throw Error("draft-not-adoptable");
        if (task.draft.status === "incomplete" && !selection.acceptIncomplete)
          throw Error("accept-incomplete-required");
        const body = task.reviewedBody ?? task.draft.displayText;
        const kind = selection.asText ? "text" : task.format;
        if (!body.trim()) throw Error("empty-body");
        if (kind === "markdown" && checkMarkdownFormat(body))
          throw Error("unsupported-markdown");
        if (
          selection.parentId &&
          !parentCandidates(taskId).includes(selection.parentId)
        )
          throw Error("parent-unavailable");
        const output = await loadAdapter(kind);
        if (
          task.locked ||
          getTask(taskId) !== task ||
          !options.canGenerate() ||
          task.draft !== draft ||
          revisions.get(taskId) !== revision ||
          (task.reviewedBody ?? task.draft.displayText) !== body ||
          confirming.has(taskId)
        )
          return;
        if (!("adapter" in output) || !output.adapter.createBody)
          throw Error("output-unavailable");
        const content = output.adapter.createBody(body);
        if (content.kind !== kind || content.data !== body)
          throw Error("output-unavailable");
        if (!task.adoption)
          task.adoption = options.adoption.prepare({
            body,
            kind,
            sources: adoptionSources(taskId),
            parentId: selection.parentId,
          });
      }
      await options.adoption.commit(task.adoption);
      if (getTask(taskId) !== task || task.locked || !options.canGenerate())
        return;
      if (
        task.adoption.status === "confirmed" ||
        task.adoption.status === "detached"
      ) {
        if (!task.conversationId) discard(taskId);
        else task.error = "";
      } else task.error = task.adoption.error;
    } catch (error) {
      task.error = error instanceof Error ? error.message : String(error);
    }
  }
  function resetUnwrittenAdoption(taskId: string): void {
    const task = getTask(taskId);
    if (
      task &&
      !task.locked &&
      task.adoption &&
      !task.adoption.written &&
      task.adoption.status !== "checking"
    ) {
      task.adoption = undefined;
      task.error = "";
    }
  }

  return {
    tasks: readonly(tasks),
    activeTaskId: readonly(activeTaskId),
    personalTemplates: templates.templates,
    get canSavePersonalTemplates() {
      return templates.enabled;
    },
    builtinTemplates: builtinAiTemplates,
    get models() {
      return modelSource.models();
    },
    get defaultModelKey() {
      return modelSource.defaultKey() || "";
    },
    simulation: !options.modelSource,
    supportsAdoption: Boolean(options.adoption),
    activeTask,
    getTask,
    createTask,
    sendMessage,
    estimateContextUsage,
    materialInfo(selections: readonly AiSelection[]) {
      void graphRevision.value;
      if (!selections.length) return [];
      const byId = new Map(
        options.readGraph().nodes.map((node) => [node.id, node]),
      );
      return selections.map((selection) => {
        const node = byId.get(selection.nodeId);
        return {
          ...selection,
          kind: node?.kind || "",
          label: node ? sourceTitle(node) : "…",
          available: Boolean(node),
          hasText: Boolean(node?.document.trim()),
          contentRevision: node ? contentRevision(node.document) : 0,
        };
      });
    },
    nodeChoices() {
      void graphRevision.value;
      if (!options.canGenerate()) return [];
      const choices = options
        .readGraph()
        .nodes.filter(
          (node) =>
            (node.kind === "text" || node.kind === "markdown") &&
            node.document.trim(),
        )
        .map((node) => ({
          nodeId: node.id,
          kind: node.kind,
          label: sourceTitle(node),
        }));
      const titles = new Map<string, number>();
      for (const choice of choices) {
        const count = (titles.get(choice.label) ?? 0) + 1;
        titles.set(choice.label, count);
        if (count > 1) choice.label += " (" + count + ")";
      }
      return choices;
    },
    sentPreview: (taskId: string) => sentPreviews.get(taskId) || null,
    contextUsage,
    refresh,
    confirm,
    stop,
    applyTemplate,
    updateFormat,
    updateModel,
    addSelections,
    removeSelection,
    markSourceChanged,
    checkSources,
    checkModels,
    adoptionSources,
    sourceAvailable,
    parentCandidates,
    suggestedParent,
    updateReviewedBody,
    adopt,
    resetUnwrittenAdoption,
    stopAndLock,
    suspendAccess,
    unlock,
    exportLockedState,
    restoreLockedState,
    discard,
    selectTask,
    setFocus,
    useWholeSource,
    useSourceSelection,
    savePersonalTemplate,
    deletePersonalTemplate,
    dispose() {
      options.adoption?.cancel();
      for (const task of [...tasks.value]) removeTask(task.id);
      activeTaskId.value = null;
      generations.clear();
      sentPreviews.clear();
      consumed.clear();
      inFlight.clear();
      confirming.clear();
      adapterCache.clear();
    },
  };
}

export const createDefaultAiChatTransport = makeSimulation;
