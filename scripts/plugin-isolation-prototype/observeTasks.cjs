const assert = require('node:assert/strict')

module.exports = async function observeTasks({ source, host, frame, save, cancel, waitForRenderer,
    reload = () => host('click("reload")'),
    readPreview = preview => ({ displayed: preview.preview, message: preview.request }) }) {
    const click = id => host('click(' + JSON.stringify(id) + ')')
    const snapshot = () => host('canvas.snapshot()')
    const state = () => host('state()')
    const card = graph => graph.nodes.find(node => node.id === 'card').content
    const tasks = []
    for (const entry of ['canvas', 'editor']) {
        console.log(source, entry, 'preview')
        const graph = await snapshot()
        const initial = await state()
        const initialCount = initial.requests.length
        assert.equal(graph.edges.length, 2)
        const included = graph.edges.find(edge => edge.sourceId === 'first' && edge.targetId === 'second')
        const excluded = graph.edges.find(edge => edge.sourceId === 'card' && edge.targetId === 'second')
        assert(included.label && excluded.label && included.label !== excluded.label)
        await click(entry)
        const preview = await state()
        assert.equal(preview.phase, 'preview')
        const ids = entry === 'canvas' ? ['first', 'second'] : ['first']
        assert.deepEqual(preview.selected.slice().sort(), entry === 'canvas' ? ['card', 'first', 'second'] : ids)
        const materials = ids.map((id, index) => ({ ref: index + 1, text: graph.nodes.find(node => node.id === id).content.data }))
        const relations = entry === 'canvas' ? [{ from: 1, to: 2, kind: 'parent-child', label: included.label }] : []
        const expectedSources = ids.map(nodeId => ({ nodeId, scope: 'whole', summarized: false }))
        assert.deepEqual(preview.parents, ids)
        assert.deepEqual(preview.sources, expectedSources)
        assert.equal(preview.requests.length, initialCount)
        const { displayed, message } = await readPreview(preview)
        assert.equal(message, preview.request)
        assert(materials.every(item => displayed.includes(item.text)))
        assert.equal(displayed.includes(included.label), entry === 'canvas')
        for (const privateValue of [excluded.label, card(graph).data, card(graph).metadata.title]) {
            assert(!displayed.includes(privateValue) && !message.includes(privateValue))
        }
        const newCard = await save(entry)
        assert.equal((await state()).requests.length, initialCount)
        assert.equal((await state()).request, message)
        await click('confirm')
        await click('confirm')
        const streaming = await state()
        assert.equal(streaming.requests.length, initialCount + 1)
        assert.equal(streaming.requests.at(-1), message)
        const body = JSON.parse(JSON.parse(streaming.requests.at(-1)).messages[1].content)
        assert.deepEqual(body.materials, materials)
        assert.deepEqual(body.relations, relations)
        assert.equal(streaming.phase, 'streaming')
        assert(streaming.body)
        const oldFrame = frame('renderer')
        console.log(source, entry, 'reload')
        await reload()
        await waitForRenderer(newCard, oldFrame)
        assert.notEqual(frame('renderer'), oldFrame)
        const reloaded = await state()
        assert.deepEqual(card(await snapshot()), newCard)
        assert.equal(await host('canvas.label("zh-CN")'), '通知卡片')
        assert.equal(await host('canvas.label("en-US")'), 'Notice Card')
        if (streaming.generation !== undefined) assert.equal(reloaded.generation, streaming.generation + 1)
        assert.equal(reloaded.body, streaming.body)
        assert.equal(reloaded.phase, 'streaming')
        await click('finish')
        const draft = await state()
        assert.equal(draft.phase, 'ready')
        assert(draft.body.startsWith(streaming.body) && draft.body.length > streaming.body.length)
        assert.equal(draft.drafts, initial.drafts + 1)
        assert.equal((await snapshot()).nodes.length, graph.nodes.length)
        await cancel(newCard)
        assert.equal((await state()).body, draft.body)
        await click('adopt')
        const final = await state()
        const result = await snapshot()
        assert.equal(result.nodes.length, graph.nodes.length + 1)
        const adopted = result.nodes.find(node => node.id === final.result)
        assert.equal(adopted.content.kind, 'text')
        assert.equal(adopted.content.data, draft.body)
        assert.deepEqual(adopted.content.metadata.sources, expectedSources)
        assert.deepEqual(result.edges, graph.edges)
        assert.equal(final.requests.length, initialCount + 1)
        assert.equal(final.adopted, initial.adopted + 1)
        console.log(source, entry, 'adoption checked')
        tasks.push({ entry, beforeConfirm: preview.requests.length - initialCount,
            generated: final.requests.length - initialCount, materials: body.materials.length,
            relations: body.relations.length, parents: preview.parents.length, sources: adopted.content.metadata.sources.length,
            reloaded: true, drafts: final.drafts - initial.drafts, adopted: final.adopted - initial.adopted })
    }
    return tasks
}
