import { onMounted, onUnmounted, ref, type Ref } from 'vue'

interface ShortcutMap {
    select: string
    pan: string
    node: string
    edge: string
    [key: string]: string
}

interface UseCanvasShortcutsOptions {
    editingNodeId: Ref<string | null>
    canEditCanvas: Ref<boolean>
    applyPerformanceSettings: (settings?: Record<string, unknown>) => void
    workspaceMode?: Ref<'canvas' | 'mindmap'>
    mindmapTool?: Ref<string>
}

function getShortcutMap(): ShortcutMap {
    try {
        const settings = JSON.parse(localStorage.getItem('settings') || '{}')
        return settings.shortcuts || { select: 'v', pan: 'p', node: 'n', edge: 'e' }
    } catch {
        return { select: 'v', pan: 'p', node: 'n', edge: 'e' }
    }
}

export function useCanvasShortcuts(options: UseCanvasShortcutsOptions) {
    const { editingNodeId, canEditCanvas, applyPerformanceSettings, workspaceMode, mindmapTool } = options

    const activeTool = ref('select')
    const userShortcuts = ref<ShortcutMap>(getShortcutMap())

    function handleToolChange(tool: string) {
        if (!canEditCanvas.value && (tool === 'node' || tool === 'edge')) {
            activeTool.value = 'select'
            return
        }
        activeTool.value = tool
        console.log('[Canvas] Tool changed:', tool)
    }

    function handleSettingsUpdated(event: Event) {
        try {
            const settings = (event as CustomEvent).detail || {}
            userShortcuts.value = settings.shortcuts || getShortcutMap()

            const performance = settings.performance || {}
            applyPerformanceSettings({
                showCanvasPerformancePanel: performance.showCanvasPerformancePanel,
                markdownLodScaleThreshold: performance.markdownLodScaleThreshold,
                developerMode: settings.developerMode
            })
        } catch {
            userShortcuts.value = getShortcutMap()
            applyPerformanceSettings()
        }
    }

    function handleHotkey(event: KeyboardEvent) {
        const activeEl = document.activeElement as HTMLElement | null
        const isTyping = activeEl && (
            ['INPUT', 'TEXTAREA'].includes(activeEl.tagName) ||
            activeEl.isContentEditable ||
            !!editingNodeId.value
        )
        if (isTyping) return

        const key = event.key.toLowerCase()
        const shortcuts = userShortcuts.value || getShortcutMap()

        if (workspaceMode?.value === 'mindmap' && mindmapTool) {
            const mindmapTools = [
                { shortcut: shortcuts.select, tool: 'pointer' },
                { shortcut: shortcuts.pan, tool: 'pointer' },
                { shortcut: shortcuts.node, tool: 'create-node' },
                { shortcut: shortcuts.edge, tool: 'create-link' },
            ]
            const match = mindmapTools.find(item => item.shortcut?.toLowerCase() === key)
            if (match) {
                if (match.tool !== 'pointer' && !canEditCanvas.value) {
                    mindmapTool.value = 'pointer'
                    event.preventDefault()
                    return
                }
                mindmapTool.value = match.tool
                event.preventDefault()
                return
            }
            return
        }

        for (const tool of ['select', 'pan', 'node', 'edge']) {
            const mapped = (shortcuts[tool] || '').toLowerCase()
            if (mapped && mapped === key) {
                if (!canEditCanvas.value && (tool === 'node' || tool === 'edge')) {
                    activeTool.value = 'select'
                    event.preventDefault()
                    return
                }
                activeTool.value = tool
                event.preventDefault()
                return
            }
        }
    }

    onMounted(() => {
        window.addEventListener('keydown', handleHotkey)
        window.addEventListener('settings-updated', handleSettingsUpdated)
    })

    onUnmounted(() => {
        window.removeEventListener('keydown', handleHotkey)
        window.removeEventListener('settings-updated', handleSettingsUpdated)
    })

    return {
        activeTool,
        userShortcuts,
        handleToolChange
    }
}
