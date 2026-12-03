const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const Y = require('yjs')

const srcRoot = path.resolve(__dirname, '../src')
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, parent, isMain, options) {
    const resolvedRequest = request.startsWith('@/')
        ? path.resolve(srcRoot, request.slice(2))
        : request
    return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

require.extensions['.ts'] = (loadedModule, filename) => {
    const source = fs.readFileSync(filename, 'utf8')
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true
        }
    }).outputText
    loadedModule._compile(compiled, filename)
}

const { useYjsEdges } = require('../src/composables/useYjsEdges.ts')
const { resolveMindmapRelation } = require('../src/features/mindmap/relationRules.ts')
const tick = async () => { await Promise.resolve(); await Promise.resolve() }

async function main() {
    const doc = new Y.Doc()
    const edges = useYjsEdges({ getDoc: () => doc })
    edges.initialize()

    const legacy = new Y.Map()
    legacy.set('sourceId', 'legacy-a')
    legacy.set('targetId', 'legacy-b')
    doc.getMap('edges').set('legacy-no-arrows', legacy)

    const oldCanvas = new Y.Map()
    oldCanvas.set('sourceId', 'canvas-parent')
    oldCanvas.set('targetId', 'canvas-child')
    oldCanvas.set('startArrow', 'none')
    oldCanvas.set('endArrow', 'arrow')
    doc.getMap('edges').set('old-canvas-single-arrow', oldCanvas)
    await tick()

    const legacyEdge = edges.getEdge('legacy-no-arrows')
    assert.equal(legacyEdge.endArrow, 'arrow', 'renderer keeps its existing visual fallback')
    assert.equal(legacyEdge.storedArrows.start, undefined, 'missing start marker stays distinguishable')
    assert.equal(legacyEdge.storedArrows.end, undefined, 'missing end marker stays distinguishable')
    assert.equal(resolveMindmapRelation(legacyEdge).relationKind, 'bidirectional')
    assert.deepEqual(resolveMindmapRelation(edges.getEdge('old-canvas-single-arrow')), {
        sourceId: 'canvas-parent', targetId: 'canvas-child', relationKind: 'parent-child'
    })

    const edgeId = edges.createEdge({
        sourceId: 'new-parent',
        targetId: 'new-child',
        type: 'bezier',
        color: '#000000',
        strokeWidth: 2,
        startArrow: 'none',
        endArrow: 'arrow'
    })
    assert.equal(doc.getMap('edges').get(edgeId).get('relationKind'), 'parent-child')

    edges.updateEdge(edgeId, { startArrow: 'arrow' })
    assert.equal(doc.getMap('edges').get(edgeId).get('relationKind'), 'bidirectional', 'two visible endpoint markers are bidirectional')

    edges.updateEdge(edgeId, { endArrow: 'none' })
    assert.equal(doc.getMap('edges').get(edgeId).get('relationKind'), 'parent-child')
    await tick()
    assert.deepEqual(resolveMindmapRelation(edges.getEdge(edgeId)), {
        sourceId: 'new-child', targetId: 'new-parent', relationKind: 'parent-child'
    }, 'start marker reverses the parent-to-child projection')

    edges.destroy()
    doc.destroy()
    console.log('Yjs edge relation checks passed: legacy preservation, create/edit semantics, and reversed arrow direction.')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
