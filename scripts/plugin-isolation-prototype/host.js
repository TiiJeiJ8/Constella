import { createMockTask } from './mockTask.js'
import { mountCanvas } from './canvas.js'
import { acceptedPatch, pluginView } from './view.js'

const element = id => document.getElementById(id)

async function start() {
    const canvas = await mountCanvas()
    let source = 'installed'
    let generation = 0
    let canEdit = true
    const simulation = createMockTask(canvas, () => canEdit)
    let deferSave = false
    let pendingSave
    const phases = { preview: '待确认', streaming: '接收中', ready: '待采纳', adopted: '已采纳' }

    function show() {
        const task = simulation.state()
        const { phase, requests, drafts, adopted } = task
        element('status').textContent = [
            (source === 'installed' ? '安装包' : '开发目录') + (canEdit ? ' · 可编辑' : ' · 只读'),
            '模拟请求 ' + requests.length + ' 次 · 草稿 ' + drafts + ' 份 · 采纳 ' + adopted + ' 次',
            phases[phase] || '等待预览'
        ].join('\n')
        element('preview').textContent = phase && canEdit ? task.entry + ' · ' + simulation.model + '\n' + task.preview : '暂无可用预览'
        element('message').textContent = canEdit ? task.request || '' : ''
        element('draft').textContent = canEdit && task.body || '暂无可用草稿'
        element('confirm').disabled = !canEdit || phase !== 'preview'
        element('finish').disabled = !canEdit || phase !== 'streaming'
        element('adopt').disabled = !canEdit || phase !== 'ready'
        element('canvas').disabled = element('editor').disabled = !canEdit || ['streaming', 'ready'].includes(phase)
    }

    function deliver(apply) {
        if (!deferSave) return apply()
        deferSave = false
        pendingSave = apply
    }

    async function select(next, action = 'load') {
        const resource = await window.samples.load(next, action)
        source = next
        const revision = ++generation
        const current = () => revision === generation
        if (resource) {
            await canvas.register(resource, pluginView('renderer', resource.renderer, current), pluginView('editor', resource.editor, current, deliver))
        } else await canvas.disable()
        show()
    }

    const actions = {
        switch: () => select(source === 'installed' ? 'development' : 'installed'),
        reload: () => select(source, 'reload'),
        edit: () => canvas.open('card'),
        async permission() {
            canEdit = !canEdit
            await canvas.canEdit(canEdit)
        },
        ...simulation.actions
    }
    let pending
    for (const [id, action] of Object.entries(actions)) {
        element(id).onclick = () => {
            pending = Promise.resolve().then(action).then(show)
            pending.catch(error => { element('status').textContent = error.message })
        }
    }
    await select('installed')
    window.prototypeHost = {
        canvas, select, acceptedPatch,
        deferNextSave() { deferSave = true },
        releaseSave() {
            const apply = pendingSave
            pendingSave = undefined
            return apply()
        },
        async click(id) {
            element(id).click()
            await pending
        },
        state() {
            return { ...simulation.state(), generation }
        }
    }
}

window.prototypeReady = start()
