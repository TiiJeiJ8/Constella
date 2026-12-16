import { defineComponent, h, onBeforeUnmount, ref, watch, type Component, type PropType } from 'vue'
import runtime from 'vue/dist/vue.runtime.global.prod.js?raw'
import bootstrap from './viewFrame.js?raw'
import { i18n } from '@/locales'
import { pluginRegistry, type NodeContent } from './index'
import { editorPatch, viewContent } from './viewProtocol'
import './externalView.css'

type View = 'renderer' | 'editor'

function frameDocument(base: string) {
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
    const policy = [
        "default-src 'none'", "base-uri 'none'", "form-action 'none'",
        `script-src 'nonce-${nonce}' ${base}`, `style-src 'unsafe-inline' ${base}`,
        `img-src data: ${base}`, `font-src ${base}`
    ].join('; ')
    return [
        '<!doctype html><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        '<style>html,body,#view{height:100%;margin:0;font-family:system-ui}</style><div id="view"></div>',
        `<script nonce="${nonce}">`, runtime, '\n', bootstrap, '</script>'
    ].join('')
}

export function externalView(view: View, kind: string, url: string, reportFailure: () => void): Component {
    const editor = view === 'editor'
    const component = defineComponent({
        name: editor ? 'ExternalPluginEditor' : 'ExternalPluginRenderer',
        inheritAttrs: false,
        props: {
            content: { type: Object as PropType<NodeContent>, required: true },
            nodeId: { type: String, default: '' },
            readOnly: Boolean,
            width: Number,
            height: Number,
            displayMode: String,
            scale: Number
        },
        emits: ['update', 'close'],
        setup(props, { emit }) {
            const nodeId = props.nodeId
            const document = frameDocument(new URL('/', url).href)
            const { port1: port, port2: guest } = new MessageChannel()
            const failed = ref(false)
            let connected = false
            let alive = true
            const deadline = window.setTimeout(fail, 15000)

            function current() {
                return alive && props.nodeId === nodeId && props.content.kind === kind &&
                    pluginRegistry.get(kind)?.[view] === component
            }

            function dispose() {
                alive = false
                window.clearTimeout(deadline)
                port.close()
                if (!connected) guest.close()
            }
            onBeforeUnmount(dispose)

            function fail() {
                if (!current()) return
                dispose()
                failed.value = true
                reportFailure()
            }

            function close() {
                if (!failed.value && !current()) return
                dispose()
                emit('close')
            }

            port.onmessage = ({ data }) => {
                if (!current()) return
                if (data?.type === 'failed') return fail()
                if (data?.type === 'ready') window.clearTimeout(deadline)
                if (!editor) return
                if (data?.type === 'close') return close()
                if (data?.type !== 'update') return
                const patch = editorPatch(data.args, { nodeId, kind, readOnly: props.readOnly })
                if (!patch) return
                dispose()
                emit('update', nodeId, patch)
            }

            function payload() {
                const content = viewContent(props.content)
                return editor ? { nodeId, content, readOnly: props.readOnly } : {
                    content, width: props.width, height: props.height, displayMode: props.displayMode, scale: props.scale
                }
            }

            watch(props, () => {
                if (!connected || !current()) return
                try {
                    port.postMessage(payload())
                } catch {
                    fail()
                }
            }, { deep: true })

            function connect(event: Event) {
                if (connected || !current()) return
                const frame = event.currentTarget as HTMLIFrameElement
                try {
                    frame.contentWindow!.postMessage({ view, url, props: payload() }, '*', [guest])
                    connected = true
                } catch {
                    fail()
                }
            }

            return () => {
                const title = pluginRegistry.getMeta(kind)?.label || kind
                const frame = failed.value
                    ? h('div', { class: 'plugin-renderer-error', role: 'status' }, i18n.global.t('settings.plugins.rendererFailed'))
                    : h('iframe', {
                        class: 'external-plugin-frame', sandbox: 'allow-scripts', referrerpolicy: 'no-referrer',
                        name: view, 'data-plugin-view': view, title, tabindex: editor ? 0 : -1,
                        srcdoc: document, onLoad: connect, onError: fail
                    })
                if (!editor) return frame
                return h('section', { class: 'external-plugin-editor', role: 'dialog', 'aria-label': title }, [
                    h('div', { class: 'external-plugin-dialog' }, [
                        h('header', [
                            h('span', title),
                            h('button', { type: 'button', onClick: close }, i18n.global.t('common.close'))
                        ]),
                        frame
                    ])
                ])
            }
        }
    })
    return component
}
