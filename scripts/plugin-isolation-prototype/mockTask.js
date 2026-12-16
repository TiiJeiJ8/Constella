const settings = { model: '本机模拟模型', task: '整理为一句话。' }

function prepare(graph, selected) {
    const nodes = selected.map(id => graph.nodes.find(node => node.id === id))
        .filter(node => node?.content.kind === 'text')
    const references = new Map(nodes.map((node, index) => [node.id, index + 1]))
    const materials = nodes.map(node => ({ ref: references.get(node.id), text: node.content.data }))
    const relations = graph.edges.filter(edge => references.has(edge.sourceId) && references.has(edge.targetId))
        .map(edge => ({ from: references.get(edge.sourceId), to: references.get(edge.targetId), kind: 'parent-child', label: edge.label }))
    const input = { task: settings.task, format: 'text', materials, relations }
    const messages = [
        { role: 'system', content: '请仅返回含 body 字符串的 JSON 对象。' },
        { role: 'user', content: JSON.stringify(input) }
    ]
    return {
        preview: materials.map(item => item.ref + '. ' + item.text)
            .concat(relations.map(edge => edge.from + ' → ' + edge.to + ' ' + edge.label)).join('\n'),
        request: JSON.stringify({ model: settings.model, messages, stream: true }),
        parents: [...references.keys()],
        sources: nodes.map(node => ({ nodeId: node.id, scope: 'whole', summarized: false }))
    }
}

export function createMockTask(canvas, canEdit = () => true) {
    let task
    let drafts = 0
    let adopted = 0
    const requests = []

    function preview(entry, selected) {
        task = { entry, selected, phase: 'preview', ...prepare(canvas.snapshot(), selected) }
    }

    function* mockStream(request) {
        requests.push(request)
        yield '{"body":"周四校对'
        yield JSON.parse(JSON.parse(request).messages[1].content).materials.length === 2 ? '，周五布展。"}' : '展板。"}'
    }

    const actions = {
        canvas: async () => preview('画布', await canvas.select(['first', 'card', 'second'])),
        async editor() {
            await canvas.open('first')
            const deadline = performance.now() + 5000
            while (!document.querySelector('.text-next-textarea') && performance.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 30))
            }
            const textarea = document.querySelector('.text-next-textarea')
            if (!textarea?.value) throw Error('Text editor did not open')
            preview('文本编辑器', ['first'])
            if (JSON.parse(JSON.parse(task.request).messages[1].content).materials[0].text !== textarea.value) {
                throw Error('Editor content changed')
            }
            await canvas.close()
        },
        confirm() {
            if (task.phase !== 'preview' || !canEdit()) return
            if (prepare(canvas.snapshot(), task.selected).request !== task.request) throw Error('材料变化，请重新预览')
            task.phase = 'streaming'
            task.stream = mockStream(task.request)
            task.prefix = task.stream.next().value
            task.body = task.prefix.slice('{"body":"'.length)
        },
        finish() {
            task.body = JSON.parse(task.prefix + task.stream.next().value).body
            task.phase = 'ready'
            drafts++
        },
        async adopt() {
            task.phase = 'adopted'
            task.result = await canvas.adopt(task.body, task.sources)
            adopted++
        }
    }

    return {
        model: settings.model,
        actions,
        state: () => ({ ...task, stream: undefined, requests, drafts, adopted })
    }
}
