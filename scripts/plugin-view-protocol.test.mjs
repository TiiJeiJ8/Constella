import test from 'node:test'
import assert from 'node:assert/strict'
import * as protocol from '../src/plugins/viewProtocol.ts'

const editor = { nodeId: 'card-1', kind: 'notice-card', readOnly: false }

test('a legacy editor can save text and custom metadata without replacing host fields', () => {
    const metadata = { title: 'Notice', tone: 'info', language: 'zh', options: { tags: ['local'] } }
    const update = { kind: editor.kind, data: 'Updated', metadata: { ...metadata, hostOnly: false, aiSources: [], sources: [] } }
    assert.deepEqual(protocol.editorPatch([editor.nodeId, update], editor), { data: 'Updated', metadata })
    assert.deepEqual(protocol.editorPatch([''], editor), { data: '' })
})

test('read-only, unrelated targets and malformed editor payloads are ignored', () => {
    const patch = { data: 'local' }
    assert.equal(protocol.editorPatch(['new'], { ...editor, readOnly: true }), undefined)
    for (const args of [null, ['other', patch], [editor.nodeId, { data: 2 }],
        [editor.nodeId, { ...patch, kind: 'text' }], [editor.nodeId, patch, true],
        [editor.nodeId, { ...patch, metadata: { options: new Map() } }]]) {
        assert.equal(protocol.editorPatch(args, editor), undefined)
    }
})

test('view content is a JSON copy limited to the custom node', () => {
    const options = { tags: ['one'] }
    const content = { kind: editor.kind, data: 'text', displayMode: 'card', room: 'private',
        metadata: { hostOnly: true, aiSources: ['source'], sources: ['source'], options } }
    const copy = protocol.viewContent(content)
    assert.deepEqual(copy, { kind: editor.kind, data: 'text', displayMode: 'card', metadata: { options } })
    assert.notEqual(copy.metadata.options, options)
})

test('entry modules and translations belong to the selected package and node kind', () => {
    const base = 'constella-plugin://' + 'a'.repeat(32) + '/'
    assert.equal(protocol.moduleUrl(base, './dist/renderer.js'), base + 'dist/renderer.js')
    for (const path of ['/renderer.js', '../other.js', 'https://example.org/plugin.js', 'file:///plugin.js', 'style.css']) {
        assert.throws(() => protocol.moduleUrl(base, path))
    }
    const bundle = { 'canvas.nodeTypes.card': 'Card', canvas: { nodeTypes: { text: 'Text' }, nodeTypeDesc: { card: 'Note' } } }
    assert.equal(protocol.nodeMessage(bundle, 'nodeTypes', 'card'), 'Card')
    assert.equal(protocol.nodeMessage(bundle, 'nodeTypeDesc', 'card'), 'Note')
    assert.equal(protocol.nodeMessage(bundle, 'nodeTypes', 'other'), undefined)
})
