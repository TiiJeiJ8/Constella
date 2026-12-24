import type { CanvasNode, RenderNode } from '@/composables/useYjsNodes'
import type { CanvasEdge } from '@/composables/useYjsEdges'

const topicId = 'tutorial-topic'

export function createTutorialNode(topic: string): CanvasNode {
    const narrow = window.innerWidth < 650
    return {
        id: topicId,
        x: Math.round(window.innerWidth * (narrow ? 0.5 : 0.36)) - 90,
        y: Math.round(window.innerHeight * (narrow ? 0.31 : 0.48)) - 50,
        width: 180,
        height: 100,
        fill: '#298680',
        stroke: '#22756f',
        content: { kind: 'text', data: topic }
    }
}

// Derive progress from the document so undo, deletion and out-of-order edits work.
export function getTutorialStep(nodes: RenderNode[], edges: CanvasEdge[]) {
    if (nodes.length < 2) return 'create'
    const hasTopic = nodes.some(node => node.id === topicId)
    const written = new Set<string>()
    for (const node of nodes) {
        const { kind, data } = node.content
        if (node.id !== topicId && (kind === 'text' || kind === 'markdown') && data.trim()) {
            written.add(node.id)
        }
    }
    if (!written.size) return 'edit'
    const connected = edges.some(({ sourceId, targetId }) => {
        if (hasTopic && sourceId !== topicId && targetId !== topicId) return false
        return written.has(sourceId) || written.has(targetId)
    })
    return connected ? 'done' : 'connect'
}
