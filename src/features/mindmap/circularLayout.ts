import type { MindmapLink, MindmapNode, MindmapNodeId } from './types'

export interface MindmapPoint {
  x: number
  y: number
}

export interface CircularLayoutOptions {
  width: number
  height: number
  /** World-space center of the currently visible mind map viewport. */
  center?: MindmapPoint
  anchorId?: MindmapNodeId | null
  minimumScale?: number
  /** Visual footprint supplied by the renderer for each node, in world units. */
  measureNode?: (node: MindmapNode) => number
}

interface NodeRecord {
  node: MindmapNode
  degree: number
  component: number
  depth: number
  branch: string
  order: number
}

/**
 * Produces an ephemeral, relation-aware circular layout for connection editing.
 * Small graphs use one ring; ring capacity follows renderer-measured node and
 * label footprints plus the available viewport. Dense graphs expand to rings.
 */
export function layoutMindmapCircular(
  nodes: MindmapNode[],
  links: MindmapLink[],
  options: CircularLayoutOptions,
): Map<MindmapNodeId, MindmapPoint> {
  const result = new Map<MindmapNodeId, MindmapPoint>()
  if (nodes.length === 0) return result
  if (nodes.length === 1) {
    const only = nodes[0]
    if (only) result.set(only.id, options.center ?? { x: 0, y: 0 })
    return result
  }

  const byId = new Map(nodes.map((node) => [node.id, node]))
  const degrees = new Map(nodes.map((node) => [node.id, 0]))
  const adjacency = new Map(nodes.map((node) => [node.id, [] as string[]]))
  const children = new Map(nodes.map((node) => [node.id, [] as string[]]))
  const parents = new Map(nodes.map((node) => [node.id, 0]))
  const validLinks = links.filter((link) => byId.has(link.source) && byId.has(link.target))

  validLinks.forEach((link) => {
    degrees.set(link.source, (degrees.get(link.source) ?? 0) + 1)
    degrees.set(link.target, (degrees.get(link.target) ?? 0) + 1)
    adjacency.get(link.source)?.push(link.target)
    adjacency.get(link.target)?.push(link.source)
    if (link.kind === 'hierarchy') {
      children.get(link.source)?.push(link.target)
      parents.set(link.target, (parents.get(link.target) ?? 0) + 1)
    }
  })

  adjacency.forEach((neighbors) => neighbors.sort(stableIdCompare))
  children.forEach((childIds) => childIds.sort((left, right) =>
    (degrees.get(right) ?? 0) - (degrees.get(left) ?? 0) || stableIdCompare(left, right),
  ))

  // Connected components are kept in adjacent angular sectors so unrelated
  // groups do not become interleaved by a global node sort.
  const components: string[][] = []
  const visited = new Set<string>()
  nodes.map((node) => node.id).sort(stableIdCompare).forEach((start) => {
    if (visited.has(start)) return
    const component: string[] = []
    const queue = [start]
    visited.add(start)
    while (queue.length > 0) {
      const id = queue.shift()!
      component.push(id)
      ;(adjacency.get(id) ?? []).forEach((neighbor) => {
        if (visited.has(neighbor)) return
        visited.add(neighbor)
        queue.push(neighbor)
      })
    }
    component.sort(stableIdCompare)
    components.push(component)
  })
  components.sort((left, right) => right.length - left.length || stableIdCompare(left[0] ?? '', right[0] ?? ''))

  const componentById = new Map<string, number>()
  const recordById = new Map<string, NodeRecord>()
  const orderedIds: string[] = []

  components.forEach((component, componentIndex) => {
    component.forEach((id) => componentById.set(id, componentIndex))
    const componentSet = new Set(component)
    const roots = component.filter((id) => (parents.get(id) ?? 0) === 0)
      .sort((left, right) => (degrees.get(right) ?? 0) - (degrees.get(left) ?? 0) || stableIdCompare(left, right))
    const hasDirectedRoot = roots.length > 0
    const anchor = options.anchorId && componentSet.has(options.anchorId)
      ? options.anchorId
      : component.slice().sort((left, right) =>
        (degrees.get(right) ?? 0) - (degrees.get(left) ?? 0) || stableIdCompare(left, right),
      )[0]!
    const traversalRoots = hasDirectedRoot ? roots : [anchor]
    const depth = new Map<string, number>()
    const branch = new Map<string, string>()
    const componentOrder: string[] = []
    const traversalOrder = new Map<string, number>()
    const active = new Set<string>()

    // DFS keeps each parent-child branch adjacent. Multi-parent nodes are
    // assigned to the first deterministic branch for layout only.
    const visit = (id: string, level: number, branchId: string) => {
      if (active.has(id) || depth.has(id)) return
      active.add(id)
      depth.set(id, level)
      branch.set(id, branchId)
      traversalOrder.set(id, componentOrder.length)
      componentOrder.push(id)
      ;(children.get(id) ?? []).forEach((child) => {
        if (componentSet.has(child)) visit(child, level + 1, level === 0 ? child : branchId)
      })
      active.delete(id)
    }
    traversalRoots.forEach((root) => visit(root, 0, root))

    // Cycles, disconnected parent subgraphs, and nodes reachable only through
    // bidirectional links still receive stable rings via a BFS spanning forest.
    const leftovers = component.filter((id) => !depth.has(id))
    while (leftovers.some((id) => !depth.has(id))) {
      const remaining = leftovers.filter((id) => !depth.has(id))
      const fallbackAnchor = options.anchorId && remaining.includes(options.anchorId)
        ? options.anchorId
        : remaining.slice().sort((left, right) =>
          (degrees.get(right) ?? 0) - (degrees.get(left) ?? 0) || stableIdCompare(left, right),
        )[0]!
      const queue = [fallbackAnchor]
      depth.set(fallbackAnchor, 0)
      branch.set(fallbackAnchor, fallbackAnchor)
      while (queue.length > 0) {
        const id = queue.shift()!
        componentOrder.push(id)
        ;(adjacency.get(id) ?? []).forEach((neighbor) => {
          if (depth.has(neighbor)) return
          depth.set(neighbor, (depth.get(id) ?? 0) + 1)
          branch.set(neighbor, branch.get(id) ?? fallbackAnchor)
          queue.push(neighbor)
        })
      }
    }

    // Across root branches, group by depth first so the inner rings remain
    // roots/parents while each component retains a contiguous angular sector.
    componentOrder.sort((left, right) =>
      (depth.get(left) ?? 0) - (depth.get(right) ?? 0)
      || stableIdCompare(branch.get(left) ?? '', branch.get(right) ?? '')
      || (traversalOrder.get(left) ?? 0) - (traversalOrder.get(right) ?? 0)
      || stableIdCompare(left, right),
    )
    componentOrder.forEach((id, order) => {
      const node = byId.get(id)
      if (!node) return
      orderedIds.push(id)
      recordById.set(id, {
        node,
        degree: degrees.get(id) ?? 0,
        component: componentIndex,
        depth: depth.get(id) ?? 0,
        branch: branch.get(id) ?? id,
        order,
      })
    })
  })

  const nodeFootprint = (node: MindmapNode) => Math.max(
    1,
    options.measureNode?.(node) ?? estimatedLabelWidth(node.label) + 42,
  )
  const footprints = nodes.map(nodeFootprint)
  const averageArc = footprints.reduce((sum, footprint) => sum + footprint, 0) / nodes.length
  const outerClearance = Math.max(...footprints) * 0.58 + 24
  const visibleRadius = Math.min(Math.max(0, options.width), Math.max(0, options.height)) / 2
  const maxRadius = Math.max(0, visibleRadius - outerClearance)
  const ringCapacity = Math.max(1, Math.floor((Math.PI * 2 * maxRadius) / averageArc))
  orderedIds.sort((left, right) => {
    const a = recordById.get(left)!
    const b = recordById.get(right)!
    return a.depth - b.depth
      || a.component - b.component
      || stableIdCompare(a.branch, b.branch)
      || a.order - b.order
      || stableIdCompare(left, right)
  })
  const rings = new Map<number, string[]>()
  // Keep readable small graphs in one ring. At higher density, progressively
  // deeper hierarchy/graph-distance layers move outward in stable ring bands.
  orderedIds.forEach((id, index) => {
    const ringIndex = orderedIds.length <= ringCapacity ? 0 : Math.floor(index / ringCapacity)
    const bucket = rings.get(ringIndex) ?? []
    bucket.push(id)
    rings.set(ringIndex, bucket)
  })

  const totalRingCount = Math.max(1, rings.size)
  const center = options.center ?? { x: 0, y: 0 }
  const innerRadius = Math.min(maxRadius, averageArc * 0.62)

  rings.forEach((ids, ringIndex) => {
    const sorted = ids.sort((left, right) => {
      const a = recordById.get(left)!
      const b = recordById.get(right)!
      return a.component - b.component
        || stableIdCompare(a.branch, b.branch)
        || a.order - b.order
        || stableIdCompare(left, right)
    })
    const radius = totalRingCount === 1
      ? maxRadius
      : innerRadius + ((maxRadius - innerRadius) * ringIndex) / (totalRingCount - 1)
    sorted.forEach((id, index) => {
      const angle = -Math.PI / 2 + (index / sorted.length) * Math.PI * 2
      result.set(id, { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius })
    })
  })

  return result
}

function estimatedLabelWidth(label: string): number {
  let units = 0
  Array.from(label).slice(0, 26).forEach((character) => {
    units += character.charCodeAt(0) > 255 ? 1 : 0.58
  })
  return units * 13
}

function stableIdCompare(left: string, right: string): number {
  return left.localeCompare(right)
}
