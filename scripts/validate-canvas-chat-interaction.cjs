const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const sourcePath = path.join(
    __dirname,
    "../src/components/canvas/chatPanelAutoCollapse.ts",
);
const compiled = ts.transpileModule(
    require("node:fs").readFileSync(sourcePath, "utf8"),
    {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
        },
    },
).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { isOutsideRoomChatPointer } = loaded.exports;

const target = (matches) => ({ closest: () => (matches ? {} : null) });
assert.equal(
    isOutsideRoomChatPointer({ target: target(false) }),
    true,
    "canvas and other tools collapse the room chat",
);
assert.equal(
    isOutsideRoomChatPointer({
        target: target(false),
        composedPath: () => [target(false), target(true)],
    }),
    false,
    "a pointer press inside the room chat keeps it open even when the target is a nested child",
);
assert.equal(
    isOutsideRoomChatPointer({ target: target(true) }),
    false,
    "the room chat toggle remains interactive",
);
console.log("Canvas chat auto-collapse pointer policy checks passed.");
