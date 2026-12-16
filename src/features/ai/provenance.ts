import * as Y from 'yjs'
import type { AiProvenance } from './adoption'

const repairOrigin = 'ai-graph-maintenance'

export function maintainAiGraph(
    doc: Y.Doc,
    writable: () => boolean,
    onDetached?: (nodeId: string) => void,
): () => void {
    const nodes = doc.getMap('nodes'),
        edges = doc.getMap('edges')
    function repair(): void {
        if (!writable()) return
        const dangling: string[] = []
        const detached = new Set<string>()
        for (const [id, edge] of edges) {
            if (!(edge instanceof Y.Map)) continue
            const original = edge.get('aiAdoption')
            if (
                !original ||
                edge.get('sourceId') !== original.sourceId ||
                edge.get('targetId') !== original.targetId
            )
                continue
            if (!nodes.has(original.sourceId) || !nodes.has(original.targetId)) {
                dangling.push(id)
                if (nodes.has(original.targetId)) detached.add(original.targetId)
            }
        }
        if (dangling.length)
            doc.transact(() => {
                for (const id of dangling) edges.delete(id)
            }, repairOrigin)
        for (const nodeId of detached) onDetached?.(nodeId)
    }
    function markEdited(events: Y.YEvent<any>[], transaction: Y.Transaction): void {
        if (!transaction.local || transaction.origin === repairOrigin || !writable()) return
        for (const event of events) {
            if (!(event.target instanceof Y.Text) || event.path[1] !== 'contentText') continue
            const node = nodes.get(String(event.path[0]))
            if (!(node instanceof Y.Map)) continue
            const content = node.get('content')
            if (!(content instanceof Y.Map)) continue
            const metadata = content.get('metadata')
            const provenance = metadata?.ai as (AiProvenance & { edited?: boolean }) | undefined
            if (!provenance || provenance.version !== 1 || provenance.edited) continue
            doc.transact(
                () => content.set('metadata', { ...metadata, ai: { ...provenance, edited: true } }),
                repairOrigin,
            )
        }
    }
    function afterTransaction(transaction: Y.Transaction): void {
        if (transaction.origin !== repairOrigin) repair()
    }
    nodes.observeDeep(markEdited)
    doc.on('afterTransaction', afterTransaction)
    repair()
    return () => {
        nodes.unobserveDeep(markEdited)
        doc.off('afterTransaction', afterTransaction)
    }
}
