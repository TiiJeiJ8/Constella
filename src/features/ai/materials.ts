import { resolveMindmapRelation } from '../mindmap/relationRules'
import type { AiTextRange, NodeAiAdapter } from '../../plugins/aiRegistry'

export interface MaterialSelection {
    nodeId: string
    range?: AiTextRange
}

export interface MaterialNode {
    id: string
    kind: string
    document: string
}

export interface MaterialEdge {
    id: string
    sourceId: string
    targetId: string
    relationKind?: unknown
    startArrow?: unknown
    endArrow?: unknown
    label?: unknown
}

export interface CollectedMaterial {
    ref: number
    nodeId: string
    kind: string
    scope: 'whole' | 'selection'
    text: string
}

export interface CollectedRelation {
    from: number
    to: number
    kind: 'parent-child' | 'bidirectional'
    label?: string
}

export interface MaterialCollection {
    materials: CollectedMaterial[]
    relations: CollectedRelation[]
    excluded: { nodeId: string; reason: string }[]
    focusRef?: number
    fingerprint: string
}

function compareIds(left: string, right: string): number {
    return left < right ? -1 : left === right ? 0 : 1
}

export function collectMaterials(
    selections: readonly MaterialSelection[],
    nodes: readonly MaterialNode[],
    edges: readonly MaterialEdge[],
    adapters: ReadonlyMap<string, NodeAiAdapter>,
    focusNodeId?: string
): MaterialCollection {
    const selected = new Map<string, MaterialSelection>()
    for (const selection of selections) {
        if (typeof selection?.nodeId === 'string' && !selected.has(selection.nodeId)) selected.set(selection.nodeId, selection)
    }
    const nodeById = new Map(nodes.map(node => [node.id, node]))
    const materialByNode = new Map<string, Omit<CollectedMaterial, 'ref'>>()
    const excluded: MaterialCollection['excluded'] = []
    for (const [nodeId, selection] of selected) {
        const node = nodeById.get(nodeId)
        if (!node) {
            excluded.push({ nodeId, reason: 'The selected source node is unavailable.' })
            continue
        }
        const adapter = adapters.get(node.kind)
        const scope = selection.range ? 'selection' : 'whole'
        if (!adapter || adapter.kind !== node.kind) {
            excluded.push({ nodeId, reason: 'This node type is not supported as an AI source.' })
            continue
        }
        if (!adapter.actions.includes(scope)) {
            excluded.push({ nodeId, reason: 'This node type does not support the selected material range.' })
            continue
        }
        let extracted: ReturnType<NodeAiAdapter['extract']>
        try {
            extracted = adapter.extract(node.document, selection.range)
        } catch {
            excluded.push({ nodeId, reason: 'The selected material could not be prepared safely.' })
            continue
        }
        if ('reason' in extracted) {
            excluded.push({ nodeId, reason: extracted.reason })
            continue
        }
        if (!extracted.text.trim()) {
            excluded.push({ nodeId, reason: 'The selected material contains no visible text.' })
            continue
        }
        materialByNode.set(nodeId, { nodeId, kind: node.kind, scope, text: extracted.text })
    }

    const selectedIds = new Set(materialByNode.keys())
    const resolvedEdges = edges.flatMap(edge => {
        if (!selectedIds.has(edge.sourceId) || !selectedIds.has(edge.targetId)) return []
        const resolved = resolveMindmapRelation(edge)
        const label = typeof edge.label === 'string' && edge.label.trim().length > 0 ? edge.label : undefined
        return [{ sourceId: resolved.sourceId, targetId: resolved.targetId, kind: resolved.relationKind, label }]
    })

    const outgoing = new Map<string, string[]>()
    const incomingCount = new Map<string, number>(Array.from(selectedIds, id => [id, 0]))
    for (const edge of resolvedEdges) {
        if (edge.kind !== 'parent-child') continue
        outgoing.set(edge.sourceId, [...(outgoing.get(edge.sourceId) ?? []), edge.targetId])
        incomingCount.set(edge.targetId, (incomingCount.get(edge.targetId) ?? 0) + 1)
    }
    const remaining = new Set(selectedIds)
    const orderedIds: string[] = []
    while (remaining.size > 0) {
        const ready = Array.from(remaining).filter(id => (incomingCount.get(id) ?? 0) === 0).sort(compareIds)
        const related = ready.filter(id => outgoing.has(id))
        const current = related[0] ?? ready[0] ?? Array.from(remaining).sort(compareIds)[0]
        if (!current) break
        remaining.delete(current)
        orderedIds.push(current)
        for (const childId of outgoing.get(current) ?? []) {
            if (remaining.has(childId)) incomingCount.set(childId, Math.max(0, (incomingCount.get(childId) ?? 0) - 1))
        }
    }

    const refByNode = new Map(orderedIds.map((nodeId, index) => [nodeId, index + 1]))
    const materials = orderedIds.map(nodeId => ({ ref: refByNode.get(nodeId)!, ...materialByNode.get(nodeId)! }))
    const relations = resolvedEdges.map(edge => ({
        from: refByNode.get(edge.sourceId)!,
        to: refByNode.get(edge.targetId)!,
        kind: edge.kind,
        ...(edge.label === undefined ? {} : { label: edge.label })
    })).sort((left, right) => Number(left.from) - Number(right.from)
        || Number(left.to) - Number(right.to)
        || compareIds(left.kind, right.kind)
        || compareIds(left.label ?? '', right.label ?? ''))

    const fingerprint = JSON.stringify({
        materials: materials.map(material => ({
            ...material,
            range: selected.get(material.nodeId)?.range
                ? [selected.get(material.nodeId)!.range!.start, selected.get(material.nodeId)!.range!.end]
                : null
        })),
        relations
    })
    const focusRef = focusNodeId ? refByNode.get(focusNodeId) : undefined
    return { materials, relations, excluded, ...(focusRef ? { focusRef } : {}), fingerprint }
}
