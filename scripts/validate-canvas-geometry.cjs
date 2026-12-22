const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { computed, reactive } = require('vue')

function loadSfcFunction(relativePath, functionName, setupScript = true) {
    const sourcePath = path.join(__dirname, '..', relativePath)
    const sfc = fs.readFileSync(sourcePath, 'utf8')
    const scriptBlock = [...sfc.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
        .find(match => setupScript ? /\bsetup\b/.test(match[1]) : !/\bsetup\b/.test(match[1]))
    assert.ok(scriptBlock, `Missing ${setupScript ? 'setup' : 'normal'} script in ${relativePath}`)

    const scriptSource = ts.createSourceFile(
        sourcePath,
        scriptBlock[2],
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS
    )
    const declaration = scriptSource.statements.find(statement =>
        ts.isFunctionDeclaration(statement) && statement.name?.text === functionName
    )
    assert.ok(declaration, `Missing production function ${functionName} in ${relativePath}`)

    const compiled = ts.transpileModule(
        `${declaration.getText(scriptSource)}\nmodule.exports.${functionName} = ${functionName}`,
        {
            compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                target: ts.ScriptTarget.ES2022,
                esModuleInterop: true
            }
        }
    ).outputText
    const functionModule = new Module(`${sourcePath}#${functionName}`, module)
    functionModule.filename = sourcePath
    functionModule.paths = Module._nodeModulePaths(path.dirname(sourcePath))
    functionModule._compile(compiled, sourcePath)
    return functionModule.exports[functionName]
}

function loadTypeScript(relativePath) {
    const sourcePath = path.join(__dirname, '..', relativePath)
    const source = fs.readFileSync(sourcePath, 'utf8')
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true
        }
    }).outputText
    const testModule = new Module(sourcePath, module)
    testModule.filename = sourcePath
    testModule.paths = Module._nodeModulePaths(path.dirname(sourcePath))
    testModule._compile(compiled, sourcePath)
    return testModule.exports
}

const { getAnchorPoint } = loadTypeScript('src/utils/edgeAnchors.ts')
const { filterContextMenuActions, isContextMenuActionAllowed } = loadTypeScript('src/utils/contextMenuPolicy.ts')
const { getNodeShapeGeometry, getNodeContentBounds } = loadTypeScript('src/utils/nodeShapes.ts')
const { getSelectionObjects, remapSelectionEdges } = loadTypeScript('src/utils/canvasClipboard.ts')
const { getAdaptiveGridSteps, createAdaptiveGridLines } = loadTypeScript('src/utils/adaptiveCanvasGrid.ts')
const { resolveCanvasNodePaint } = loadTypeScript('src/utils/canvasNodePaint.ts')
const { getUnoccludedTransformerAnchors } = loadTypeScript('src/components/canvas/transformerAnchors.ts')
const { buildNodeOcclusionIndex, createNodeOcclusionMask } = loadTypeScript('src/utils/nodeOcclusionMask.ts')
const buildNodeOcclusionMaskForProps = loadSfcFunction(
    'src/components/canvas/NodeContentOverlay.vue', 'buildNodeOcclusionMaskForProps'
)
const sortOverlayOcclusionNodes = loadSfcFunction(
    'src/views/CanvasView.vue', 'sortOverlayOcclusionNodes'
)

assert.deepEqual(getAdaptiveGridSteps(0.1, 20), { minor: 500, major: 2500 })
assert.deepEqual(getAdaptiveGridSteps(0.3, 20), { minor: 100, major: 500 })
assert.deepEqual(getAdaptiveGridSteps(0.75, 20), { minor: 20, major: 100 })
const overviewGrid = createAdaptiveGridLines({ left: -6000, top: -4000, right: 6000, bottom: 4000 }, 0.1, 20)
assert.ok(overviewGrid.some(line => line.level === 'major' && line.strokeWidth * 0.1 === 1), 'Overview grid must keep major lines at a stable screen-pixel weight')
assert.ok(overviewGrid.every(line => line.strokeWidth * 0.1 === 1), 'Grid lines must remain approximately one screen pixel at every zoom')
const lowZoomCount = createAdaptiveGridLines({ left: 0, top: 0, right: 12000, bottom: 8000 }, 0.1, 20).length
const midZoomCount = createAdaptiveGridLines({ left: 0, top: 0, right: 1200 / 0.3, bottom: 800 / 0.3 }, 0.3, 20).length
const highZoomCount = createAdaptiveGridLines({ left: 0, top: 0, right: 1600, bottom: 800 / 0.75 }, 0.75, 20).length
assert.ok(lowZoomCount < midZoomCount && midZoomCount < highZoomCount, 'Zoomed-out grid must render fewer Konva lines than closer views')
assert.deepEqual(resolveCanvasNodePaint({ fill: '#ffffff', stroke: '#e0e0e0', content: { kind: 'image' } }, { background: '#24272b', border: '#3e4248' }), { fill: '#24272b', stroke: '#3e4248' })
assert.deepEqual(resolveCanvasNodePaint({ fill: '#f00', stroke: '#0f0', content: { kind: 'image' } }, { background: '#24272b', border: '#3e4248' }), { fill: '#f00', stroke: '#0f0' }, 'Image nodes with custom fill/border must keep their explicit styling')
assert.deepEqual(resolveCanvasNodePaint({ fill: '#ffffff', stroke: '#e0e0e0', content: { kind: 'markdown' } }, { background: '#24272b', border: '#3e4248' }), { fill: '#ffffff', stroke: '#e0e0e0' }, 'Non-image node styles must remain unchanged')
const renderedImage = { rectConfig: { fill: '#ffffff', stroke: '#e0e0e0' }, content: { kind: 'image' } }
assert.deepEqual(resolveCanvasNodePaint(renderedImage, { background: '#24272b', border: '#3e4248' }), { fill: '#24272b', stroke: '#3e4248' }, 'Actual RenderNode paint in rectConfig must follow the dark theme')
assert.deepEqual(resolveCanvasNodePaint(renderedImage, { background: '#f3f5f8', border: '#e0e0e0' }), { fill: '#f3f5f8', stroke: '#e0e0e0' }, 'The same stored image must follow a theme switch without changing the document')
const transformerHandles = [
    { name: 'top-left', x: 0, y: 0, width: 10, height: 10 },
    { name: 'bottom-right', x: 90, y: 90, width: 10, height: 10 }
]
assert.deepEqual(
    getUnoccludedTransformerAnchors(transformerHandles, [{ x: 94, y: 94, width: 40, height: 24 }]),
    ['top-left'],
    'A multi-selection resize handle overlapping an unselected card must be hidden'
)
assert.deepEqual(
    getUnoccludedTransformerAnchors(transformerHandles, [{ x: 100, y: 100, width: 40, height: 24 }]),
    ['top-left', 'bottom-right'],
    'Non-overlapping group handles must remain available'
)
assert.deepEqual(renderedImage.rectConfig, { fill: '#ffffff', stroke: '#e0e0e0' }, 'Theme resolution must not mutate collaborative node styles')
assert.deepEqual(resolveCanvasNodePaint({ rectConfig: { fill: '#7a4b55', stroke: '#d97588' }, content: { kind: 'markdown' } }, { background: '#24272b', border: '#3e4248' }), { fill: '#7a4b55', stroke: '#d97588' }, 'Regular RenderNode styling must be preserved')

const canvasViewSource = fs.readFileSync(path.join(__dirname, '../src/views/CanvasView.vue'), 'utf8')
assert.match(canvasViewSource,
    /const overlayOcclusionIndex = computed\(\(\) =>\s*buildNodeOcclusionIndex\(sortOverlayOcclusionNodes\(canvasNodes\.value\)\)\s*\)/,
    'The occlusion index must depend on the stable full node collection, not the camera-culled overlay list')
assert.match(canvasViewSource,
    /\.filter\(\(?node\)? => isNodeInOverlayViewport\(node, overlayViewportRect\.value\)\)/,
    'HTML overlays must retain their independent viewport culling')
assert.doesNotMatch(canvasViewSource,
    /buildNodeOcclusionIndex\(visibleOverlayNodes\.value\)/,
    'Camera-dependent visible overlay arrays must not invalidate the occlusion index')

const sortedOcclusionNodes = sortOverlayOcclusionNodes([
    { id: 'z-high', zIndex: 20 },
    { id: 'z-low-first', zIndex: 0 },
    { id: 'z-low-second', zIndex: 0 },
    { id: 'z-middle', zIndex: 10 }
])
assert.deepEqual(sortedOcclusionNodes.map(node => node.id),
    ['z-low-first', 'z-low-second', 'z-middle', 'z-high'],
    'The full-node occlusion index must use stable ascending render order, including ties')

const occlusionIndex = buildNodeOcclusionIndex([
    { id: 'bottom', x: 0, y: 0, width: 100, height: 60, rotation: 0, shape: 'rect' },
    { id: 'upper-ellipse', x: 40, y: 20, width: 90, height: 50, rotation: 25, shape: 'ellipse' },
    { id: 'upper-diamond', x: 65, y: 35, width: 70, height: 70, rotation: -15, shape: 'diamond' },
    { id: 'far-away', x: 2400, y: 2400, width: 100, height: 60, shape: 'rect' }
])
assert.deepEqual(occlusionIndex.get('bottom')?.map(node => node.id), ['upper-ellipse', 'upper-diamond'],
    'A lower overlay should only receive overlapping higher-z silhouettes for its mask')
assert.deepEqual(occlusionIndex.get('upper-ellipse')?.map(node => node.id), ['upper-diamond'],
    'An overlay is masked only by overlapping nodes above it in render order')
assert.deepEqual(occlusionIndex.get('far-away'), [], 'Non-overlapping nodes must not produce overlay mask paths')
const encodedMask = createNodeOcclusionMask(
    { id: 'bottom', x: 0, y: 0, width: 100, height: 60, shape: 'rect' },
    occlusionIndex.get('bottom') || [],
    { scale: 0.3, position: { x: 40, y: 60 } }
)
assert.ok(encodedMask, 'Overlapping higher-z shapes must produce a CSS mask for the lower HTML content')
const maskSvg = decodeURIComponent(encodedMask.split(',')[1])
assert.equal((maskSvg.match(/<path /g) || []).length, 2, 'Only the overlapping ellipse and diamond are serialized into the mask')
assert.match(maskSvg, /<svg[^>]+width="100"[^>]+height="60"[^>]+viewBox="0 0 100 60"/,
    'Occlusion masks should use node-local world dimensions, not camera-scaled screen dimensions')
assert.equal(createNodeOcclusionMask(
    { id: 'bottom', x: 0, y: 0, width: 100, height: 60, shape: 'rect' },
    occlusionIndex.get('bottom') || [],
    { scale: 0.3, position: { x: -2000, y: 1600 } }
), encodedMask, 'Panning the camera must not change the node-local occlusion mask')

const reactiveOverlayProps = reactive({
    nodeId: 'reactive-mask-target', x: 0, y: 0, width: 100, height: 60,
    rotation: 0, shape: 'rect', cornerRadius: 8,
    occludingNodes: [{ id: 'reactive-mask-occluder', x: 40, y: 20, width: 60, height: 40, shape: 'ellipse' }],
    stageScale: 0.3,
    stagePosition: { x: 0, y: 0 }
})
let maskBuildCount = 0
const countedMaskBuilder = (...args) => {
    maskBuildCount += 1
    return createNodeOcclusionMask(...args)
}
const reactiveOverlayMask = computed(() => buildNodeOcclusionMaskForProps(reactiveOverlayProps, countedMaskBuilder))
const initialReactiveMask = reactiveOverlayMask.value
assert.ok(initialReactiveMask, 'The production overlay mask builder should create an overlapping-node mask')
assert.equal(maskBuildCount, 1, 'The first overlay mask read should build once')
reactiveOverlayProps.stagePosition.x = 120
reactiveOverlayProps.stagePosition.y = -60
assert.equal(reactiveOverlayMask.value, initialReactiveMask, 'Camera panning must preserve the node-local mask')
assert.equal(maskBuildCount, 1, 'Camera translation must not invalidate the production mask computed')
reactiveOverlayProps.stageScale = 0.5
reactiveOverlayMask.value
assert.equal(maskBuildCount, 2, 'Changing zoom must rebuild the mask for screen-pixel padding')
reactiveOverlayProps.x = 10
reactiveOverlayMask.value
assert.equal(maskBuildCount, 3, 'Changing node geometry must rebuild the mask')

const largeEllipseMask = createNodeOcclusionMask(
    { id: 'large-lower', x: 0, y: 0, width: 3600, height: 2400, shape: 'rect' },
    [{ id: 'large-ellipse', x: 200, y: 100, width: 3200, height: 2200, shape: 'ellipse' }],
    { scale: 1, position: { x: 0, y: 0 } }
)
const largeEllipsePath = decodeURIComponent(largeEllipseMask.split(',')[1]).match(/<path d="([^"]+)"/)?.[1]
assert.ok(largeEllipsePath && (largeEllipsePath.match(/ L /g) || []).length >= 96,
    'Large ellipse occlusion outlines must adapt their segment count to stay within a fraction of a screen pixel')
const diamondMask = createNodeOcclusionMask(
    { id: 'diamond-lower', x: 0, y: 0, width: 240, height: 240, shape: 'rect' },
    [{ id: 'diamond-upper', x: 40, y: 40, width: 100, height: 100, shape: 'diamond' }],
    { scale: 1, position: { x: 0, y: 0 } }
)
const diamondTop = decodeURIComponent(diamondMask.split(',')[1]).match(/<path d="M ([\d.-]+) ([\d.-]+)/)
assert.ok(diamondTop && Math.abs(Number(diamondTop[2]) - (40 - Math.SQRT2)) < 0.02,
    'Diamond mask vertices must use the true one-screen-pixel normal offset on diagonal edges')
assert.equal(createNodeOcclusionMask(
    { id: 'far-away', x: 2400, y: 2400, width: 100, height: 60, shape: 'rect' },
    occlusionIndex.get('far-away') || [],
    { scale: 0.3, position: { x: 0, y: 0 } }
), null, 'An overlay with no higher-z overlap should skip mask generation')

const rotatedBoundsIndex = buildNodeOcclusionIndex([
    { id: 'rotated-lower', x: 100, y: 100, width: 100, height: 20, rotation: 90, shape: 'rect' },
    { id: 'rotated-overlap', x: 82, y: 145, width: 12, height: 12, rotation: 0, shape: 'diamond' }
])
assert.deepEqual(rotatedBoundsIndex.get('rotated-lower')?.map(node => node.id), ['rotated-overlap'],
    'Rotated shape bounds must be indexed at their transformed position')

const sparseNodes = Array.from({ length: 1200 }, (_, index) => ({
    id: `sparse-${index}`, x: index * 1000, y: (index % 7) * 1000, width: 180, height: 120, shape: 'rect'
}))
const sparseIndex = buildNodeOcclusionIndex(sparseNodes)
assert.equal(sparseIndex.size, sparseNodes.length, 'All visible content overlays should have an index entry')
assert.equal([...sparseIndex.values()].reduce((sum, nodes) => sum + nodes.length, 0), 0,
    'Sparse large canvases should not serialize unrelated nodes as occluders')

const rect = { x: 10, y: 20, width: 100, height: 60, shape: 'rect' }
assert.deepEqual(getAnchorPoint(rect, 'top', null), { x: 60, y: 20 })
assert.deepEqual(getAnchorPoint(rect, 'right', null), { x: 110, y: 50 })
const rectAuto = getAnchorPoint(rect, 'auto', { x: 160, y: 20, width: 40, height: 40 })
assert.equal(rectAuto.x, 110)
assert.ok(rectAuto.y > 40 && rectAuto.y < 50)

const ellipse = { x: 0, y: 0, width: 100, height: 60, shape: 'ellipse' }
const ellipseHit = getAnchorPoint(ellipse, 'auto', { x: 100, y: 20, width: 20, height: 20 })
assert.ok(Math.abs(ellipseHit.x - 100) < 0.001)
assert.ok(Math.abs(ellipseHit.y - 30) < 0.001)

const diamond = { x: 0, y: 0, width: 100, height: 60, shape: 'diamond' }
const diamondHit = getAnchorPoint(diamond, 'auto', { x: 100, y: 20, width: 20, height: 20 })
assert.deepEqual(diamondHit, { x: 100, y: 30 })

const rotated = { x: 10, y: 20, width: 100, height: 60, rotation: 90, shape: 'rect' }
const rotatedTop = getAnchorPoint(rotated, 'top', null)
assert.ok(Math.abs(rotatedTop.x - 10) < 0.001)
assert.ok(Math.abs(rotatedTop.y - 70) < 0.001)

const actions = [{ id: 'node-open' }, { id: 'node-delete' }, { id: 'canvas-fit-view' }]
assert.equal(isContextMenuActionAllowed('node-delete', false), false)
assert.deepEqual(filterContextMenuActions(actions, false).map(item => item.id), ['node-open', 'canvas-fit-view'])
assert.deepEqual(filterContextMenuActions(actions, true).map(item => item.id), ['node-open', 'node-delete', 'canvas-fit-view'])

async function validateNativeShapes() {
    // Instantiate the actual Konva classes used by CanvasStage. Testing only
    // the edge formula would miss an Ellipse drawn around the wrong origin.
    const { default: Konva } = await import('konva')
    for (const shape of ['rect', 'ellipse', 'diamond']) {
        const node = { x: 40, y: 70, width: 180, height: 120, shape }
        const Shape = shape === 'ellipse' ? Konva.Ellipse : shape === 'diamond' ? Konva.Line : Konva.Rect
        for (const rotation of [0, 30, 90]) {
            node.rotation = rotation
            const group = new Konva.Group({ x: node.x, y: node.y, rotation })
            const native = new Shape(getNodeShapeGeometry(node))
            group.add(native)
            if (rotation === 0) assert.deepEqual(group.getClientRect({ skipStroke: true, skipShadow: true }), {
                x: node.x, y: node.y, width: node.width, height: node.height
            }, `${shape} native bounds must match the stored top-left rectangle`)
            for (const anchor of ['top', 'right', 'bottom', 'left']) {
                const point = getAnchorPoint(node, anchor, null)
                const local = native.getAbsoluteTransform().copy().invert().point(point)
                if (shape === 'ellipse') {
                    const boundary = (local.x / (node.width / 2)) ** 2 + (local.y / (node.height / 2)) ** 2
                    assert.ok(Math.abs(boundary - 1) < 1e-8, `${shape} ${rotation}deg ${anchor} must lie on native boundary`)
                } else if (shape === 'diamond') {
                    const boundary = Math.abs(local.x - node.width / 2) / (node.width / 2) + Math.abs(local.y - node.height / 2) / (node.height / 2)
                    assert.ok(Math.abs(boundary - 1) < 1e-8)
                } else {
                    assert.ok(Math.abs(local.x) < 1e-8 || Math.abs(local.x - node.width) < 1e-8 || Math.abs(local.y) < 1e-8 || Math.abs(local.y - node.height) < 1e-8)
                }
            }
            group.destroy()
        }
        const selection = new Shape(getNodeShapeGeometry(node, 4))
        assert.deepEqual(selection.getClientRect({ skipStroke: true, skipShadow: true }), {
            x: -4, y: -4, width: node.width + 8, height: node.height + 8
        }, `${shape} remote selection must expand evenly around the original shape`)
        selection.destroy()
        const safe = getNodeContentBounds(node)
        for (const x of [safe.x, safe.x + safe.width]) {
            for (const y of [safe.y, safe.y + safe.height]) {
                const dx = Math.abs(x - node.width / 2) / (node.width / 2)
                const dy = Math.abs(y - node.height / 2) / (node.height / 2)
                assert.ok(shape === 'ellipse' ? dx * dx + dy * dy < 1 : shape === 'diamond' ? dx + dy < 1 : dx < 1 && dy < 1,
                    `${shape} content rectangle must fit inside the shape, rather than clipping text`)
            }
        }
    }

    const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const edges = [{ id: 'internal', sourceId: 'a', targetId: 'b' }, { id: 'explicit', sourceId: 'b', targetId: 'c' }]
    assert.deepEqual(getSelectionObjects(nodes, edges, { nodeIds: ['a', 'b'], edgeIds: ['explicit'] }), { nodes: nodes.slice(0, 2), edges })
    assert.deepEqual(getSelectionObjects(nodes, edges, { nodeIds: [], edgeIds: ['explicit'] }), { nodes: [], edges: [edges[1]] })
    const idMap = new Map([['a', 'copy-a'], ['b', 'copy-b']])
    assert.deepEqual(remapSelectionEdges(edges, idMap, new Set(['copy-a', 'copy-b', 'c'])), [
        { id: 'internal', sourceId: 'copy-a', targetId: 'copy-b' }, { id: 'explicit', sourceId: 'copy-b', targetId: 'c' }
    ])
    assert.deepEqual(remapSelectionEdges(edges, new Map(), new Set(['a', 'b'])), [edges[0]], 'Pasted edges must not point at missing nodes')
    assert.deepEqual(filterContextMenuActions([{ id: 'selection-copy' }, { id: 'selection-duplicate' }, { id: 'selection-delete' }], false), [{ id: 'selection-copy' }])
    console.log('Canvas geometry, native Konva shapes, content safe areas, mixed selection and context-menu policy checks passed.')
}

validateNativeShapes().catch(error => { console.error(error); process.exitCode = 1 })
