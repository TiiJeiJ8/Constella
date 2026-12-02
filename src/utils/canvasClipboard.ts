export interface CanvasObjectSelection {
    nodeIds: string[]
    edgeIds: string[]
}

interface ClipboardNode { id: string }
interface ClipboardEdge { id: string; sourceId: string; targetId: string }

/** Include explicitly selected edges as well as edges inside copied nodes. */
export function getSelectionObjects<N extends ClipboardNode, E extends ClipboardEdge>(
    nodes: N[], edges: E[], selection: CanvasObjectSelection
): { nodes: N[]; edges: E[] } {
    const nodeIds = new Set(selection.nodeIds)
    const edgeIds = new Set(selection.edgeIds)
    return {
        nodes: nodes.filter(node => nodeIds.has(node.id)),
        edges: edges.filter(edge => edgeIds.has(edge.id) || (nodeIds.has(edge.sourceId) && nodeIds.has(edge.targetId)))
    }
}

/** Edge-only duplicates retain valid endpoints; copied nodes get remapped. */
export function remapSelectionEdges<E extends ClipboardEdge>(edges: E[], idMap: Map<string, string>, availableNodeIds: Set<string>): E[] {
    const seen = new Set<string>()
    return edges.flatMap(edge => {
        const sourceId = idMap.get(edge.sourceId) || edge.sourceId
        const targetId = idMap.get(edge.targetId) || edge.targetId
        if (seen.has(edge.id) || !availableNodeIds.has(sourceId) || !availableNodeIds.has(targetId)) return []
        seen.add(edge.id)
        return [{ ...edge, sourceId, targetId }]
    })
}
