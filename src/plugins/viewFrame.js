window.__CONSTELLA_PLUGIN_API__ = { vue: { h: Vue.h, ref: Vue.ref, computed: Vue.computed } }

async function startView(event) {
    if (event.source !== parent || !event.ports[0]) return
    window.removeEventListener('message', startView)
    const port = event.ports[0]
    const { view, url, props } = event.data
    const fail = () => port.postMessage({ type: 'failed' })
    try {
        const module = await import(url)
        const editor = view === 'editor'
        const component = (editor ? module.editor || module.EditorComponent : module.renderer || module.RendererComponent) || module.default
        if (!component) return fail()
        const root = document.getElementById('view')
        const state = Vue.shallowRef(props)
        const events = editor ? {
            onUpdate: (...args) => {
                if (!state.value.readOnly) port.postMessage({ type: 'update', args })
            },
            onClose: () => port.postMessage({ type: 'close' })
        } : {}
        const app = Vue.createApp({ render: () => Vue.h(component, { ...state.value, ...events }) })
        app.config.errorHandler = fail
        root.inert = Boolean(props.readOnly)
        app.mount(root)
        port.onmessage = update => {
            state.value = update.data
            root.inert = Boolean(state.value.readOnly)
        }
        port.postMessage({ type: 'ready' })
    } catch {
        fail()
    }
}

window.addEventListener('message', startView)
