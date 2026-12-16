window.__CONSTELLA_PLUGIN_API__ = { vue: { h: Vue.h, ref: Vue.ref, computed: Vue.computed } }

async function start(event) {
    if (event.source !== parent || !event.ports[0]) return
    window.removeEventListener('message', start)
    const port = event.ports[0]
    const url = URL.createObjectURL(new Blob([event.data.module], { type: 'text/javascript' }))
    try {
        const component = (await import(url)).default
        const state = Vue.shallowRef(event.data.props)
        const editor = 'nodeId' in state.value
        const events = editor ? {
            onUpdate: (...args) => port.postMessage({ type: 'update', args }),
            onClose: () => port.postMessage({ type: 'close' })
        } : {}
        Vue.createApp({ render: () => Vue.h(component, { ...state.value, ...events }) }).mount('#view')
        function observe() {
            const props = state.value
            document.querySelector('#view').inert = Boolean(props.readOnly)
            window.observation = {
                envelope: Object.keys(event.data).sort(),
                props: Object.keys(props).sort(), content: Object.keys(props.content).sort(),
                metadata: Object.keys(props.content.metadata).sort(), events: Object.keys(events).sort(),
                readOnly: props.readOnly, scale: props.scale, width: props.width, height: props.height
            }
        }
        observe()
        port.onmessage = update => {
            state.value = update.data
            observe()
        }
    } finally {
        URL.revokeObjectURL(url)
    }
}
window.addEventListener('message', start)
