import assert from 'node:assert/strict'
import * as Y from 'yjs'
import {
    clearYjsDocument,
    hasYjsContent,
    isRemoteYjsOrigin
} from '../src/composables/yjsDocument.ts'

const doc = new Y.Doc()
const nodes = doc.getMap('nodes')
const edges = doc.getMap('edges')
const collaboration = doc.getMap('collaboration')
const node = new Y.Map()
const content = new Y.Text()
content.insert(0, 'draft')
node.set('contentText', content)
nodes.set('node-a', node)
edges.set('edge-a', new Y.Map([['sourceId', 'node-a']]))
collaboration.set('generation', 4)

assert.equal(hasYjsContent(doc), true, 'node/edge entries count as local canvas content')

let observedMap = null
let observedTransactions = 0
nodes.observeDeep((events, transaction) => {
    observedMap = events[0]?.target
    observedTransactions += 1
    assert.equal(transaction.origin, 'generation-conflict-reset')
})
let docUpdates = 0
doc.on('update', () => { docUpdates += 1 })

doc.transact(() => {
    clearYjsDocument(doc)
}, 'generation-conflict-reset')

assert.equal(nodes, doc.getMap('nodes'), 'the nodes shared type retains its identity')
assert.equal(edges, doc.getMap('edges'), 'the edges shared type retains its identity')
assert.equal(collaboration, doc.getMap('collaboration'), 'the collaboration shared type retains its identity')
assert.equal(observedMap, nodes, 'existing deep observers remain attached to the nodes map')
assert.equal(observedTransactions, 1, 'clear is a single atomic Yjs transaction')
assert.equal(docUpdates, 1, 'one update is emitted for the reset transaction')
assert.equal(nodes.size, 0)
assert.equal(edges.size, 0)
assert.equal(collaboration.size, 0)
assert.equal(hasYjsContent(doc), false)

const provider = {}
const persistence = {}
assert.equal(isRemoteYjsOrigin(provider, provider, persistence), true)
assert.equal(isRemoteYjsOrigin(persistence, provider, persistence), true)
assert.equal(isRemoteYjsOrigin(null, provider, persistence), false)
assert.equal(isRemoteYjsOrigin(null, null, null), false, 'an offline local transaction is not a null provider replay')
assert.equal(isRemoteYjsOrigin('node-content-migration', null, null), true)
assert.equal(isRemoteYjsOrigin('generation-conflict-reset', null, null), true)

doc.destroy()
console.log('Yjs document reset and offline-origin checks passed.')
