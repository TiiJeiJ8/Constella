import { h, onBeforeUnmount, watch } from 'vue'
import runtime from 'vue/dist/vue.runtime.global.prod.js?raw'
import bootstrap from './frame.js?raw'

const documentSource = [
    '<!doctype html><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-cHJvdG90eXBl\' blob:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">',
    '<style>html,body,#view{height:100%;margin:0;font-family:system-ui}</style><div id="view"></div>',
    '<script nonce="cHJvdG90eXBl">', runtime, '\n', bootstrap, '</script>'
].join('')

function propsFor(view, props) {
    const { kind, data, displayMode = 'full', metadata } = props.content
    const content = { kind, data, displayMode, metadata: { title: metadata?.title, tone: metadata?.tone } }
    return view === 'editor'
        ? { nodeId: props.nodeId, content, readOnly: props.readOnly }
        : { content, width: props.width, height: props.height, displayMode: props.displayMode, scale: props.scale }
}

export function acceptedPatch(args, nodeId, active, readOnly) {
    if (!active || readOnly || !Array.isArray(args)) return
    if (args.length === 1 && typeof args[0] === 'string') return { data: args[0] }
    const [target, patch] = args
    if (target !== nodeId || typeof patch?.data !== 'string') return
    const { title, tone } = patch.metadata || {}
    if (typeof title !== 'string' || !['info', 'success', 'warning'].includes(tone)) return
    return { data: patch.data, metadata: { title, tone } }
}

export function pluginView(view, source, current, deliver) {
    const editor = view === 'editor'
    return {
        props: editor ? ['nodeId', 'content', 'readOnly'] : ['content', 'width', 'height', 'displayMode', 'scale'],
        emits: ['update', 'close'],
        setup(props, { emit }) {
            const boundId = props.nodeId
            const { port1: port, port2: guest } = new MessageChannel()
            let connected = false
            let alive = true
            const active = () => alive && current() && boundId === props.nodeId && props.content.kind === 'notice-card'
            function dispose() {
                alive = false
                port.close()
            }
            onBeforeUnmount(dispose)
            function close() {
                if (!active()) return
                dispose()
                emit('close')
            }
            function update(args) {
                const patch = acceptedPatch(args, boundId, active(), props.readOnly)
                if (!patch) return false
                dispose()
                emit('update', boundId, patch)
                return true
            }
            if (editor) port.onmessage = ({ data }) => {
                if (data?.type === 'close') return close()
                if (data?.type === 'update') deliver(() => update(data.args))
            }
            watch(() => propsFor(view, props), payload => {
                if (active() && connected) port.postMessage(payload)
            })
            function connect(event) {
                if (connected || !active()) return
                connected = true
                event.target.contentWindow.postMessage({ module: source, props: propsFor(view, props) }, '*', [guest])
            }
            return () => {
                const frame = h('iframe', {
                    name: view, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer',
                    srcdoc: documentSource, onLoad: connect, title: editor ? '编辑通知卡片' : '通知卡片',
                    style: 'display:block;border:0;width:100%;height:100%'
                })
                if (!editor) return frame
                return h('section', { id: 'notice-editor' }, [
                    frame, props.readOnly && h('button', { onClick: close }, '只读 · 关闭')
                ])
            }
        }
    }
}
