import { createApp, h, nextTick, provide, ref } from 'vue'
import * as Y from 'yjs'
import TextEditor from '../src/components/canvas/TextNodeEditorModalNext.vue'
import MarkdownEditor from '../src/components/canvas/MarkdownNodeEditorModalNext.vue'
import { useYjsNodes } from '../src/composables/useYjsNodes'
import { i18n } from '../src/locales'

const settle = async () => { await nextTick(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) }
let active: ReturnType<typeof createApp> | null = null
let host: HTMLElement | null = null
let session: any = null

export async function mount(kind: 'text' | 'markdown') {
    active?.unmount(); host?.remove()
    session?.leftDoc.destroy(); session?.rightDoc.destroy()
    const seed = new Y.Doc(), leftDoc = new Y.Doc(), rightDoc = new Y.Doc()
    const node = new Y.Map()
    node.set('content', new Y.Map([['kind', kind]])); node.set('contentText', new Y.Text('shared'))
    seed.getMap('nodes').set('node', node)
    for (const doc of [leftDoc, rightDoc]) Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed), 'network-sync')
    host = document.createElement('div'); document.body.append(host)
    active = createApp({ setup() {
        const left = useYjsNodes({ getDoc: () => leftDoc }), right = useYjsNodes({ getDoc: () => rightDoc })
        left.initialize(); right.initialize()
        session = { kind, left, right, leftDoc, rightDoc, updates: [] as string[], history: [] as string[], inputAt: 0, updateAt: 0 }
        provide('awareness', { otherUsers: ref([]), getNodeText: left.getNodeText,
            textHistory: { canUndo: left.canUndo, canRedo: left.canRedo,
                undo: () => { session.history.push('undo'); left.undo() },
                redo: () => { session.history.push('redo'); left.redo() } } })
        return () => h(kind === 'text' ? TextEditor : MarkdownEditor, {
            nodeId: 'node', content: left.getNode('node')!.content,
            onUpdate: (id: string, text: string) => { session.updateAt = performance.now(); session.updates.push(text); left.updateNodeContent(id, text) }
        })
    } })
    active.use(i18n); active.mount(host)
    await settle(); seed.destroy()
    return snapshot()
}

function editorElement(): HTMLTextAreaElement | HTMLElement {
    const selector = session.kind === 'text' ? '.text-next-textarea' : '.md-next-editor[contenteditable="true"]'
    const element = document.querySelector(selector)
    if (!(element instanceof HTMLElement)) throw Error(`Editor missing: ${selector}; ${document.body.innerText}`)
    return element
}

export async function focusEnd(armRemoteRace = false) {
    const editor = editorElement()
    editor.addEventListener('input', () => { session.inputAt = performance.now() }, { capture: true, once: true })
    editor.focus()
    if (editor instanceof HTMLTextAreaElement) editor.setSelectionRange(editor.value.length, editor.value.length)
    else {
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
        let node: Node | null = null, current: Node | null
        while ((current = walker.nextNode())) node = current
        const range = document.createRange()
        if (node) { range.setStart(node, node.textContent?.length || 0); range.collapse(true) }
        else { range.selectNodeContents(editor); range.collapse(false) }
        const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
    }
    if (armRemoteRace) editor.addEventListener('input', () => {
        // A WebSocket update can arrive after the input task but before the
        // engine's next animation-frame batch is published.
        queueMicrotask(() => {
            session.beforeRemote = session.left.getNodeText('node').toString()
            session.right.updateNodeContent('node', 'shared-R')
            Y.applyUpdate(session.leftDoc, Y.encodeStateAsUpdate(session.rightDoc), 'network-sync')
        })
    }, { once: true })
    await nextTick()
    return true
}

export async function merge() {
    const left = Y.encodeStateAsUpdate(session.leftDoc), right = Y.encodeStateAsUpdate(session.rightDoc)
    Y.applyUpdate(session.leftDoc, right, 'network-sync'); Y.applyUpdate(session.rightDoc, left, 'network-sync')
    await settle(); return snapshot()
}

export async function remoteInsert() {
    session.right.updateNodeContent('node', 'shared-R')
    return merge()
}

export async function snapshot() {
    return { kind: session.kind, left: session.left.getNodeText('node').toString(),
        right: session.right.getNodeText('node').toString(),
        visible: editorElement() instanceof HTMLTextAreaElement ? (editorElement() as HTMLTextAreaElement).value : editorElement().innerText,
        updates: [...session.updates], history: [...session.history], canUndo: session.left.canUndo.value, canRedo: session.left.canRedo.value,
        emissionDelayMs: session.updateAt - session.inputAt, beforeRemote: session.beforeRemote }
}

export async function clickHistory(action: 'undo' | 'redo') {
    const label = action === 'undo' ? '撤销' : '重做'
    const prefix = session.kind === 'text' ? '.text-next' : '.md-next'
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(`${prefix}-header button`))
    const button = buttons.find(item => item.getAttribute('aria-label') === label || item.title === label)
    if (!button) throw Error(`History button missing: ${action}; ${buttons.map(item => item.title).join(',')}`)
    if (button.disabled) throw Error(`History button disabled: ${action}`)
    button.click(); await settle(); return merge()
}

export function unmount() { active?.unmount(); host?.remove(); active = null; host = null }
