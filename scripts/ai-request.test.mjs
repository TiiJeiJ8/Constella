import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
const { temporaryDirectory } = require("./test-support/test-runtime.cjs");
const output = path.join(temporaryDirectory("ai-request"), "request.mjs");
await build({
  entryPoints: ["src/features/ai/request.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: output,
});
const { prepareGeneration, simulationModels } = await import(
  pathToFileURL(output).href
);

test("preview contains exactly the messages, parameters and UTF-8 bytes that will be submitted", () => {
  const preview = prepareGeneration(
    {
      task: "核对发布条件。",
      format: "markdown",
      materials: [
        { ref: 1, text: "周五上线。" },
        { ref: 2, text: "断网恢复尚未验证。" },
      ],
      relations: [
        { from: 1, to: 2, kind: "parent-child", label: "上线前必须通过" },
      ],
    },
    simulationModels[0],
  );
  const submitted = JSON.parse(preview.body);
  assert.equal(
    preview.byteLength,
    new TextEncoder().encode(preview.body).length,
  );
  assert.deepEqual(submitted.messages, preview.messages);
  assert.deepEqual(
    submitted.messages.map((message) => message.role),
    ["system", "user"],
  );
  assert.equal(
    JSON.parse(submitted.messages[1].content).relations[0].label,
    "上线前必须通过",
  );
  assert.equal(submitted.model, preview.target.model);
  assert.equal(submitted.stream, true);
  assert.equal(submitted.max_tokens, preview.target.maxOutputTokens);
  assert.equal(
    preview.usage.total,
    preview.usage.input + preview.target.maxOutputTokens,
  );
  assert.match(preview.usage.basis, /UTF-8/);
  assert.throws(() => {
    preview.messages[0].content = "changed";
  });
  assert.throws(() => {
    preview.target.model = "changed";
  });
  assert.equal(submitted.messages.length, 2);
});

test("reasoning effort is omitted in auto and included only as the model-mapped API value", () => {
  const input = {
    task: "Reason carefully",
    format: "text",
    materials: [],
    relations: [],
  };
  const auto = JSON.parse(prepareGeneration(input, simulationModels[0]).body);
  assert.equal("reasoning_effort" in auto, false);
  const selected = prepareGeneration(input, {
    ...simulationModels[0],
    reasoningEffort: "max",
    reasoningLevel: "max",
  });
  const body = JSON.parse(selected.body);
  assert.equal(body.reasoning_effort, "max");
  assert.equal(selected.target.reasoningLevel, "max");
  const reasoningWithoutTemperature = JSON.parse(
    prepareGeneration(input, {
      ...simulationModels[0],
      reasoningEffort: "high",
      temperatureSupported: false,
    }).body,
  );
  assert.equal("temperature" in reasoningWithoutTemperature, false);
  assert.equal(reasoningWithoutTemperature.reasoning_effort, "high");
});

test("invalid references fail locally and structured output is chosen before submission", () => {
  const input = {
    task: "Summarize",
    format: "text",
    materials: [{ ref: 1, text: "A" }],
    relations: [],
  };
  assert.throws(
    () =>
      prepareGeneration(
        { ...input, materials: [...input.materials, ...input.materials] },
        simulationModels[0],
      ),
    /refs/,
  );
  assert.throws(
    () =>
      prepareGeneration(
        { ...input, relations: [{ from: 1, to: 2, kind: "parent-child" }] },
        simulationModels[0],
      ),
    /relation/,
  );
  assert.throws(
    () => prepareGeneration({ ...input, focusRef: 9 }, simulationModels[0]),
    /focus/,
  );
  assert.equal(
    JSON.parse(prepareGeneration(input, simulationModels[0]).body)
      .response_format.type,
    "json_schema",
  );
  assert.equal(
    JSON.parse(prepareGeneration(input, simulationModels[1]).body)
      .response_format,
    undefined,
  );
  assert.equal(
    JSON.parse(
      prepareGeneration(input, {
        ...simulationModels[0],
        structuredOutput: "json",
      }).body,
    ).response_format.type,
    "json_object",
  );
  assert.equal(
    prepareGeneration(input, { ...simulationModels[0], contextLimit: 16 }).usage
      .overLimit,
    true,
  );
});

test("follow-up context is immutable, preserves role order and counts every message in the budget", () => {
  const history = [
    {
      role: "user",
      content: JSON.stringify({
        task: "First question",
        materials: [{ ref: 1, text: "original source" }],
      }),
    },
    { role: "assistant", content: JSON.stringify({ body: "First answer" }) },
  ];
  const input = {
    task: "Explain that answer",
    format: "text",
    materials: [],
    relations: [],
  };
  const prepared = prepareGeneration(input, simulationModels[0], history);
  assert.deepEqual(
    prepared.messages.map((message) => message.role),
    ["system", "user", "assistant", "user"],
  );
  assert.equal(prepared.messages[2].content, history[1].content);
  history[1].content = "mutated later";
  assert.equal(JSON.parse(prepared.messages[2].content).body, "First answer");
  assert.equal(
    prepared.byteLength,
    new TextEncoder().encode(prepared.body).length,
  );
  assert.equal(
    prepareGeneration(
      input,
      { ...simulationModels[0], contextLimit: prepared.usage.total - 1 },
      prepared.messages.slice(1, -1),
    ).usage.overLimit,
    true,
  );
  assert.throws(
    () =>
      prepareGeneration(input, simulationModels[0], [
        { role: "assistant", content: "wrong order" },
      ]),
    /history/,
  );
  const direct = prepareGeneration(
    { task: "直接回答这个问题", format: "text", materials: [], relations: [] },
    simulationModels[0],
  );
  assert.deepEqual(JSON.parse(direct.messages[1].content).materials, []);
  assert.throws(
    () =>
      prepareGeneration(
        { ...input, task: "   ", materials: [], relations: [] },
        simulationModels[0],
      ),
    /task-required/,
  );
});
