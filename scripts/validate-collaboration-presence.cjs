const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const ts = require('typescript')

function loadTypeScript(filename, mocks = {}) {
    const absolutePath = path.resolve(__dirname, filename)
    const source = fs.readFileSync(absolutePath, 'utf8')
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText
    const production = new Module(absolutePath, module)
    production.filename = absolutePath
    production.paths = Module._nodeModulePaths(path.dirname(absolutePath))
    const originalRequire = production.require.bind(production)
    production.require = request => Object.prototype.hasOwnProperty.call(mocks, request) ? mocks[request] : originalRequire(request)
    production._compile(compiled, absolutePath)
    return production.exports
}

const { filterMembersByViewMode, getMemberViewMode, getMindmapCollaboratorFocuses } = loadTypeScript('../src/utils/collaborationPresence.ts')

function member(clientId, viewMode, extra = {}) {
    return {
        clientId,
        user: { name: `Member ${clientId}`, color: `#${String(clientId).padStart(6, '0')}` },
        ...(viewMode ? { viewMode } : {}),
        ...extra
    }
}

const legacyCanvas = member(2, undefined, { cursor: { x: 20, y: 30 } })
const canvasMember = member(3, 'canvas', { cursor: { x: 40, y: 50 } })
const graphMember = member(4, 'mindmap', { cursor: { x: 900, y: 800 }, hoveredNodeId: 'node-a' })
assert.equal(getMemberViewMode(legacyCanvas), 'canvas', 'legacy awareness without a mode remains Canvas-compatible')
assert.deepEqual(filterMembersByViewMode([legacyCanvas, canvasMember, graphMember], 'canvas'), [legacyCanvas, canvasMember], 'Canvas sees only Canvas and legacy members')
assert.deepEqual(filterMembersByViewMode([legacyCanvas, canvasMember, graphMember], 'mindmap'), [graphMember], 'Graph sees only Graph members')

const focuses = getMindmapCollaboratorFocuses([legacyCanvas, canvasMember, graphMember], ['node-a', 'node-b'])
assert.deepEqual(focuses.get('node-a'), [graphMember], 'Graph focus follows a shared node ID and ignores Canvas coordinates')
assert.equal(focuses.has('node-b'), false, 'does not invent a focus for an unhovered node')
assert.equal(getMindmapCollaboratorFocuses([graphMember], ['node-b']).size, 0, 'ignores a remote node removed from the shared graph')
const differentLocalLayout = { 'node-a': { x: -500, y: 900 }, 'node-b': { x: 500, y: -900 } }
assert.deepEqual(
    [...getMindmapCollaboratorFocuses([graphMember], Object.keys(differentLocalLayout)).entries()],
    [...getMindmapCollaboratorFocuses([graphMember], ['node-a', 'node-b']).entries()],
    'the same shared node focus is resolved across different client-local layouts'
)

const { Awareness } = require('y-protocols/awareness')
const { Doc } = require('yjs')

const vueMock = {
    ref: value => ({ value }),
    onUnmounted: () => {}
}
const { useAwareness } = loadTypeScript('../src/composables/useAwareness.ts', { vue: vueMock, yjs: {} })
const doc = new Doc()
const awarenessTransport = new Awareness(doc)
const published = []
awarenessTransport.on('update', () => published.push(awarenessTransport.getLocalState()))
const awarenessClient = useAwareness({
    provider: vueMock.ref({ awareness: awarenessTransport }),
    userId: 'local-user',
    userName: 'Local user',
    userColor: '#123456'
})
awarenessClient.initialize()
published.length = 0
awarenessClient.updateCursor(10, 20)
assert.equal(published.length, 1, 'one Canvas sample sends only one presence update')
assert.deepEqual(awarenessTransport.getLocalState().cursor, { x: 10, y: 20 }, 'publishes coordinates in Canvas mode')
awarenessClient.updateHoveredNode('ignored-in-canvas')
assert.equal(awarenessTransport.getLocalState().hoveredNodeId, null, 'Canvas mode never publishes a Graph node focus')

published.length = 0
awarenessClient.updateViewMode('mindmap')
assert.equal(published.length, 1, 'switch and pointer reset are atomic for legacy clients')
assert.equal(awarenessTransport.getLocalState().cursor, null, 'mode switch clears the old coordinate cursor')
assert.equal(awarenessTransport.getLocalState().hoveredNodeId, null, 'mode switch clears the old node focus')
awarenessClient.updateCursor(999, 999)
assert.equal(awarenessTransport.getLocalState().cursor, null, 'Graph mode does not publish local-layout coordinates')
awarenessClient.updateHoveredNode('node-a')
assert.equal(awarenessTransport.getLocalState().hoveredNodeId, 'node-a', 'Graph mode publishes only the hovered shared node ID')

awarenessClient.updateViewMode('canvas')
assert.equal(awarenessTransport.getLocalState().hoveredNodeId, null, 'returning to Canvas clears the Graph focus')
assert.equal(awarenessTransport.getLocalState().cursor, null, 'returning to Canvas starts without a stale coordinate')
awarenessTransport.states.set(8, { user: { name: 'Older client', color: '#abcdef' }, cursor: { x: 1, y: 2 } })
awarenessTransport.states.set(9, { user: { name: 'Graph peer', color: '#fedcba' }, viewMode: 'mindmap', hoveredNodeId: 'node-b' })
awarenessTransport.emit('change', [{ added: [8, 9], updated: [], removed: [] }, 'remote'])
assert.equal(awarenessClient.otherUsers.value.find(user => user.clientId === 8).viewMode, undefined, 'does not guess a legacy client mode in its public state')
assert.equal(filterMembersByViewMode(awarenessClient.otherUsers.value, 'mindmap').some(user => user.clientId === 8), false, 'does not misread legacy cursors as Graph positions')
assert.equal(filterMembersByViewMode(awarenessClient.otherUsers.value, 'mindmap').some(user => user.clientId === 9), true)

awarenessClient.destroy()
doc.destroy()
assert.equal(awarenessClient.otherUsers.value.length, 0, 'destroy removes local presence subscriptions')

console.log('Collaboration presence validation passed: mode filtering, legacy compatibility, switch cleanup and node-ID focus.')
