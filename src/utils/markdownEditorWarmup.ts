let componentPromise: ReturnType<typeof importMarkdownEditor> | null = null
const importMarkdownEditor = () => import('@/components/canvas/MarkdownNodeEditorModalNext.vue')
const loadMarkdownEditorComponent = () => {
    if (!componentPromise) componentPromise = importMarkdownEditor().catch(error => { componentPromise = null; throw error })
    return componentPromise
}

let warmupPromise: Promise<void> | null = null

export function loadMarkdownEditorNext() {
    return loadMarkdownEditorComponent()
}

export function warmupMarkdownEditor() {
    if (warmupPromise) return warmupPromise

    warmupPromise = Promise.all([
        loadMarkdownEditorComponent(),
        import('@muyajs/core')
    ])
        .then(() => undefined)
        .catch(error => {
            warmupPromise = null
            throw error
        })

    return warmupPromise
}

export function scheduleMarkdownEditorWarmup(options: { delayMs?: number; timeoutMs?: number } = {}) {
    if (typeof window === 'undefined') return () => {}

    const { delayMs = 0, timeoutMs = 1800 } = options
    let canceled = false
    let delayTimer: number | undefined, fallbackTimer: number | undefined, idle: number | undefined
    const run = () => {
        const requestIdle = window.requestIdleCallback as typeof window.requestIdleCallback | undefined
        const warm = () => {
            if (canceled) return
            void warmupMarkdownEditor().catch(error => {
                console.warn('[MarkdownEditorWarmup] preload failed:', error)
            })
        }

        if (requestIdle) {
            idle = requestIdle(warm, { timeout: timeoutMs })
        } else {
            fallbackTimer = window.setTimeout(warm, Math.min(timeoutMs, 700))
        }
    }

    if (delayMs > 0) {
        delayTimer = window.setTimeout(run, delayMs)
    } else {
        run()
    }
    return () => {
        canceled = true
        window.clearTimeout(delayTimer)
        window.clearTimeout(fallbackTimer)
        if (idle !== undefined) window.cancelIdleCallback?.(idle)
    }
}
