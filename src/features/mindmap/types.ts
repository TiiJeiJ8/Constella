export type MindmapNodeId = string

export type MindmapLinkKind = 'hierarchy' | 'reference'

export type MindmapTool = 'pointer' | 'create-node' | 'create-link'

export type MindmapRelationKind = 'parent-child' | 'bidirectional'

/** Constella-facing graph input. seedPosition is local-only and is never emitted. */
export interface MindmapGraphNode {
  id: MindmapNodeId
  label: string
  summary?: string
  contentKind?: string
  color?: string
  level?: number
  group?: string
  seedPosition?: { x: number; y: number }
}

export interface MindmapGraphLink {
  id: string
  sourceId: MindmapNodeId
  targetId: MindmapNodeId
  relationKind: MindmapRelationKind
  color?: string
}

export interface MindmapViewSettings extends ForceSettings {
  filterText: string
  showLabels: boolean
  showLinks: boolean
  physics: boolean
  nodeScale: number
  linkWidth: number
  fontScale: number
}

export interface MindmapCreateRelationPayload {
  sourceId: MindmapNodeId
  targetId: MindmapNodeId
  relationKind: MindmapRelationKind
}

/** 可持久化的脑图节点。vx/vy/fx/fy 等模拟状态不应进入 Yjs 或磁盘。 */
export interface MindmapNode {
  id: MindmapNodeId
  label: string
  x: number
  y: number
  level: number
  group: string
  parentId?: MindmapNodeId | null
  color?: string
  /** 用于映射 Constella 原始节点 ID、插件类型或业务字段。 */
  data?: Record<string, unknown>
}

/** 仅存在于内存中的力导向运行时节点。 */
export interface RuntimeMindmapNode extends MindmapNode {
  vx: number
  vy: number
  /** 拖拽固定点；null 表示参与自由模拟。 */
  fx: number | null
  fy: number | null
}

export interface MindmapLink {
  id: string
  source: MindmapNodeId
  target: MindmapNodeId
  kind: MindmapLinkKind
}

export interface ForceSettings {
  /** 节点斥力，推荐范围 20–120。 */
  repulsion: number
  /** 连线弹簧强度，推荐范围 10–100。 */
  strength: number
  /** 连线目标长度百分比，推荐范围 70–150。 */
  length: number
  /** 向画布世界原点收拢的引力，推荐范围 0–60。 */
  gravity: number
  /** 每帧速度衰减。 */
  damping: number
  /** 模拟热度衰减。 */
  alphaDecay: number
}

export const DEFAULT_FORCE_SETTINGS: Readonly<ForceSettings> = {
  repulsion: 65,
  strength: 45,
  length: 100,
  gravity: 20,
  damping: 0.82,
  alphaDecay: 0.986,
}

export interface MindmapViewport {
  x: number
  y: number
  scale: number
}

export type ForceEngineStatus = 'running' | 'stable' | 'paused'

export interface ForceStatusSnapshot {
  status: ForceEngineStatus
  alpha: number
}
