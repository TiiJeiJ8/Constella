import type { MindmapRelationKind } from './types'

export interface MindmapRelationEdge {
  sourceId: string
  targetId: string
  relationKind?: unknown
  startArrow?: unknown
  endArrow?: unknown
  /** Exact Yjs markers; renderer defaults are not semantic data. */
  storedArrows?: { start?: unknown; end?: unknown }
}

export interface ResolvedMindmapRelation {
  sourceId: string
  targetId: string
  relationKind: MindmapRelationKind
}

/** A single endpoint marker encodes direction; no marker or markers at both ends are bidirectional. */
export function inferMindmapRelationKindFromArrows(startArrow: unknown, endArrow: unknown): MindmapRelationKind {
  const hasStartArrow = typeof startArrow === 'string' && startArrow !== '' && startArrow !== 'none'
  const hasEndArrow = typeof endArrow === 'string' && endArrow !== '' && endArrow !== 'none'
  return hasStartArrow !== hasEndArrow ? 'parent-child' : 'bidirectional'
}

/** Resolve shared Canvas edges into graph direction without mistaking renderer fallbacks for stored data. */
export function resolveMindmapRelation(edge: MindmapRelationEdge): ResolvedMindmapRelation {
  const arrows = edge.storedArrows ?? { start: edge.startArrow, end: edge.endArrow }
  const startArrow = arrows.start
  const endArrow = arrows.end

  if (edge.relationKind === 'bidirectional') {
    return { sourceId: edge.sourceId, targetId: edge.targetId, relationKind: 'bidirectional' }
  }

  if (edge.relationKind === 'parent-child') {
    const pointsBackwards = typeof startArrow === 'string'
      && startArrow !== ''
      && startArrow !== 'none'
      && !(typeof endArrow === 'string' && endArrow !== '' && endArrow !== 'none')
    return pointsBackwards
      ? { sourceId: edge.targetId, targetId: edge.sourceId, relationKind: 'parent-child' }
      : { sourceId: edge.sourceId, targetId: edge.targetId, relationKind: 'parent-child' }
  }

  const relationKind = inferMindmapRelationKindFromArrows(startArrow, endArrow)
  if (relationKind === 'parent-child'
    && typeof startArrow === 'string'
    && startArrow !== ''
    && startArrow !== 'none') {
    return { sourceId: edge.targetId, targetId: edge.sourceId, relationKind }
  }
  return { sourceId: edge.sourceId, targetId: edge.targetId, relationKind }
}

export function hasDuplicateMindmapRelation(
  edges: readonly MindmapRelationEdge[],
  sourceId: string,
  targetId: string,
  relationKind: MindmapRelationKind,
): boolean {
  return edges.some((edge) => {
    const resolved = resolveMindmapRelation(edge)
    if (resolved.relationKind !== relationKind) return false
    if (relationKind === 'bidirectional') {
      return (resolved.sourceId === sourceId && resolved.targetId === targetId)
        || (resolved.sourceId === targetId && resolved.targetId === sourceId)
    }
    return resolved.sourceId === sourceId && resolved.targetId === targetId
  })
}

export function createsMindmapParentChildCycle(
  edges: readonly MindmapRelationEdge[],
  sourceId: string,
  targetId: string,
): boolean {
  const childrenByParent = new Map<string, string[]>()
  edges.forEach((edge) => {
    const resolved = resolveMindmapRelation(edge)
    if (resolved.relationKind !== 'parent-child') return
    const children = childrenByParent.get(resolved.sourceId) ?? []
    children.push(resolved.targetId)
    childrenByParent.set(resolved.sourceId, children)
  })

  const stack = [targetId]
  const visited = new Set<string>()
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === sourceId) return true
    if (visited.has(current)) continue
    visited.add(current)
    stack.push(...(childrenByParent.get(current) ?? []))
  }
  return false
}
