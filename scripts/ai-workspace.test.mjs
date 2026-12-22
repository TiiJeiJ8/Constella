import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
const require = createRequire(import.meta.url);
const { temporaryDirectory } = require("./test-support/test-runtime.cjs");
const output = path.join(temporaryDirectory("ai-workspace"), "workspace.mjs");
await build({
  stdin: {
    contents:
      "export * from './src/features/ai/workspace.ts'; export {default as textAdapter} from './src/plugins/text/ai.ts'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: output,
});
const { createAiWorkspace, textAdapter } = await import(
  pathToFileURL(output).href
);

function fixture(extra = {}) {
  const graph = {
    nodes: [
      { id: "a", kind: "text", document: "周五发布。" },
      { id: "b", kind: "text", document: "断网恢复尚未验证。" },
    ],
    edges: [
      {
        id: "edge",
        sourceId: "a",
        targetId: "b",
        endArrow: "arrow",
        label: "上线前必须通过",
      },
    ],
  };
  const requests = [];
  const workspace = createAiWorkspace({
    roomId: "room",
    readGraph: () => graph,
    canGenerate: () => true,
    checkAccess: async () => true,
    loadAdapter: async () => ({ adapter: textAdapter }),
    transport: {
      async *stream(prepared) {
        requests.push(prepared);
        yield new TextEncoder().encode(
          "data: " +
            JSON.stringify({
              choices: [
                {
                  index: 0,
                  delta: { content: '{"body":"已整理"}' },
                  finish_reason: "stop",
                },
              ],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
      },
    },
    ...extra,
  });
  return { graph, requests, workspace };
}

test("one send creates one request, follow-ups retain each answer and freeze prior material snapshots", async () => {
  const { workspace, requests, graph } = fixture();
  const first = await workspace.sendMessage({
    text: "第一问",
    selections: [{ nodeId: "a" }],
  });
  assert.equal(requests.length, 1);
  assert.equal(workspace.getTask(first).draft.displayText, "已整理");
  workspace.updateReviewedBody(first, "人工审阅的第一答");
  graph.nodes[0].document = "之后修改的材料";
  const second = await workspace.sendMessage({
    text: "接着解释",
    selections: [{ nodeId: "b" }],
    parentTaskId: first,
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests[1].messages.map((message) => message.role),
    ["system", "user", "assistant", "user"],
  );
  assert.equal(
    JSON.parse(requests[1].messages[1].content).materials[0].text,
    "周五发布。",
  );
  assert.equal(
    JSON.parse(requests[1].messages[2].content).body,
    "人工审阅的第一答",
  );
  assert.equal(
    JSON.parse(requests[1].messages[3].content).materials[0].text,
    "断网恢复尚未验证。",
  );
  assert.equal(workspace.getTask(second).conversationId, first);
  assert.equal(workspace.getTask(first).reviewedBody, "人工审阅的第一答");
  assert.deepEqual(
    workspace
      .adoptionSources(second)
      .map((source) => [source.nodeId, source.viaSummary]),
    [
      ["b", false],
      ["a", true],
    ],
  );
  const third = await workspace.sendMessage({
    text: "无需新材料的追问",
    selections: [],
    parentTaskId: second,
  });
  assert.equal(workspace.getTask(third).phase, "complete");
  assert.equal(requests[2].messages.length, 6);
  assert.equal(workspace.tasks.value.length, 3);
  const unrelated = await workspace.sendMessage({
    text: "另一对话",
    selections: [{ nodeId: "b" }],
  });
  assert.equal(workspace.getTask(unrelated).conversationId, unrelated);
  assert.equal(requests[3].messages.length, 2);
  workspace.dispose();
});

test("a direct question can be sent without selecting a canvas source", async () => {
  const { workspace, requests } = fixture();
  const id = await workspace.sendMessage({
    text: "直接回答这个问题",
    selections: [],
  });
  assert(id);
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0].messages[1].content).materials, []);
  assert.equal(workspace.getTask(id).phase, "complete");
  workspace.dispose();
});

test("simultaneous sends and stopped preflight cannot produce duplicate or late requests", async () => {
  let release;
  const { workspace, requests } = fixture({
    checkAccess: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const first = workspace.sendMessage({
    text: "发送一次",
    selections: [{ nodeId: "a" }],
  });
  const duplicate = await workspace.sendMessage({
    text: "重复点击",
    selections: [{ nodeId: "b" }],
  });
  assert.equal(duplicate, null);
  while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
  const task = workspace.activeTask();
  workspace.stop(task.id);
  release(true);
  await first;
  assert.equal(requests.length, 0);
  assert.equal(task.taskText, "发送一次");
  assert.equal(task.phase, "stopped");
  workspace.dispose();
});

test("a chat answer remains after atomic adoption and cannot be written twice", async () => {
  let writes = 0;
  const operation = {
    status: "prepared",
    written: false,
    error: "",
    nodeId: "new-result",
  };
  const { workspace, requests } = fixture({
    adoption: {
      prepare: () => operation,
      cancel() {},
      commit: async (item) => {
        writes++;
        item.written = true;
        item.status = "confirmed";
      },
    },
  });
  const first = await workspace.sendMessage({
    text: "生成一个节点",
    selections: [{ nodeId: "a" }],
    format: "text",
  });
  await workspace.adopt(first, { parentId: null });
  await workspace.adopt(first, { parentId: null });
  assert.equal(writes, 1);
  assert.equal(workspace.getTask(first).adoption.status, "confirmed");
  assert.equal(workspace.getTask(first).draft.displayText, "已整理");
  const next = await workspace.sendMessage({
    text: "继续聊",
    selections: [],
    parentTaskId: first,
  });
  assert.equal(workspace.getTask(next).phase, "complete");
  assert.equal(requests.length, 2);
  workspace.dispose();
});

test("new tasks use the personal default while temporary model selection stays with that task", async () => {
  const alpha = {
    connectionId: "alpha",
    name: "Alpha",
    url: "https://alpha.invalid/v1/chat/completions",
    model: "same-id",
    structuredOutput: "prompt",
    maxOutputTokens: 64,
    temperature: 0.7,
    version: 1,
  };
  const beta = {
    ...alpha,
    connectionId: "beta",
    name: "Beta",
    url: "https://beta.invalid/v1/chat/completions",
  };
  const options = [
    { key: "alpha-choice", label: "Alpha / same-id", model: alpha, reason: "" },
    { key: "beta-choice", label: "Beta / same-id", model: beta, reason: "" },
  ];
  const { workspace, requests } = fixture({
    modelSource: {
      models: () => options,
      defaultKey: () => "alpha-choice",
      resolve: (key) => options.find((item) => item.key === key)?.model || null,
      isCurrent: () => true,
    },
  });
  const first = await workspace.createTask([{ nodeId: "a" }], "canvas");
  assert.equal(
    workspace.activeTask().preview.request.target.connectionId,
    "alpha",
  );
  workspace.updateModel(first, "beta-choice");
  await workspace.refresh(first);
  assert.equal(
    workspace.activeTask().preview.request.target.connectionId,
    "beta",
  );
  await workspace.confirm(first, workspace.activeTask().preview.version);
  assert.equal(
    requests[0].target.url,
    "https://beta.invalid/v1/chat/completions",
  );
  await workspace.createTask([{ nodeId: "a" }], "editor");
  assert.equal(
    workspace.activeTask().preview.request.target.connectionId,
    "alpha",
  );
  workspace.dispose();
});

test("reasoning levels map only through the selected model, persist on follow-ups, and reset for new chats", async () => {
  const model = {
    connectionId: "verified",
    name: "Verified",
    url: "https://verified.invalid/v1/chat/completions",
    model: "reasoning-model",
    structuredOutput: "prompt",
    maxOutputTokens: 64,
    temperature: 0.7,
    reasoningEffortOptions: {
      low: "low",
      medium: "medium",
      high: "high",
      max: "reasoning_max",
    },
    version: 1,
  };
  const choices = [
    { key: "verified", label: "Verified / reasoning-model", model, reason: "" },
  ];
  const { workspace, requests } = fixture({
    modelSource: {
      models: () => choices,
      defaultKey: () => "verified",
      resolve: (key) =>
        choices.find((choice) => choice.key === key)?.model || null,
      isCurrent: (target) => {
        const { reasoningEffort, reasoningLevel, ...base } = target;
        return (
          JSON.stringify(base) === JSON.stringify(model) &&
          (!reasoningLevel ||
            model.reasoningEffortOptions[reasoningLevel] === reasoningEffort)
        );
      },
    },
  });
  const first = await workspace.sendMessage({
    text: "Use very high reasoning",
    selections: [],
    reasoningLevel: "max",
  });
  assert.equal(workspace.getTask(first).reasoningLevel, "max");
  assert.equal(requests[0].target.reasoningEffort, "reasoning_max");
  assert.equal(requests[0].target.reasoningLevel, "max");
  const follow = await workspace.sendMessage({
    text: "Continue",
    selections: [],
    parentTaskId: first,
  });
  assert.equal(workspace.getTask(follow).reasoningLevel, "max");
  assert.equal(requests[1].target.reasoningEffort, "reasoning_max");
  const autoFollow = await workspace.sendMessage({
    text: "Continue with automatic effort",
    selections: [],
    parentTaskId: follow,
    reasoningLevel: null,
  });
  assert.equal(workspace.getTask(autoFollow).reasoningLevel, null);
  assert.equal("reasoningEffort" in requests[2].target, false);
  const fresh = await workspace.sendMessage({
    text: "New chat",
    selections: [],
  });
  assert.equal(workspace.getTask(fresh).reasoningLevel, null);
  assert.equal("reasoningEffort" in requests[3].target, false);
  const allLevels = [];
  for (const level of ["low", "medium", "high", "max"]) {
    const id = await workspace.sendMessage({
      text: "Use " + level + " reasoning",
      selections: [],
      reasoningLevel: level,
    });
    allLevels.push({
      level,
      task: workspace.getTask(id),
      request: requests.at(-1),
    });
  }
  assert.deepEqual(
    allLevels.map(({ task, request }) => [
      task.reasoningLevel,
      request.target.reasoningLevel,
      request.target.reasoningEffort,
    ]),
    [
      ["low", "low", "low"],
      ["medium", "medium", "medium"],
      ["high", "high", "high"],
      ["max", "max", "reasoning_max"],
    ],
  );
  assert.equal(requests.length, 8);
  workspace.dispose();
});

test("context usage reflects the active prepared request and distinguishes unknown and exceeded windows", async () => {
  const model = {
    connectionId: "context-provider",
    name: "Context provider",
    url: "https://context.invalid/v1/chat/completions",
    model: "context-model",
    structuredOutput: "prompt",
    maxOutputTokens: 64,
    temperature: 0.7,
    contextLimit: 8192,
    version: 1,
  };
  const choices = [
    {
      key: "context-key",
      label: "Context provider / context-model",
      model,
      reason: "",
    },
  ];
  const { workspace } = fixture({
    modelSource: {
      models: () => choices,
      defaultKey: () => "context-key",
      resolve: (key) =>
        choices.find((choice) => choice.key === key)?.model || null,
      isCurrent: (target) =>
        target.model === model.model && target.version === model.version,
    },
  });
  const draftUsage = await workspace.estimateContextUsage({
    text: "Unsent draft text",
    selections: [],
    modelId: "context-key",
    format: "markdown",
    reasoningLevel: "high",
  });
  assert.equal(draftUsage.state, "ready");
  assert.equal(draftUsage.limit, 8192);
  assert(draftUsage.used > 0);
  const first = await workspace.createTask([], "canvas", {
    task: "Short prompt",
  });
  const firstUsage = workspace.contextUsage(first);
  assert.deepEqual(firstUsage, {
    state: "ready",
    used: workspace.getTask(first).preview.request.usage.total,
    limit: 8192,
    percent: Math.min(
      100,
      Math.ceil(
        (workspace.getTask(first).preview.request.usage.total / 8192) * 100,
      ),
    ),
    overLimit: false,
  });
  const unknown = {
    ...model,
    model: "unknown-context-model",
    contextLimit: undefined,
  };
  choices.push({
    key: "unknown-key",
    label: "Provider / unknown-context-model",
    model: unknown,
    reason: "",
  });
  const withoutLimit = await workspace.createTask([], "canvas", {
    task: "Prompt with unknown model window",
    modelId: "unknown-key",
  });
  assert.deepEqual(workspace.contextUsage(withoutLimit), {
    state: "unknown",
    used: workspace.getTask(withoutLimit).preview.request.usage.total,
    limit: null,
    percent: null,
    overLimit: false,
  });
  const exceededModel = {
    ...model,
    model: "small-context-model",
    contextLimit: 16,
  };
  choices.push({
    key: "small-key",
    label: "Provider / small-context-model",
    model: exceededModel,
    reason: "",
  });
  const exceeded = await workspace.createTask([], "canvas", {
    task: "A request exceeding its configured window",
    modelId: "small-key",
  });
  assert.deepEqual(workspace.contextUsage(exceeded), {
    state: "over-limit",
    used: workspace.getTask(exceeded).preview.request.usage.total,
    limit: 16,
    percent: 100,
    overLimit: true,
  });
  workspace.dispose();
});

test("a credential or model change during confirmation never sends the old prepared request", async () => {
  let current = true,
    checks = 0;
  const model = {
    connectionId: "configured",
    name: "Configured",
    url: "https://configured.invalid/v1/chat/completions",
    model: "text-model",
    structuredOutput: "prompt",
    maxOutputTokens: 64,
    temperature: 0.7,
    version: 1,
  };
  const { workspace, requests } = fixture({
    modelSource: {
      models: () => [{ key: "choice", label: "Configured", model, reason: "" }],
      defaultKey: () => "choice",
      resolve: () => (current ? model : null),
      isCurrent: () => current,
    },
    checkAccess: async () => {
      if (++checks === 2) current = false;
      return true;
    },
  });
  const id = await workspace.createTask([{ nodeId: "a" }], "canvas");
  await workspace.confirm(id, workspace.activeTask().preview.version);
  assert.equal(requests.length, 0);
  assert.equal(workspace.activeTask().phase, "stale");
  assert.equal(workspace.activeTask().error, "model-changed");
  await workspace.refresh(id);
  assert.equal(workspace.activeTask().preview, null);
  assert.equal(workspace.activeTask().error, "model-unavailable");
  workspace.dispose();
});

test("canvas and editor share one preview permission, with no generation until confirmation", async () => {
  const { workspace, requests } = fixture();
  const id = await workspace.createTask(
    [{ nodeId: "a" }, { nodeId: "b" }],
    "canvas",
  );
  const task = workspace.activeTask();
  assert.equal(task.id, id);
  const preview = task.preview;
  assert.equal(requests.length, 0);
  await Promise.all([
    workspace.confirm(id, preview.version),
    workspace.confirm(id, preview.version),
  ]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body, preview.request.body);
  assert.equal(task.draft.status, "complete");
  assert.equal(task.draft.displayText, "已整理");
  await workspace.confirm(id, preview.version);
  assert.equal(requests.length, 1);
  await workspace.createTask([{ nodeId: "a" }], "editor");
  workspace.discard(workspace.activeTask().id);
  assert.equal(requests.length, 1);
  workspace.dispose();
});

test("a label changed during the last access check invalidates the old confirmation without sending", async () => {
  let checks = 0;
  const { graph, requests, workspace } = fixture({
    checkAccess: async () => {
      if (++checks === 2) graph.edges[0].label = "上线后补测";
      return true;
    },
  });
  const id = await workspace.createTask(
    [{ nodeId: "a" }, { nodeId: "b" }],
    "canvas",
  );
  const version = workspace.activeTask().preview.version;
  await workspace.confirm(id, version);
  assert.equal(requests.length, 0);
  assert.equal(workspace.activeTask().phase, "stale");
  await workspace.refresh(id);
  await workspace.confirm(id, workspace.activeTask().preview.version);
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[1].content, /上线后补测/);
  workspace.dispose();
});

test("stopping permission preparation cancels that confirmation even after access resolves", async () => {
  let release;
  let checks = 0;
  const { workspace, requests } = fixture({
    checkAccess: () =>
      ++checks === 1
        ? new Promise((resolve) => {
            release = resolve;
          })
        : Promise.resolve(true),
  });
  const id = await workspace.createTask([{ nodeId: "a" }], "canvas");
  const pending = workspace.confirm(id, workspace.activeTask().preview.version);
  workspace.stop(id);
  release(true);
  await pending;
  assert.equal(requests.length, 0);
  assert.equal(workspace.activeTask().phase, "stopped");
  workspace.dispose();
});

test("templates update only the instruction and rebuild both local previews without generation", async () => {
  const { workspace, requests } = fixture();
  const id = await workspace.createTask(
    [{ nodeId: "a" }, { nodeId: "b" }],
    "editor",
    { format: "text" },
  );
  workspace.setFocus(id, "b");
  await workspace.refresh(id);
  const before = JSON.parse(
    workspace.activeTask().preview.request.messages[1].content,
  );
  workspace.applyTemplate(id, "仅列发布风险。");
  for (let count = 0; count < 50 && !workspace.activeTask().preview; count++)
    await new Promise((resolve) => setImmediate(resolve));
  const task = workspace.activeTask();
  assert.ok(task.preview, "Editing a task must update its previews locally");
  const after = JSON.parse(task.preview.request.messages[1].content);
  assert.deepEqual(after, { ...before, task: "仅列发布风险。" });
  assert.equal(task.origin, "editor");
  assert.equal(task.modelId, "demo-text");
  assert.equal(requests.length, 0);
  workspace.dispose();
});

test("editing the reviewed body while its output adapter loads cancels the old adoption", async () => {
  let releaseAdapter;
  let holdAdapter = false;
  const prepared = [];
  const { workspace } = fixture({
    loadAdapter: async () => {
      if (holdAdapter)
        await new Promise((resolve) => {
          releaseAdapter = resolve;
        });
      return { adapter: textAdapter };
    },
    adoption: {
      prepare(input) {
        prepared.push(input);
        return { status: "pending", error: "" };
      },
      async commit() {},
      cancel() {},
    },
  });
  try {
    const id = await workspace.createTask([{ nodeId: "a" }], "canvas", {
      format: "text",
    });
    await workspace.confirm(id, workspace.getTask(id).preview.version);
    workspace.updateReviewedBody(id, "First reviewed version");
    holdAdapter = true;
    const pending = workspace.adopt(id, { parentId: null });
    workspace.updateReviewedBody(id, "Latest reviewed version");
    releaseAdapter();
    await pending;
    assert.equal(prepared.length, 0);
    holdAdapter = false;
    await workspace.adopt(id, { parentId: null });
    assert.equal(prepared.length, 1);
    assert.equal(prepared[0].body, "Latest reviewed version");
  } finally {
    workspace.dispose();
  }
});

test("the shipped local simulation streams a complete readable draft without an injected transport", async () => {
  const { workspace } = fixture({ transport: undefined });
  const id = await workspace.createTask([{ nodeId: "a" }], "canvas", {
    format: "text",
  });
  await workspace.confirm(id, workspace.activeTask().preview.version);
  const draft = workspace.activeTask().draft;
  assert.equal(draft.status, "complete");
  assert.ok(draft.displayText.includes("\n1. 周五发布。"));
  workspace.dispose();
});

test("unlocking a completed task immediately identifies sources changed while its contents were hidden", async () => {
  const { graph, workspace } = fixture();
  const id = await workspace.createTask([{ nodeId: "a" }], "canvas");
  await workspace.confirm(id, workspace.activeTask().preview.version);
  workspace.stopAndLock();
  graph.nodes[0].document = "改为下周发布。";
  workspace.checkSources();
  workspace.unlock();
  assert.equal(workspace.activeTask().locked, false);
  assert.equal(workspace.activeTask().sourceChangedAfterSend, true);
  assert.equal(workspace.activeTask().draft.displayText, "已整理");
  workspace.dispose();
});

test("one task owns the room until stopped and its late fragments cannot alter either task", async () => {
  const sent = [];
  let releaseLate;
  const late = new Promise((resolve) => {
    releaseLate = resolve;
  });
  const encodeEvent = (content, reason = null) =>
    new TextEncoder().encode(
      "data: " +
        JSON.stringify({
          choices: [{ index: 0, delta: { content }, finish_reason: reason }],
        }) +
        "\n\n",
    );
  const { workspace } = fixture({
    transport: {
      async *stream(prepared) {
        sent.push(prepared);
        if (sent.length === 1) {
          yield encodeEvent('{"body":"首段');
          await late;
          yield encodeEvent('迟到正文"}', "stop");
        } else yield encodeEvent('{"body":"第二任务"}', "stop");
        yield new TextEncoder().encode("data: [DONE]\n\n");
      },
    },
  });
  const firstId = await workspace.createTask([{ nodeId: "a" }], "canvas");
  const first = workspace.getTask(firstId);
  const pendingFirst = workspace.confirm(firstId, first.preview.version);
  for (
    let count = 0;
    count < 50 && first.draft?.displayText !== "首段";
    count++
  )
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.draft.displayText, "首段");
  const secondId = await workspace.createTask([{ nodeId: "b" }], "editor");
  const second = workspace.getTask(secondId);
  await workspace.confirm(secondId, second.preview.version);
  assert.equal(sent.length, 1, "The other task must not queue a request");
  workspace.stop(firstId);
  await workspace.confirm(secondId, second.preview.version);
  assert.equal(sent.length, 2);
  assert.equal(second.draft.displayText, "第二任务");
  releaseLate();
  await pendingFirst;
  assert.equal(first.draft.displayText, "首段");
  assert.equal(first.draft.status, "incomplete");
  assert.equal(second.draft.displayText, "第二任务");
  workspace.dispose();
});
