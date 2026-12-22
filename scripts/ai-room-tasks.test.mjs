import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { temporaryDirectory } = require('./test-support/test-runtime.cjs');
const output = path.join(temporaryDirectory('ai-room-tasks'), 'rooms.mjs');
await build({
    stdin: {
        contents:
            "export * from './src/features/ai/roomTasks.ts'; export {default as textAdapter} from './src/plugins/text/ai.ts'",
        resolveDir: process.cwd(),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: output,
});
const { createAiRoomTasks, textAdapter } = await import(pathToFileURL(output).href);
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function until(check) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (check()) return;
        await delay(5);
    }
    assert.fail('Timed out');
}
function fixture(extra = {}) {
    const access = new Map(),
        signals = [],
        releases = [];
    const events = new EventTarget();
    const identity = { scope: 'service/account', sessionId: 'session', userId: 'user' };
    const manager = createAiRoomTasks({
        events,
        intervals: { generating: 20, idle: 35, timeout: 50 },
        readAccess: async (room) =>
            access.get(room) || { state: 'editable', memberRecordId: room + '-member' },
        workspace: {
            loadAdapter: async () => ({ adapter: textAdapter }),
            transport: {
                async *stream(request, signal) {
                    signals.push(signal);
                    yield new TextEncoder().encode(
                        'data: ' +
                            JSON.stringify({
                                choices: [
                                    {
                                        index: 0,
                                        delta: { content: '{"body":"Partial' },
                                        finish_reason: null,
                                    },
                                ],
                            }) +
                            '\n\n',
                    );
                    await new Promise((resolve) => releases.push(resolve));
                    yield new TextEncoder().encode(
                        'data: ' +
                            JSON.stringify({
                                choices: [
                                    {
                                        index: 0,
                                        delta: { content: ' complete"}' },
                                        finish_reason: 'stop',
                                    },
                                ],
                            }) +
                            '\n\ndata: [DONE]\n\n',
                    );
                },
            },
        },
        ...extra,
    });
    manager.reconcile(identity, true);
    const graph = {
        nodes: [{ id: 'source', kind: 'text', document: 'Synthetic material' }],
        edges: [],
        generation: {},
    };
    const binding = {
        readGraph: () => graph,
        canGenerate: () => true,
        checkAccess: async () => true,
        adoption: {
            prepare() {
                throw Error('unused');
            },
            async commit() {},
            cancel() {},
        },
    };
    return { manager, identity, access, binding, signals, releases, events };
}

test('turning off the assistant stops active and detached room streams while preserving their conversations', async () => {
    let enabled = true
    const { manager, binding, signals, releases } = fixture({ enabled: () => enabled })
    try {
        const first = manager.attach('first', binding)
        await manager.verify('first')
        const firstSend = first.sendMessage({ text: 'First room', selections: [{ nodeId: 'source' }] })
        await until(() => signals.length === 1)
        manager.detach('first')
        const second = manager.attach('second', binding)
        await manager.verify('second')
        const secondSend = second.sendMessage({ text: 'Second room', selections: [{ nodeId: 'source' }] })
        await until(() => signals.length === 2)
        enabled = false
        manager.stopAll()
        assert.equal(signals.every(signal => signal.aborted), true)
        assert.equal(manager.canUse('first'), false)
        assert.equal(manager.canUse('second'), false)
        assert.equal(first.tasks.value.length, 1)
        assert.equal(second.tasks.value.length, 1)
        assert.equal(first.activeTask().phase, 'stopped')
        assert.equal(second.activeTask().phase, 'stopped')
        assert.equal(await second.sendMessage({ text: 'Blocked', selections: [{ nodeId: 'source' }] }), null)
        releases.splice(0).forEach(release => release())
        await Promise.all([firstSend, secondSend])
        enabled = true
        await manager.verify('second')
        assert.equal(manager.canUse('second'), true)
        assert.equal(second.activeTask().draft.displayText, 'Partial')
    } finally { releases.splice(0).forEach(release => release()); manager.dispose() }
})

test('a timed-out membership response locks access even when the reader returns an unknown response', async () => {
    let waiting = false;
    const item = fixture({
        readAccess: async (_room, _identity, signal) => {
            if (!waiting) return { state: 'editable', memberRecordId: 'stable-member' };
            await new Promise((resolve) =>
                signal.addEventListener('abort', resolve, { once: true }),
            );
            return { state: 'unknown' };
        },
    });
    try {
        const workspace = item.manager.attach('alpha', item.binding);
        await item.manager.verify('alpha');
        const taskId = await workspace.createTask([{ nodeId: 'source' }], 'canvas');
        waiting = true;
        assert.equal(await item.manager.verify('alpha'), false);
        assert.equal(workspace.getTask(taskId).locked, true);
        assert.equal(item.manager.canUse('alpha'), false);
    } finally {
        item.manager.dispose();
    }
});

test('detached rooms finish in memory and returning shares the same per-room generation slot', async () => {
    const item = fixture(),
        { manager } = item;
    try {
        const alpha = manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        const id = await alpha.createTask([{ nodeId: 'source' }], 'canvas');
        const generation = alpha.confirm(id, alpha.activeTask().preview.version);
        await until(() => item.signals.length === 1);
        manager.detach('alpha');
        const beta = manager.attach('beta', item.binding);
        await manager.verify('beta');
        assert.equal(item.signals[0].aborted, false);
        const returned = manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        assert.equal(returned, alpha);
        const otherId = await returned.createTask([{ nodeId: 'source' }], 'editor');
        await returned.confirm(otherId, returned.getTask(otherId).preview.version);
        assert.equal(item.signals.length, 1);
        manager.detach('alpha');
        item.releases[0]();
        await generation;
        await until(() => manager.notices.value.length === 1);
        assert.equal(alpha.getTask(id).draft.displayText, 'Partial complete');
        assert.equal(manager.notices.value[0].roomId, 'alpha');
        assert.equal(beta.tasks.value.length, 0);
    } finally {
        manager.dispose();
    }
});

test('each background generation gets one current notice and discarding removes it', async () => {
    const item = fixture(),
        { manager } = item;
    try {
        const alpha = manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        const id = await alpha.createTask([{ nodeId: 'source' }], 'canvas');
        const first = alpha.confirm(id, alpha.getTask(id).preview.version);
        await until(() => item.signals.length === 1);
        manager.detach('alpha');
        item.releases[0]();
        await first;
        await until(() => manager.notices.value.length === 1);
        manager.dismiss(id);
        manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        await alpha.refresh(id);
        const second = alpha.confirm(id, alpha.getTask(id).preview.version);
        await until(() => item.signals.length === 2);
        manager.detach('alpha');
        item.releases[1]();
        await second;
        await until(() => manager.notices.value.length === 1);
        assert.equal(manager.notices.value[0].taskId, id);
        alpha.discard(id);
        assert.equal(manager.notices.value.length, 0);
    } finally {
        manager.dispose();
    }
});

test('background readonly and membership replacement stop or clear the original room without reopening it', async () => {
    const item = fixture(),
        { manager } = item;
    try {
        const alpha = manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        const id = await alpha.createTask([{ nodeId: 'source' }], 'canvas');
        const generation = alpha.confirm(id, alpha.activeTask().preview.version);
        await until(
            () => item.signals.length === 1 && alpha.getTask(id)?.draft?.displayText === 'Partial',
        );
        manager.detach('alpha');
        item.access.set('alpha', { state: 'readonly', memberRecordId: 'alpha-member' });
        await until(() => item.signals[0].aborted);
        assert.equal(alpha.getTask(id).locked, true);
        item.releases[0]();
        await generation;
        assert.equal(alpha.getTask(id).draft.displayText, 'Partial');
        item.access.set('alpha', { state: 'readonly', memberRecordId: 'replacement-member' });
        await until(() => alpha.tasks.value.length === 0);
        assert.equal(manager.notices.value.length, 0);
    } finally {
        manager.dispose();
    }
});

test('uncertain access hides an ongoing stream and same-membership recovery reveals its received body', async () => {
    const item = fixture(),
        { manager } = item;
    try {
        const alpha = manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        const id = await alpha.createTask([{ nodeId: 'source' }], 'canvas');
        const generation = alpha.confirm(id, alpha.activeTask().preview.version);
        await until(() => item.signals.length === 1);
        item.access.set('alpha', { state: 'unknown' });
        await manager.verify('alpha');
        assert.equal(alpha.getTask(id).locked, true);
        assert.equal(item.signals[0].aborted, false);
        item.releases[0]();
        await generation;
        assert.equal(alpha.getTask(id).draft.displayText, 'Partial complete');
        item.access.set('alpha', { state: 'editable', memberRecordId: 'alpha-member' });
        await manager.verify('alpha');
        assert.equal(alpha.getTask(id).locked, false);
        assert.equal(alpha.getTask(id).phase, 'complete');
    } finally {
        manager.dispose();
    }
});

test('expired authentication locks every room and explicit logout clears all temporary tasks', async () => {
    const item = fixture(),
        { manager } = item;
    try {
        const alpha = manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        await alpha.createTask([{ nodeId: 'source' }], 'canvas');
        manager.detach('alpha');
        manager.reconcile(null, false);
        assert.equal(alpha.activeTask().locked, true);
        manager.reconcile({ ...item.identity, sessionId: 'new-session' }, true);
        await manager.verify('alpha');
        manager.attach('alpha', item.binding);
        await manager.verify('alpha');
        assert.equal(alpha.activeTask().locked, false);
        assert.equal(alpha.activeTask().preview, null);
        item.events.dispatchEvent(new Event('auth-cleared'));
        assert.equal(alpha.tasks.value.length, 0);
        assert.equal(manager.workspace('alpha'), null);
    } finally {
        manager.dispose();
    }
});
