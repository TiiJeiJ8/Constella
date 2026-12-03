import { getNodeSelectionBounds } from './geometry.ts'
import type { RuntimeMindmapNode } from './types'

export interface MindmapSelectionRect {
  x: number
  y: number
  width: number
  height: number
}

export function getMindmapSelectionRect(
  start: { x: number; y: number },
  current: { x: number; y: number },
): MindmapSelectionRect {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    width: Math.abs(current.x - start.x),
    height: Math.abs(current.y - start.y),
  }
}

export function mindmapRectsIntersect(first: MindmapSelectionRect, second: MindmapSelectionRect): boolean {
  return first.x < second.x + second.width
    && first.x + first.width > second.x
    && first.y < second.y + second.height
    && first.y + first.height > second.y
}

export function getMindmapSelectionWorldRect(
  selection: MindmapSelectionRect,
  viewport: { x: number; y: number; scale: number },
): MindmapSelectionRect {
  const scale = Math.max(0.01, viewport.scale)
  return {
    x: (selection.x - viewport.x) / scale,
    y: (selection.y - viewport.y) / scale,
    width: selection.width / scale,
    height: selection.height / scale,
  }
}

export function getNodesInMindmapSelection(
  nodes: Pick<RuntimeMindmapNode, 'id' | 'x' | 'y' | 'level'>[],
  selection: MindmapSelectionRect,
  nodeScale = 1,
): string[] {
  return nodes.filter((node) => {
    const bounds = getNodeSelectionBounds(node, nodeScale)
    return mindmapRectsIntersect(selection, bounds)
  }).map((node) => node.id)
}

export function combineMindmapSelection(
  selectedIds: string[],
  boxSelectedIds: string[],
  mode: 'replace' | 'add' | 'toggle',
): string[] {
  if (mode === 'replace') return Array.from(new Set(boxSelectedIds))
  if (mode === 'add') return Array.from(new Set([...selectedIds, ...boxSelectedIds]))

  const next = new Set(selectedIds)
  boxSelectedIds.forEach((id) => next.has(id) ? next.delete(id) : next.add(id))
  return Array.from(next)
}
