import type { RuntimeMindmapNode } from './types'

export interface NodeSelectionBounds {
  x: number
  y: number
  width: number
  height: number
  radius: number
}

export interface RelationLineEndpoints {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** 所有视觉和框选共用的固定几何，不包含波纹、标签等装饰元素。 */
export function getNodeRadius(node: Pick<RuntimeMindmapNode, 'level'>, nodeScale = 1): number {
  const base = node.level === 0 ? 11 : node.level === 1 ? 7.5 : node.level === 2 ? 5.4 : 4
  return base * nodeScale
}

/** Keep relation strokes and arrowheads outside the filled node circles. */
export function getRelationLineEndpoints(
  source: Pick<RuntimeMindmapNode, 'x' | 'y' | 'level'>,
  target: Pick<RuntimeMindmapNode, 'x' | 'y' | 'level'>,
  nodeScale = 1,
): RelationLineEndpoints {
  const dx = target.x - source.x
  const dy = target.y - source.y
  const distance = Math.hypot(dx, dy)
  if (distance < 0.001) return { x1: source.x, y1: source.y, x2: target.x, y2: target.y }

  const sourceInset = Math.min(getNodeRadius(source, nodeScale) + 1, distance * 0.4)
  const targetInset = Math.min(getNodeRadius(target, nodeScale) + 3, distance * 0.4)
  const directionX = dx / distance
  const directionY = dy / distance
  return {
    x1: source.x + directionX * sourceInset,
    y1: source.y + directionY * sourceInset,
    x2: target.x - directionX * targetInset,
    y2: target.y - directionY * targetInset,
  }
}

/**
 * 外部框选应使用此函数，而不是对包含选中波纹的 SVG group 调用 getBBox()。
 * 返回值只由节点坐标、层级和用户设定的节点尺寸决定，因此动画期间保持稳定。
 */
export function getNodeSelectionBounds(
  node: Pick<RuntimeMindmapNode, 'x' | 'y' | 'level'>,
  nodeScale = 1,
): NodeSelectionBounds {
  const radius = getNodeRadius(node, nodeScale) + 6
  return {
    x: node.x - radius,
    y: node.y - radius,
    width: radius * 2,
    height: radius * 2,
    radius,
  }
}
