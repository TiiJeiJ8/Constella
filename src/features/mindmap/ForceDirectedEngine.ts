import {
  DEFAULT_FORCE_SETTINGS,
  type ForceSettings,
  type ForceStatusSnapshot,
  type MindmapLink,
  type MindmapNode,
  type MindmapNodeId,
  type RuntimeMindmapNode,
} from './types'

type TickListener = (nodes: RuntimeMindmapNode[]) => void
type StatusListener = (snapshot: ForceStatusSnapshot) => void

interface IndexedLink {
  sourceIndex: number
  targetIndex: number
  kind: MindmapLink['kind']
}

const MIN_ALPHA = 0.003
const MAX_SPEED = 14

/**
 * 零依赖、浏览器端力导向模拟器。
 *
 * 设计边界：
 * - 语义数据与运行时速度/固定点分离。
 * - 不操作 DOM，不依赖 Vue，可直接迁移到 Web Worker。
 * - 只在 reheat 后运行，冷却后停止请求动画帧。
 * - 不在每帧写持久化数据；通过 stable 状态通知外部提交布局快照。
 */
export class ForceDirectedEngine {
  private nodes: RuntimeMindmapNode[] = []
  private nodeById = new Map<MindmapNodeId, RuntimeMindmapNode>()
  private links: MindmapLink[] = []
  private indexedLinks: IndexedLink[] = []
  private forces = new Float64Array(0)
  private readonly spatialGrid = new Map<number, Map<number, number[]>>()
  private readonly activeSpatialBuckets: number[][] = []
  private settings: ForceSettings = { ...DEFAULT_FORCE_SETTINGS }
  private layoutTargets = new Map<MindmapNodeId, { x: number; y: number }>()
  private layoutTargetStrength = 0
  /** True while the temporary layout spring is still converging. */
  private layoutSettled = false
  private enabled = true
  private alpha = 0
  private frameId: number | null = null
  private lastTime: number | null = null
  private readonly tickListeners = new Set<TickListener>()
  private readonly statusListeners = new Set<StatusListener>()

  constructor(
    nodes: MindmapNode[] = [],
    links: MindmapLink[] = [],
    settings: Partial<ForceSettings> = {},
  ) {
    this.settings = { ...this.settings, ...settings }
    this.setData(nodes, links, false)
  }

  /**
   * 更新语义数据。默认按节点 ID 保留当前模拟位置，适用于 Yjs 远端增量更新。
   * 传入 preserveLayout=false 可恢复输入数据中的初始坐标。
   */
  setData(nodes: MindmapNode[], links: MindmapLink[], preserveLayout = true): void {
    this.spatialGrid.clear()
    this.activeSpatialBuckets.length = 0
    const previous = new Map(this.nodes.map((node) => [node.id, node]))
    const previousIds = new Set(previous.keys())
    const previousLinks = new Map(this.links.map((link) => [link.id, link]))
    const nextIds = new Set(nodes.map((node) => node.id))
    const nextLinks = links
      .filter((link) => nextIds.has(link.source) && nextIds.has(link.target))
      .map((link) => ({ ...link }))
    const topologyChanged = nodes.length !== previousIds.size
      || nodes.some((node) => !previousIds.has(node.id))
      || nextLinks.length !== previousLinks.size
      || nextLinks.some((link) => {
        const old = previousLinks.get(link.id)
        return !old || old.source !== link.source || old.target !== link.target || old.kind !== link.kind
      })

    this.nodes = nodes.map((node) => {
      const old = previous.get(node.id)
      return {
        ...node,
        x: preserveLayout ? old?.x ?? node.x : node.x,
        y: preserveLayout ? old?.y ?? node.y : node.y,
        vx: preserveLayout ? old?.vx ?? 0 : 0,
        vy: preserveLayout ? old?.vy ?? 0 : 0,
        fx: null,
        fy: null,
      }
    })
    if (this.forces.length !== this.nodes.length * 2) {
      this.forces = new Float64Array(this.nodes.length * 2)
    }
    this.nodeById = new Map(this.nodes.map((node) => [node.id, node]))
    this.links = nextLinks
    const indexById = new Map(this.nodes.map((node, index) => [node.id, index]))
    this.indexedLinks = this.links.map((link) => ({
      sourceIndex: indexById.get(link.source)!,
      targetIndex: indexById.get(link.target)!,
      kind: link.kind,
    }))
    this.emitTick()
    if (topologyChanged && this.nodes.length > 0) this.reheat(0.72)
  }

  setSettings(settings: Partial<ForceSettings>, reheatAmount = 0.55): void {
    this.settings = { ...this.settings, ...settings }
    this.reheat(reheatAmount)
  }

  /** Apply a temporary spring that pulls nodes toward a local layout. */
  setLayoutTargets(
    targets: ReadonlyMap<MindmapNodeId, { x: number; y: number }> | null,
    strength = 0,
    reheatAmount = 1,
  ): void {
    this.layoutTargets = targets ? new Map(targets) : new Map()
    this.layoutTargetStrength = targets ? Math.max(0, strength) : 0
    this.layoutSettled = false
    // Temporary target forces are independent of alpha. Clamp the ordinary
    // force simulation to a lower heat so repulsion does not spend several
    // seconds fighting the requested layout before nodes can settle.
    if (targets && this.alpha > reheatAmount) this.alpha = reheatAmount
    this.reheat(reheatAmount)
  }

  getSettings(): ForceSettings {
    return { ...this.settings }
  }

  getNodes(): RuntimeMindmapNode[] {
    return this.nodes.map((node) => ({ ...node }))
  }

  getLinks(): MindmapLink[] {
    return this.links.map((link) => ({ ...link }))
  }

  getNode(id: MindmapNodeId): RuntimeMindmapNode | undefined {
    const node = this.findNode(id)
    return node ? { ...node } : undefined
  }

  getStatus(): ForceStatusSnapshot {
    return {
      status: !this.enabled
        ? 'paused'
        : this.alpha > MIN_ALPHA || this.isLayoutConverging()
          ? 'running'
          : 'stable',
      alpha: this.alpha,
    }
  }

  onTick(listener: TickListener): () => void {
    this.tickListeners.add(listener)
    return () => this.tickListeners.delete(listener)
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  play(): void {
    if (this.enabled && this.alpha > MIN_ALPHA) return
    this.enabled = true
    this.reheat(0.75)
  }

  pause(): void {
    this.enabled = false
    this.alpha = 0
    this.lastTime = null
    if (this.frameId !== null) cancelAnimationFrame(this.frameId)
    this.frameId = null
    this.nodes.forEach((node) => {
      node.vx = 0
      node.vy = 0
    })
    this.emitTick()
    this.emitStatus()
  }

  /** 提高模拟热度；适用于拖拽、参数变化和新增关联。 */
  reheat(amount = 0.6): void {
    if (!this.enabled) return
    this.alpha = Math.max(this.alpha, Math.min(1, Math.max(0, amount)))
    this.emitStatus()
    this.schedule()
  }

  /** 拖拽开始时固定节点，避免模拟与指针争夺位置。 */
  pinNode(id: MindmapNodeId, x: number, y: number): void {
    const node = this.findNode(id)
    if (!node) return
    node.x = x
    node.y = y
    node.fx = x
    node.fy = y
    node.vx = 0
    node.vy = 0
    this.reheat(0.28)
    this.emitTick()
  }

  movePinnedNode(id: MindmapNodeId, x: number, y: number): void {
    this.movePinnedNodes([{ id, x, y }])
  }

  /** Move a dragged selection atomically so renderers never see a partial group. */
  movePinnedNodes(updates: readonly { id: MindmapNodeId; x: number; y: number }[]): void {
    let changed = false
    for (const { id, x, y } of updates) {
      const node = this.findNode(id)
      if (!node) continue
      node.x = x
      node.y = y
      node.fx = x
      node.fy = y
      node.vx = 0
      node.vy = 0
      changed = true
    }
    if (!changed) return
    this.reheat(0.32)
    this.emitTick()
  }

  /** 松开指针后解除固定，节点在弹簧、斥力和引力作用下回弹。 */
  releaseNode(id: MindmapNodeId): void {
    const node = this.findNode(id)
    if (!node) return
    node.fx = null
    node.fy = null
    this.reheat(0.55)
  }

  destroy(): void {
    this.pause()
    this.spatialGrid.clear()
    this.activeSpatialBuckets.length = 0
    this.tickListeners.clear()
    this.statusListeners.clear()
  }

  private findNode(id: MindmapNodeId): RuntimeMindmapNode | undefined {
    return this.nodeById.get(id)
  }

  private schedule(): void {
    if (!this.enabled || this.frameId !== null || this.alpha <= MIN_ALPHA) return
    this.frameId = requestAnimationFrame(this.step)
  }

  private readonly step = (time: number): void => {
    this.frameId = null
    if (!this.enabled) return

    const dt = this.lastTime === null ? 1 : Math.min(1.5, (time - this.lastTime) / 16.667)
    this.lastTime = time
    if (this.alpha <= MIN_ALPHA && !this.isLayoutConverging()) {
      this.alpha = 0
      this.emitStatus()
      return
    }

    this.simulate(dt)
    if (this.isLayoutConverging() && this.hasReachedLayoutTargets()) {
      this.snapToLayoutTargets()
      this.layoutSettled = true
      // The temporary layout has reached its destination. Stop the ordinary
      // force cooling tail here; removing targets later reheats normal physics.
      this.alpha = 0
    }
    this.alpha *= Math.pow(this.settings.alphaDecay, dt)
    this.emitTick()

    if (this.alpha <= MIN_ALPHA && !this.isLayoutConverging()) {
      this.alpha = 0
      this.nodes.forEach((node) => {
        node.vx = 0
        node.vy = 0
      })
      this.emitStatus()
    } else {
      this.schedule()
    }
  }

  private simulate(dt: number): void {
    const alpha = this.alpha
    // Reuse the dense accumulator; large graphs run this path on every frame.
    const forces = this.forces
    forces.fill(0)
    const damping = Math.pow(this.settings.damping, dt)

    // 小图使用精确两两斥力；大图由 forEachNodePair 自动切换到空间网格邻域。
    this.forEachNodePair((a, b, aIndex, bIndex) => {
      let dx = b.x - a.x
      let dy = b.y - a.y
      let distanceSquared = dx * dx + dy * dy
      if (distanceSquared < 0.01) {
        // 使用稳定的伪随机方向，避免重叠节点 NaN，同时减少连续帧抖动。
        const angle = ((a.id.length * 31 + b.id.length * 17) % 360) * Math.PI / 180
        dx = Math.cos(angle)
        dy = Math.sin(angle)
        distanceSquared = 1
      }
      const distance = Math.sqrt(distanceSquared)
      const force = Math.min(
        0.65,
        (1100 * (this.settings.repulsion / 65) * alpha) / (distanceSquared + 100),
      )
      const fx = (dx / distance) * force
      const fy = (dy / distance) * force
      forces[aIndex * 2]! -= fx
      forces[aIndex * 2 + 1]! -= fy
      forces[bIndex * 2]! += fx
      forces[bIndex * 2 + 1]! += fy

      const minimumDistance = (a.level === 0 ? 24 : 15) + (b.level === 0 ? 24 : 15)
      if (distance < minimumDistance) {
        const push = (minimumDistance - distance) * 0.018 * alpha
        forces[aIndex * 2]! -= (dx / distance) * push
        forces[aIndex * 2 + 1]! -= (dy / distance) * push
        forces[bIndex * 2]! += (dx / distance) * push
        forces[bIndex * 2 + 1]! += (dy / distance) * push
      }
    })

    // 端点索引在 setData 时预解析，逐帧不再按 ID 查找节点。
    for (let linkIndex = 0; linkIndex < this.indexedLinks.length; linkIndex += 1) {
      const link = this.indexedLinks[linkIndex]!
      const source = this.nodes[link.sourceIndex]
      const target = this.nodes[link.targetIndex]
      if (!source || !target) continue
      const dx = target.x - source.x
      const dy = target.y - source.y
      const distance = Math.hypot(dx, dy) || 1
      const depth = Math.max(source.level, target.level)
      const baseLength = link.kind === 'reference'
        ? 210
        : depth === 1
          ? 190
          : depth === 2
            ? 140
            : 110
      const desiredLength = baseLength * this.settings.length / 100
      const spring = (link.kind === 'reference' ? 0.000035 : 0.00018)
        * this.settings.strength
        * alpha
      const force = (distance - desiredLength) * spring
      const fx = (dx / distance) * force
      const fy = (dy / distance) * force
      forces[link.sourceIndex * 2]! += fx
      forces[link.sourceIndex * 2 + 1]! += fy
      forces[link.targetIndex * 2]! -= fx
      forces[link.targetIndex * 2 + 1]! -= fy
    }

    for (let index = 0; index < this.nodes.length; index += 1) {
      const node = this.nodes[index]!
      if (node.fx !== null && node.fy !== null) {
        node.x = node.fx
        node.y = node.fy
        node.vx = 0
        node.vy = 0
        continue
      }
      const centerStrength = 0.00006 * this.settings.gravity * alpha * (node.level === 0 ? 4.5 : 1)
      const target = this.layoutTargets.get(node.id)
      // The temporary ring spring must remain active after the normal force
      // simulation cools down. Multiplying it by alpha made large graphs stop
      // far from their ring targets, leaving an apparently restless layout.
      // A small floor also keeps the legacy .0035 caller strength responsive.
      const targetStrength = target
        ? Math.max(this.layoutTargetStrength, 0.01)
        : 0
      const layoutForceX = target ? (target.x - node.x) * targetStrength : 0
      const layoutForceY = target ? (target.y - node.y) * targetStrength : 0
      const forceX = forces[index * 2]! - node.x * centerStrength + layoutForceX
      const forceY = forces[index * 2 + 1]! - node.y * centerStrength + layoutForceY
      node.vx = (node.vx + forceX * dt) * damping
      node.vy = (node.vy + forceY * dt) * damping
      const speedSquared = node.vx * node.vx + node.vy * node.vy
      if (speedSquared > MAX_SPEED * MAX_SPEED) {
        const speed = Math.sqrt(speedSquared)
        node.vx = node.vx / speed * MAX_SPEED
        node.vy = node.vy / speed * MAX_SPEED
      }
      node.x += node.vx * dt
      node.y += node.vy * dt
    }
  }

  private isLayoutConverging(): boolean {
    return this.layoutTargets.size > 0 && !this.layoutSettled
  }

  private hasReachedLayoutTargets(): boolean {
    if (this.layoutTargets.size === 0) return false
    let maximumError = 0
    let maximumSpeed = 0
    this.layoutTargets.forEach((target, id) => {
      const node = this.nodeById.get(id)
      if (!node) return
      maximumError = Math.max(maximumError, Math.hypot(target.x - node.x, target.y - node.y))
      maximumSpeed = Math.max(maximumSpeed, Math.hypot(node.vx, node.vy))
    })
    // The final snap below removes the sub-pixel spring oscillation; requiring
    // both position and velocity to be small prevents an early snap while the
    // node is still travelling through its target.
    return maximumError <= 1.25 && maximumSpeed <= 0.35
  }

  private snapToLayoutTargets(): void {
    this.layoutTargets.forEach((target, id) => {
      const node = this.nodeById.get(id)
      if (!node) return
      node.x = target.x
      node.y = target.y
      node.vx = 0
      node.vy = 0
    })
  }

  private forEachNodePair(
    callback: (a: RuntimeMindmapNode, b: RuntimeMindmapNode, aIndex: number, bIndex: number) => void,
  ): void {
    if (this.nodes.length <= 80) {
      for (let i = 0; i < this.nodes.length; i += 1) {
        for (let j = i + 1; j < this.nodes.length; j += 1) {
          const left = this.nodes[i]
          const right = this.nodes[j]
          if (left && right) callback(left, right, i, j)
        }
      }
      return
    }

    // 大图只计算邻近网格，避免完整 O(n²)。Keep numeric coordinates and
    // reuse rows/buckets so a force tick does not allocate keys or bucket objects.
    const cellSize = 240
    for (let bucketIndex = 0; bucketIndex < this.activeSpatialBuckets.length; bucketIndex += 1) {
      this.activeSpatialBuckets[bucketIndex]!.length = 0
    }
    this.activeSpatialBuckets.length = 0

    for (let index = 0; index < this.nodes.length; index += 1) {
      const node = this.nodes[index]!
      const cellX = Math.floor(node.x / cellSize)
      const cellY = Math.floor(node.y / cellSize)
      let row = this.spatialGrid.get(cellX)
      if (!row) {
        row = new Map<number, number[]>()
        this.spatialGrid.set(cellX, row)
      }
      let bucket = row.get(cellY)
      if (!bucket) {
        bucket = []
        row.set(cellY, bucket)
      }
      if (bucket.length === 0) this.activeSpatialBuckets.push(bucket)
      bucket.push(index)
    }

    // Reuse still-occupied buckets without retaining every world cell visited
    // during a long running session. The map holds only the previous/current grid.
    for (const [cellX, row] of this.spatialGrid) {
      for (const [cellY, bucket] of row) {
        if (bucket.length === 0) row.delete(cellY)
      }
      if (row.size === 0) this.spatialGrid.delete(cellX)
    }

    for (let index = 0; index < this.nodes.length; index += 1) {
      const node = this.nodes[index]!
      const cellX = Math.floor(node.x / cellSize)
      const cellY = Math.floor(node.y / cellSize)
      for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
        for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
          const bucket = this.spatialGrid.get(cellX + offsetX)?.get(cellY + offsetY)
          if (!bucket) continue
          for (let bucketIndex = 0; bucketIndex < bucket.length; bucketIndex += 1) {
            const otherIndex = bucket[bucketIndex]!
            if (otherIndex > index) callback(node, this.nodes[otherIndex]!, index, otherIndex)
          }
        }
      }
    }
  }

  private emitTick(): void {
    if (this.tickListeners.size === 0) return
    // Runtime nodes are owned by this engine and stay in one array between
    // topology changes. Consumers that render frames can observe mutations
    // without allocating a clone of every node on each animation frame.
    this.tickListeners.forEach((listener) => listener(this.nodes))
  }

  private emitStatus(): void {
    const snapshot = this.getStatus()
    this.statusListeners.forEach((listener) => listener(snapshot))
  }
}
