import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as Y from 'yjs';
const require = createRequire(import.meta.url);
const { temporaryDirectory } = require('./test-support/test-runtime.cjs');
const output = path.join(temporaryDirectory('ai-adoption'), 'adoption.mjs');
await build({
    stdin: {
        contents:
            "export * from './src/features/ai/adoption.ts'; export * from './src/features/ai/provenance.ts'; export * from './src/composables/useYjsNodes.ts'",
        resolveDir: process.cwd(),
    },
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    outfile: output,
});
const { createAiAdoption, useYjsNodes, maintainAiGraph } = await import(pathToFileURL(output).href);

function fixture(extra = {}) {
    const doc = new Y.Doc();
    doc.getMap('collaboration').set('generation', 1);
    const nodes = useYjsNodes({
        getDoc: () => doc,
        additionalTrackedMaps: () => [doc.getMap('edges')],
    });
    nodes.initialize();
    nodes.createNode({
        id: 'source',
        x: 0,
        y: 0,
        width: 180,
        height: 120,
        fill: '#667eea',
        stroke: '#5568d3',
        content: { kind: 'text', data: 'Release Friday.' },
    });
    let reads = 0;
    const adoption = createAiAdoption({
        context: () => ({
            doc,
            generation: 1,
            writable: true,
            identity: 'service/account/session',
        }),
        checkAccess: async () => true,
        transact: (action) => nodes.transactIsolated(action, 'ai-adoption'),
        readback: async () => {
            reads++;
            const copy = new Y.Doc();
            Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
            return { doc: copy, generation: 1, release: () => copy.destroy() };
        },
        ...extra,
    });
    const input = {
        body: 'Reviewed result',
        kind: 'text',
        sources: [{ nodeId: 'source', scope: 'whole', viaSummary: false }],
        parentId: 'source',
        position: { x: 200, y: 0 },
        identity: 'service/account/session',
    };
    return { doc, nodes, adoption, input, reads: () => reads };
}

test('adoption creates one ordinary node with ordered references and one separately undoable relation', async () => {
    const { doc, nodes, adoption, input, reads } = fixture();
    nodes.updateNodeContent('source', 'Before adoption');
    const operation = adoption.prepare(input);
    await Promise.all([adoption.commit(operation), adoption.commit(operation)]);
    assert.equal(operation.status, 'confirmed');
    assert.equal(reads(), 1);
    assert.equal(doc.getMap('nodes').size, 2);
    assert.equal(doc.getMap('edges').size, 1);
    const result = doc.getMap('nodes').get(operation.nodeId);
    assert.equal(result.get('contentText').toString(), 'Reviewed result');
    assert.deepEqual(result.get('content').get('metadata').ai.sources, input.sources);
    nodes.updateNodeContent('source', 'After adoption');
    nodes.undo();
    assert.equal(
        doc.getMap('nodes').get('source').get('contentText').toString(),
        'Before adoption',
    );
    assert.equal(doc.getMap('nodes').size, 2);
    nodes.undo();
    assert.equal(doc.getMap('nodes').size, 1);
    assert.equal(doc.getMap('edges').size, 0);
    assert.equal(
        doc.getMap('nodes').get('source').get('contentText').toString(),
        'Before adoption',
    );
    nodes.redo();
    assert.equal(doc.getMap('nodes').size, 2);
    assert.equal(doc.getMap('edges').size, 1);
    nodes.destroy();
    doc.destroy();
});

test('a failed readback preserves the operation and retries only its original IDs', async () => {
    let allowRead = false,
        replica;
    const item = fixture({
        readback: async () => {
            if (!allowRead) throw Error('readback-timeout');
            replica = new Y.Doc();
            Y.applyUpdate(replica, Y.encodeStateAsUpdate(item.doc));
            return { doc: replica, generation: 1, release: () => replica.destroy() };
        },
    });
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'pending');
    const update = Y.encodeStateAsUpdate(item.doc);
    allowRead = true;
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'confirmed');
    assert.deepEqual(Y.encodeStateAsUpdate(item.doc), update);
    item.nodes.destroy();
    item.doc.destroy();
});

test('a new server room uses generation zero before any snapshot writes the generation map', async () => {
    const item = fixture({
        context: () => ({
            doc: item.doc,
            generation: 0,
            writable: true,
            identity: item.input.identity,
        }),
        readback: async () => {
            const replica = new Y.Doc();
            Y.applyUpdate(replica, Y.encodeStateAsUpdate(item.doc));
            return { doc: replica, generation: 0, release: () => replica.destroy() };
        },
    });
    item.doc.getMap('collaboration').delete('generation');
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'confirmed');
    item.nodes.destroy();
    item.doc.destroy();
});

test('deleting a chosen parent before the write retains an unwritten draft', async () => {
    const item = fixture({
        checkAccess: async () => {
            item.doc.getMap('nodes').delete('source');
            return true;
        },
    });
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'failed');
    assert.equal(operation.error, 'parent-unavailable');
    assert.equal(item.doc.getMap('nodes').size, 0);
    assert.equal(item.doc.getMap('edges').size, 0);
    item.nodes.destroy();
    item.doc.destroy();
});

test('an observer deleting a committed result never makes a retry recreate it', async () => {
    const item = fixture();
    const operation = item.adoption.prepare(item.input);
    let removed = false;
    const remove = () => {
        if (removed || !item.doc.getMap('nodes').has(operation.nodeId)) return;
        removed = true;
        item.doc.transact(() => {
            item.doc.getMap('nodes').delete(operation.nodeId);
            item.doc.getMap('edges').delete(operation.edgeId);
        }, 'another-editor');
    };
    item.doc.on('afterTransaction', remove);
    await item.adoption.commit(operation);
    item.doc.off('afterTransaction', remove);
    assert.equal(operation.written, true);
    const before = Y.encodeStateAsUpdate(item.doc);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'changed');
    assert.deepEqual(Y.encodeStateAsUpdate(item.doc), before);
    item.nodes.destroy();
    item.doc.destroy();
});

test('partial writes and edits before verification stay reviewable without replaying or overwriting', async () => {
    const item = fixture({
        transact: (action) => {
            action();
            item.doc.getMap('edges').clear();
        },
    });
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'incomplete');
    item.nodes.updateNodeContent(operation.nodeId, 'Collaborator revised the result');
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'changed');
    assert.equal(item.doc.getMap('nodes').size, 2);
    assert.equal(
        item.doc.getMap('nodes').get(operation.nodeId).get('contentText').toString(),
        'Collaborator revised the result',
    );
    assert.equal(item.doc.getMap('edges').size, 0);
    item.nodes.destroy();
    item.doc.destroy();
});

test('a snapshot generation change invalidates a pending operation without replay', async () => {
    const item = fixture({
        readback: async () => {
            throw Error('readback-timeout');
        },
    });
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    item.doc.getMap('collaboration').set('generation', 2);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'generation-changed');
    assert.equal(item.doc.getMap('nodes').size, 2);
    item.nodes.destroy();
    item.doc.destroy();
});

test('snapshot generation changes invalidate both undo and redo from the previous generation', async () => {
    const item = fixture();
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    item.nodes.undo();
    assert.equal(item.nodes.canRedo.value, true);
    item.doc.transact(() => {
        item.doc.getMap('nodes').clear();
        item.doc.getMap('edges').clear();
        item.doc.getMap('collaboration').set('generation', 2);
    }, 'remote-snapshot');
    assert.equal(item.nodes.canRedo.value, false);
    assert.equal(item.nodes.canUndo.value, false);
    item.nodes.redo();
    assert.equal(item.doc.getMap('nodes').size, 0);
    item.nodes.destroy();
    item.doc.destroy();
});

test('concurrent deletion retains the result and repairs the shared relation after merge and redo', async () => {
    const item = fixture(),
        peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(item.doc));
    const operation = item.adoption.prepare(item.input);
    peer.getMap('nodes').delete('source');
    await item.adoption.commit(operation);
    const detached = [];
    const release = maintainAiGraph(
        item.doc,
        () => true,
        (nodeId) => detached.push(nodeId),
    );
    Y.applyUpdate(item.doc, Y.encodeStateAsUpdate(peer));
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(item.doc));
    assert.equal(item.doc.getMap('nodes').size, 1);
    assert.equal(item.doc.getMap('edges').size, 0);
    assert.equal(peer.getMap('edges').size, 0);
    assert.deepEqual(detached, [operation.nodeId]);
    assert.equal(
        item.doc.getMap('nodes').get(operation.nodeId).get('contentText').toString(),
        'Reviewed result',
    );
    item.nodes.undo();
    item.nodes.redo();
    assert.equal(item.doc.getMap('edges').size, 0);
    assert.equal(item.doc.getMap('nodes').size, 1);
    release();
    item.nodes.destroy();
    item.doc.destroy();
    peer.destroy();
});

test('parent deletion by an observer after a full write confirms the detached result', async () => {
    const item = fixture();
    const release = maintainAiGraph(item.doc, () => true);
    let deleted = false;
    const removeParent = () => {
        if (deleted || item.doc.getMap('edges').size === 0) return;
        deleted = true;
        item.doc.getMap('nodes').delete('source');
    };
    item.doc.on('afterTransaction', removeParent);
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    assert.equal(operation.status, 'detached');
    assert.equal(item.doc.getMap('nodes').has(operation.nodeId), true);
    assert.equal(item.doc.getMap('edges').size, 0);
    item.doc.off('afterTransaction', removeParent);
    release();
    item.nodes.destroy();
    item.doc.destroy();
});

test('readonly clients leave repairs to a writer and preserve a collaborator reparented edge', async () => {
    const item = fixture();
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    const stopReadonly = maintainAiGraph(item.doc, () => false);
    item.doc.getMap('nodes').delete('source');
    assert.equal(item.doc.getMap('edges').size, 1);
    stopReadonly();
    item.doc.getMap('edges').get(operation.edgeId).set('sourceId', 'collaborator-parent');
    const stopWriter = maintainAiGraph(item.doc, () => true);
    assert.equal(
        item.doc.getMap('edges').get(operation.edgeId).get('sourceId'),
        'collaborator-parent',
    );
    stopWriter();
    item.nodes.destroy();
    item.doc.destroy();
});

test('only changes to the result body mark it as edited and preserve all source references', async () => {
    const item = fixture();
    const release = maintainAiGraph(item.doc, () => true);
    const operation = item.adoption.prepare(item.input);
    await item.adoption.commit(operation);
    const node = item.doc.getMap('nodes').get(operation.nodeId);
    assert.notEqual(node.get('content').get('metadata').ai.edited, true);
    item.nodes.updateNodePosition(operation.nodeId, 50, 50);
    item.nodes.updateNodeContent('source', 'Changed source');
    assert.notEqual(node.get('content').get('metadata').ai.edited, true);
    node.get('contentText').insert(0, 'Human correction. ');
    assert.equal(node.get('content').get('metadata').ai.edited, true);
    assert.deepEqual(node.get('content').get('metadata').ai.sources, item.input.sources);
    release();
    item.nodes.destroy();
    item.doc.destroy();
});
