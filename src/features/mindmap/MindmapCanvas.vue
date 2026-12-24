<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, reactive, ref, shallowRef, triggerRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { assistantEnabled as assistantPreference } from '@/features/ai/preferences'
import ContextMenu, { type ContextMenuItem } from '@/components/base/ContextMenu.vue'
import {
  createCanvasContextMenuGuard,
  createCanvasPrimaryClickTracker,
  createCanvasSecondaryGesture,
} from '@/utils/canvasSecondaryGesture'
import { getNodeRadius, getRelationLineEndpoints } from './geometry'
import { drawRasterFrame, RASTER_GRAPH_NODE_THRESHOLD, type RasterFrame, type RasterScene } from './rasterGraphRenderer'
import {
  combineMindmapSelection,
  getMindmapSelectionRect,
  getMindmapSelectionWorldRect,
  getNodesInMindmapSelection,
} from './selection'
import { layoutMindmapCircular, type MindmapPoint } from './circularLayout'
import { getMindmapChildSeed } from './childSeeding'
import { useForceMindmap } from './useForceMindmap'
import { createDefaultMindmapViewSettings } from './viewSettings'
import { createCanvasHoverPreview } from '@/composables/useCanvasHoverPreview'
import type { UserState } from '@/composables/useAwareness'
import { getMindmapCollaboratorFocuses } from '@/utils/collaborationPresence'
import type {
  ForceSettings,
  MindmapCreateRelationPayload,
  MindmapGraphLink,
  MindmapGraphNode,
  MindmapLink,
  MindmapNode,
  MindmapNodeId,
  MindmapRelationKind,
  MindmapTool,
  MindmapViewport,
  MindmapViewSettings,
  RuntimeMindmapNode,
} from './types'

interface Props {
  showAiActions?: boolean
  nodes: MindmapGraphNode[]
  links: MindmapGraphLink[]
  activeTool: MindmapTool
  relationKind: MindmapRelationKind
  initialSettings?: Partial<ForceSettings>
  groupColors?: Record<string, string>
  viewSettings: MindmapViewSettings
  remoteUsers?: UserState[]
  readOnly?: boolean
  isEditorOpen?: boolean
  hoverPreviewEnabled?: boolean
}

interface DroppedAsset {
  id: string
  name: string
  type: string
  url: string
  [key: string]: unknown
}

interface RenderLink extends MindmapLink {
  x1: number
  y1: number
  x2: number
  y2: number
}

interface LabelRect { left: number; right: number; top: number; bottom: number }
interface NodePaint {
  radius: number
  fill: string
  emphasized: boolean
  pending: boolean
  dim: boolean
  text: string
  fontSize: number
  fontWeight: number
  labelWidth: number
  labelPriority: number
  matchesFilter: boolean
}

type DragState =
  | { type: 'node'; pointerId: number; id: MindmapNodeId; startX: number; startY: number; camera: MindmapViewport; members: Array<{ id: MindmapNodeId; originX: number; originY: number }>; moved: boolean; captured: boolean }
  | { type: 'selection'; pointerId: number; startX: number; startY: number; currentX: number; currentY: number; moved: boolean; mode: 'replace' | 'add' | 'toggle'; baseIds: MindmapNodeId[] }

type ContextMenuTarget = { kind: 'node'; nodeId: MindmapNodeId } | { kind: 'canvas'; point: MindmapPoint }

const props = withDefaults(defineProps<Props>(), {
  showAiActions: true,
  initialSettings: () => ({}),
  groupColors: () => ({}),
  viewSettings: createDefaultMindmapViewSettings,
  remoteUsers: () => [],
  readOnly: false,
  isEditorOpen: false,
  hoverPreviewEnabled: true,
})

const assistantEnabled = computed(() => props.showAiActions && assistantPreference.value)
const emit = defineEmits<{
  (event: 'tool-change', tool: MindmapTool): void
  (event: 'relation-kind-change', kind: MindmapRelationKind): void
  (event: 'select', ids: MindmapNodeId[]): void
  (event: 'open-node', id: MindmapNodeId): void
  (event: 'ai-generate', ids: MindmapNodeId[]): void
  (event: 'add-root', payload: { seedPosition: MindmapPoint }): void
  (event: 'add-child', payload: { parentId: MindmapNodeId; seedPosition: MindmapPoint }): void
  (event: 'create-relation', payload: MindmapCreateRelationPayload): void
  (event: 'delete-nodes', ids: MindmapNodeId[]): void
  (event: 'asset-drop', payload: { asset: DroppedAsset; seedPosition: MindmapPoint }): void
  (event: 'viewport-change', viewport: MindmapViewport): void
  (event: 'hovered-node-change', nodeId: MindmapNodeId | null): void
  (event: 'hover-preview-change', payload: { nodeId: MindmapNodeId | null; bounds: { x: number; y: number; width: number; height: number } | null }): void
}>()

const { t } = useI18n({ useScope: 'global' })
const svgRef = ref<SVGSVGElement | null>(null)
const rasterRef = ref<HTMLCanvasElement | null>(null)
const selectedId = ref<MindmapNodeId | null>(null)
const selectedIds = ref<MindmapNodeId[]>([])
const hoveredId = ref<MindmapNodeId | null>(null)
const keyboardNodeId = ref<MindmapNodeId | null>(null)
const graphHasKeyboardFocus = ref(false)
const keyboardOptionId = `graph-node-${useId()}`
const pendingSourceId = ref<MindmapNodeId | null>(null)
const showLabels = computed(() => props.viewSettings.showLabels)
const showLinks = computed(() => props.viewSettings.showLinks)
const filterText = computed(() => props.viewSettings.filterText)
const fontScale = computed(() => props.viewSettings.fontScale)
const nodeScale = computed(() => props.viewSettings.nodeScale)
const linkWidth = computed(() => props.viewSettings.linkWidth)
const viewport = reactive<MindmapViewport>({ x: 0, y: 0, scale: 1 })
const svgSize = reactive({ width: 0, height: 0 })
const isCircularLayout = ref(false)
const selectionRect = reactive({ visible: false, x: 0, y: 0, width: 0, height: 0 })
const contextMenu = reactive({ open: false, x: 0, y: 0, target: null as ContextMenuTarget | null })
const primaryClickTracker = createCanvasPrimaryClickTracker()
const secondaryGesture = createCanvasSecondaryGesture<ContextMenuTarget>()
const contextMenuGuard = createCanvasContextMenuGuard()
// Force settings watchers are installed with `immediate: true` below. A
// paused engine emits a synchronous tick while setup is still running, so the
// frame callback must have a setup-safe gate before it reads any computed
// values declared later in this module.
const canvasReady = ref(false)
let secondaryPointerId: number | null = null
let contextMenuEventSeenDuringSecondaryGesture = false
let drag: DragState | null = null
let resizeObserver: ResizeObserver | null = null
let themeObserver: MutationObserver | null = null
let fitAnimationFrame: number | null = null
let rasterDrawFrame: number | null = null
let rasterSceneVersion = 0
let rasterPointer: MindmapPoint | null = null
let rasterHitCache: { x: number; y: number; version: number; node: RuntimeMindmapNode | null } | null = null

const internalLinks = computed(() => toInternalLinks(props.links))
const initialNodes = toInternalNodes(props.nodes, props.links)
const initialForceSettings = {
  ...props.initialSettings,
  repulsion: props.viewSettings.repulsion,
  strength: props.viewSettings.strength,
  length: props.viewSettings.length,
  gravity: props.viewSettings.gravity,
}
const {
  nodes: simulationNodes,
  links: simulationLinks,
  settings,
  setData,
  play,
  pause,
  reheat,
  setLayoutTargets,
  movePinnedNodes,
  releaseNode,
} = useForceMindmap(initialNodes, internalLinks.value, initialForceSettings, handleForceFrame)

watch(() => [props.viewSettings.repulsion, props.viewSettings.strength, props.viewSettings.length, props.viewSettings.gravity] as const,
  ([repulsion, strength, length, gravity]) => Object.assign(settings, { repulsion, strength, length, gravity }),
  { immediate: true })
watch(() => props.viewSettings.physics, enabled => enabled ? play() : pause(), { immediate: true })

const graphNodeMap = computed(() => new Map(props.nodes.map((node) => [node.id, node])))
const nodeMap = computed(() => new Map(simulationNodes.value.map((node) => [node.id, node])))
const normalizedFilter = computed(() => filterText.value.trim().toLocaleLowerCase())
const viewportTransform = computed(() => `translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`)
const focusId = computed(() => hoveredId.value ?? selectedId.value)
const relatedIds = computed(() => {
  const ids = new Set<MindmapNodeId>()
  if (!focusId.value) return ids
  ids.add(focusId.value)
  simulationLinks.value.forEach((link) => {
    if (link.source === focusId.value) ids.add(link.target)
    if (link.target === focusId.value) ids.add(link.source)
  })
  return ids
})

// Keep the template subscribed directly to the shallow ref. Returning the
// same array through a computed ref suppresses downstream updates when a force
// frame mutates node coordinates in place, even after triggerRef(simulationNodes).
const renderNodes = simulationNodes
const useRasterGraph = computed(() => renderNodes.value.length >= RASTER_GRAPH_NODE_THRESHOLD)
const renderNodeMap = computed(() => new Map(renderNodes.value.map((node) => [node.id, node])))
const keyboardNode = computed(() => renderNodeMap.value.get(keyboardNodeId.value ?? '') ?? null)
const keyboardNodeIndex = computed(() => renderNodes.value.findIndex(node => node.id === keyboardNodeId.value))
const hoverPointerMedia = typeof window.matchMedia === 'function'
  ? window.matchMedia('(any-hover: hover) and (any-pointer: fine)')
  : null
const hasHoverPointer = ref(hoverPointerMedia?.matches === true)
let hoverPreviewDisposed = false
const hoverPreview = createCanvasHoverPreview({
  resolveTarget: resolveHoverPreviewTarget,
  isEnabled: isHoverPreviewAvailable,
  onChange: target => emit('hover-preview-change', {
    nodeId: target?.nodeId ?? null,
    bounds: target?.bounds ?? null,
  }),
})

function isHoverPreviewAvailable(): boolean {
  // Graph nodes remain dots and short labels even at high zoom levels.
  return props.hoverPreviewEnabled && hasHoverPointer.value && !document.hidden
    && props.activeTool === 'pointer' && !props.isEditorOpen
    && !drag && !secondaryGesture.active && !contextMenu.open && !pendingSourceId.value
    && fitAnimationFrame === null
}

function resolveHoverPreviewTarget(point: MindmapPoint) {
  const svg = svgRef.value
  if (!svg) return null
  const svgRect = svg.getBoundingClientRect()
  if (point.x < svgRect.left || point.x > svgRect.right
    || point.y < svgRect.top || point.y > svgRect.bottom) return null

  // In raster mode the SVG contains no per-node DOM hit layer. Confirm that
  // the pointer is still over the graph surface, then resolve the nearest
  // node in world space without forcing a DOM query or layout pass.
  const top = document.elementsFromPoint(point.x, point.y).find(element =>
    !element.closest('[data-canvas-hover-preview]'))
  if (!top || !svg.contains(top)) return null
  if (useRasterGraph.value) {
    const node = findRasterNodeAtScreenPoint(point)
    if (!node) return null
    const bounds = rasterNodeScreenBounds(node)
    return {
      nodeId: node.id,
      bounds: {
        x: bounds.left - svgRect.left,
        y: bounds.top - svgRect.top,
        width: bounds.width,
        height: bounds.height,
      },
    }
  }
  const group = top.closest<SVGGElement>('.cmindmap__node')
  const nodeId = group?.dataset.nodeId
  const core = group?.querySelector<SVGCircleElement>('.cmindmap__node-core')
    ?? group?.querySelector<SVGCircleElement>('.cmindmap__node-hit')
  if (!nodeId || !core || !renderNodeMap.value.has(nodeId)) return null
  const bounds = core.getBoundingClientRect()
  return {
    nodeId,
    bounds: {
      x: bounds.left - svgRect.left,
      y: bounds.top - svgRect.top,
      width: bounds.width,
      height: bounds.height,
    },
  }
}

function rasterNodeScreenBounds(node: RuntimeMindmapNode): { left: number; top: number; width: number; height: number } {
  const svg = svgRef.value
  const rect = svg?.getBoundingClientRect()
  if (!rect) return { left: 0, top: 0, width: 0, height: 0 }
  const index = rasterPresented?.indices.get(node.id)
  const position = index === undefined ? node : {
    x: rasterPresented!.frame.positions[index * 2]!, y: rasterPresented!.frame.positions[index * 2 + 1]!,
  }
  const camera = rasterPresented?.frame.viewport ?? viewport
  const radius = index === undefined ? nodeRadius(node) : rasterPresented!.scene.nodes[index]!.radius
  const diameter = radius * 2 * camera.scale
  return {
    left: rect.left + camera.x + (position.x - radius) * camera.scale,
    top: rect.top + camera.y + (position.y - radius) * camera.scale,
    width: diameter,
    height: diameter,
  }
}

function findRasterNodeAtScreenPoint(point: MindmapPoint): RuntimeMindmapNode | null {
  if (!useRasterGraph.value || !svgRef.value) return null
  if (rasterHitCache?.version === rasterSceneVersion
    && rasterHitCache.x === point.x && rasterHitCache.y === point.y) return rasterHitCache.node
  const rect = svgRef.value.getBoundingClientRect()
  const camera = rasterPresented?.frame.viewport ?? viewport
  const worldX = (point.x - rect.left - camera.x) / camera.scale
  const worldY = (point.y - rect.top - camera.y) / camera.scale
  let winner: RuntimeMindmapNode | null = null
  // Match SVG paint order, including its transparent hit radius: the last
  // painted hit target wins, even when another circle's centre is closer.
  const order = rasterPresented?.nodeIds
  const positions = rasterPresented?.frame.positions
  for (let index = (order?.length ?? renderNodes.value.length) - 1; index >= 0; index -= 1) {
    const node = order ? nodeMap.value.get(order[index]!) : renderNodes.value[index]
    if (!node) continue
    const radius = Math.max(16, (rasterPresented?.scene.nodes[index]?.radius ?? nodeRadius(node)) + 9)
    const dx = worldX - (positions ? positions[index * 2]! : node.x)
    const dy = worldY - (positions ? positions[index * 2 + 1]! : node.y)
    const distanceSquared = dx * dx + dy * dy
    if (distanceSquared > radius * radius) continue
    winner = node
    break
  }
  rasterHitCache = { x: point.x, y: point.y, version: rasterSceneVersion, node: winner }
  return winner
}

function handleHoverPointerMove(event: PointerEvent): void {
  if (event.pointerType !== 'mouse' || event.buttons) {
    rasterPointer = null
    hoveredId.value = null
    cancelHoverPreview()
    return
  }
  if (useRasterGraph.value) {
    rasterPointer = { x: event.clientX, y: event.clientY }
    const hit = findRasterNodeAtScreenPoint(rasterPointer)
    hoveredId.value = hit?.id ?? null
  } else {
    const target = event.target as Element | null
    const nodeId = target?.closest?.('.cmindmap__node')?.getAttribute('data-node-id')
    hoveredId.value = nodeId && renderNodeMap.value.has(nodeId) ? nodeId : null
  }
  hoverPreview.move({ x: event.clientX, y: event.clientY })
}

function cancelHoverPreview(settings: { suppress?: boolean; forgetPointer?: boolean } = {}): void {
  if (settings.forgetPointer) {
    rasterPointer = null
    if (useRasterGraph.value) hoveredId.value = null
  }
  hoverPreview.cancel(settings)
}

function dismissHoverPreview(): void {
  cancelHoverPreview({ suppress: true })
}

function setHoverPreviewCardActive(active: boolean): void {
  hoverPreview.setCardActive(active)
}

function handleHoverPointerMediaChange(): void {
  hasHoverPointer.value = hoverPointerMedia?.matches === true
  if (!hasHoverPointer.value) cancelHoverPreview({ forgetPointer: true })
}

function onGraphFocus(): void {
  if (!useRasterGraph.value) return
  graphHasKeyboardFocus.value = svgRef.value?.matches(':focus-visible') === true
  if (!keyboardNode.value) keyboardNodeId.value = selectedId.value ?? renderNodes.value[0]?.id ?? null
}

function onGraphKeyDown(event: KeyboardEvent): void {
  if (!useRasterGraph.value || props.isEditorOpen || event.target !== svgRef.value) return
  graphHasKeyboardFocus.value = true
  const nodes = renderNodes.value
  if (!nodes.length) return
  let index = Math.max(0, keyboardNodeIndex.value)
  if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault()
    if (event.key === 'Home') index = 0
    else if (event.key === 'End') index = nodes.length - 1
    else index = (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + nodes.length) % nodes.length
    const node = nodes[index]!
    keyboardNodeId.value = node.id
    const x = viewport.x + node.x * viewport.scale
    const y = viewport.y + node.y * viewport.scale
    if (x < 24 || x > svgSize.width - 24 || y < 24 || y > svgSize.height - 24) {
      viewport.x = svgSize.width / 2 - node.x * viewport.scale
      viewport.y = svgSize.height / 2 - node.y * viewport.scale
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (keyboardNode.value) selectNode(keyboardNode.value.id)
  } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault()
    const node = keyboardNode.value
    if (!node) return
    cancelHoverPreview()
    selectNode(node.id)
    const bounds = rasterNodeScreenBounds(node)
    contextMenu.target = { kind: 'node', nodeId: node.id }
    contextMenu.x = bounds.left + bounds.width / 2
    contextMenu.y = bounds.top + bounds.height / 2
    contextMenu.open = true
  }
}

function handleHoverVisibilityChange(): void {
  if (document.hidden) cancelHoverPreview({ forgetPointer: true })
}

function isHoverPreviewKeyboardContext(event: KeyboardEvent): boolean {
  const isInCard = (target: EventTarget | null) => {
    const node = target as Node | null
    const element = node?.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement
    return Boolean(element?.closest?.('[data-canvas-hover-preview]'))
  }
  if (isInCard(event.target) || isInCard(document.activeElement)) return true
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed
    && (isInCard(selection.anchorNode) || isInCard(selection.focusNode)))
}

function handleHoverKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') dismissHoverPreview()
  if (isHoverPreviewKeyboardContext(event)) {
    // Selected card text may leave focus on body. Preserve native text
    // actions and prevent later graph/global shortcut listeners from firing.
    if (event.key === 'Escape') event.preventDefault()
    event.stopImmediatePropagation()
  }
}

// Force ticks already update this ref. Revalidate after Vue updates the SVG;
// the shared controller performs no hit test unless a candidate/card exists.
watch(simulationNodes, () => {
  if (!hoverPreviewDisposed) hoverPreview.refresh()
}, { flush: 'post' })
watch(() => props.hoverPreviewEnabled, enabled => {
  if (!enabled) cancelHoverPreview({ forgetPointer: true })
})
const renderLinks = computed<RenderLink[]>(() => simulationLinks.value.flatMap((link) => {
  const source = renderNodeMap.value.get(link.source)
  const target = renderNodeMap.value.get(link.target)
  if (!source || !target) return []
  return [{ ...link, ...getRelationLineEndpoints(source, target, nodeScale.value) }]
}))
const nodeDegrees = computed(() => {
  const degrees = new Map<MindmapNodeId, number>()
  simulationLinks.value.forEach((link) => {
    degrees.set(link.source, (degrees.get(link.source) ?? 0) + 1)
    degrees.set(link.target, (degrees.get(link.target) ?? 0) + 1)
  })
  return degrees
})

const labelNodes = computed(selectLabelNodes)
const remoteFocusLabels = computed(() => {
  if (!props.remoteUsers.some(member => member.viewMode === 'mindmap' && member.hoveredNodeId)) return []
  const focuses = getMindmapCollaboratorFocuses(props.remoteUsers, renderNodeMap.value.keys())
  return Array.from(focuses).flatMap(([nodeId, users]) => {
    const node = renderNodeMap.value.get(nodeId)
    if (!node) return []
    const names = users.map(member => member.user?.name || t('common.anonymous'))
    const fullLabel = names.length > 1 ? `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : names[0]!
    const label = Array.from(fullLabel).length > 24 ? `${Array.from(fullLabel).slice(0, 23).join('')}…` : fullLabel
    return [{
      nodeId,
      node,
      color: users[0]?.user?.color || '#667eea',
      label,
      labelWidth: Math.max(48, estimateLabelWidth(label, 11) + 16)
    }]
  })
})

const focusFrame = shallowRef<RasterFrame | null>(null)
const remoteFocusMarkers = computed(() => {
  if (!remoteFocusLabels.value.length) return []
  const frame = useRasterGraph.value ? focusFrame.value : null
  const camera = frame?.viewport ?? viewport
  return remoteFocusLabels.value.flatMap(marker => {
    const index = rasterPresented?.indices.get(marker.nodeId)
    if (frame && index === undefined) return []
    const position = frame && index !== undefined ? {
      x: frame.positions[index * 2]!, y: frame.positions[index * 2 + 1]!
    } : marker.node
    const centerX = camera.x + position.x * camera.scale
    const centerY = camera.y + position.y * camera.scale
    const radius = nodeRadius(marker.node) * camera.scale + 5
    if (centerX < 0 || centerX > svgSize.width || centerY < 0 || centerY > svgSize.height) return []
    return [{
      ...marker,
      centerX, centerY, radius,
      tagX: Math.max(4, Math.min(centerX - marker.labelWidth / 2, svgSize.width - marker.labelWidth - 4)),
      tagY: centerY > radius + 30 ? centerY - radius - 27 : centerY + radius + 5
    }]
  })
})

watch(hoveredId, nodeId => emit('hovered-node-change', nodeId))

// Cache paint/label metadata separately from mutable simulation positions.
// A tick changes x/y only; text measurement and priority sorting should run
// when content, focus, selection or view settings actually change.
const nodePaint = computed(() => {
  const selected = new Set(selectedIds.value)
  const hovered = hoveredId.value
  const pending = pendingSourceId.value
  const related = relatedIds.value
  const focus = focusId.value
  const filter = normalizedFilter.value
  const sources = graphNodeMap.value
  const colors = props.groupColors
  const size = nodeScale.value
  const font = fontScale.value
  const result = new Map<MindmapNodeId, NodePaint>()
  for (const node of renderNodes.value) {
    const source = sources.get(node.id)
    const isSelected = selected.has(node.id)
    const isHovered = hovered === node.id
    const isRelated = related.has(node.id)
    const isRoot = node.level === 0
    const original = source?.label ?? node.label
    const maximum = isSelected || isHovered ? 32 : isRoot ? 24 : 18
    const characters = Array.from(original)
    const text = characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : original
    const fontSize = (isRoot ? 13 : node.level === 1 ? 12 : 11) * font
    const matchesFilter = !filter || `${original} ${source?.summary ?? ''}`.toLocaleLowerCase().includes(filter)
    result.set(node.id, {
      radius: getNodeRadius(node, size),
      fill: node.color ?? colors[node.group] ?? '#8b96a6',
      emphasized: isSelected || isHovered,
      pending: pending === node.id,
      dim: !isSelected && (filter ? !matchesFilter : Boolean(focus) && !isRelated),
      text,
      fontSize,
      fontWeight: isSelected ? 600 : isRoot ? 650 : 400,
      labelWidth: estimateLabelWidth(text, fontSize),
      labelPriority: isSelected ? 0 : isHovered ? 1 : isRoot ? 2 : filter ? 3 : isRelated ? 4 : node.level === 1 ? 5 : 6,
      matchesFilter,
    })
  }
  return result
})
const orderedLabelNodes = computed(() => {
  const paints = nodePaint.value
  const degrees = nodeDegrees.value
  return renderNodes.value.slice().sort((a, b) => paints.get(a.id)!.labelPriority - paints.get(b.id)!.labelPriority
    || (degrees.get(b.id) ?? 0) - (degrees.get(a.id) ?? 0)
    || a.id.localeCompare(b.id))
})
const linkPaint = computed(() => {
  const filter = normalizedFilter.value
  const paints = nodePaint.value
  const focus = focusId.value
  const pending = pendingSourceId.value
  const baseWidth = linkWidth.value
  return simulationLinks.value.map(link => {
    const active = Boolean(focus) && (link.source === focus || link.target === focus)
    const dim = filter ? !paints.get(link.source)?.matchesFilter || !paints.get(link.target)?.matchesFilter : Boolean(focus) && !active
    const isPending = pending === link.source || pending === link.target
    return {
      link,
      alpha: isPending ? 0.9 : dim ? 0.1 : active ? 0.92 : link.kind === 'reference' ? 0.36 : 0.54,
      accent: active || isPending,
      width: baseWidth * (active ? 1.4 : 1),
      dash: isPending ? [5, 4] : link.kind === 'reference' ? [4, 5] : [],
      styleKey: `${isPending}|${dim}|${active}|${link.kind}`,
    }
  })
})

// Raster force frames mutate positions in place without invalidating Vue's
// shallow ref. Recompute spatial label avoidance when drawing those frames.
function selectLabelNodes(): RuntimeMindmapNode[] {
  if (!showLabels.value) return []
  const scale = Math.max(0.01, viewport.scale)
  const buffer = 140 / scale
  const visible = {
    left: -viewport.x / scale - buffer,
    right: (svgSize.width - viewport.x) / scale + buffer,
    top: -viewport.y / scale - buffer,
    bottom: (svgSize.height - viewport.y) / scale + buffer,
  }
  const paints = nodePaint.value
  const filtered = Boolean(normalizedFilter.value)

  const cellSize = 160
  const grid = new Map<string, LabelRect[]>()
  const accepted: RuntimeMindmapNode[] = []
  const cellKey = (x: number, y: number) => `${x},${y}`
  for (const node of orderedLabelNodes.value) {
    if (node.x < visible.left || node.x > visible.right || node.y < visible.top || node.y > visible.bottom) continue
    const paint = paints.get(node.id)!
    if (filtered ? !paint.matchesFilter : paint.labelPriority > 4 && (scale < 0.34 || (scale < 0.62 && node.level > 1))) continue
    const fontSize = paint.fontSize
    const width = paint.labelWidth
    const leftward = isLabelLeft(node)
    const offset = paint.radius + 10
    const rect: LabelRect = {
      left: leftward ? node.x - offset - width : node.x + offset,
      right: leftward ? node.x - offset : node.x + offset + width,
      top: node.y - fontSize * 0.9 - 4,
      bottom: node.y + fontSize * 0.9 + 4,
    }
    const minCellX = Math.floor(rect.left / cellSize)
    const maxCellX = Math.floor(rect.right / cellSize)
    const minCellY = Math.floor(rect.top / cellSize)
    const maxCellY = Math.floor(rect.bottom / cellSize)
    let overlaps = false
    for (let x = minCellX; x <= maxCellX && !overlaps; x += 1) {
      for (let y = minCellY; y <= maxCellY && !overlaps; y += 1) {
        const occupied = grid.get(cellKey(x, y))
        if (occupied?.some(other => !(rect.right < other.left || rect.left > other.right
          || rect.bottom < other.top || rect.top > other.bottom))) overlaps = true
      }
    }
    if (overlaps) continue
    accepted.push(node)
    for (let x = minCellX; x <= maxCellX; x += 1) {
      for (let y = minCellY; y <= maxCellY; y += 1) {
        const key = cellKey(x, y)
        const bucket = grid.get(key) ?? []
        bucket.push(rect)
        grid.set(key, bucket)
      }
    }
  }
  return accepted
}

watch(() => [props.nodes, props.links] as const, ([nodes, links]) => {
  setData(toInternalNodes(nodes, links, simulationNodes.value), toInternalLinks(links))
  if (isCircularLayout.value) nextTick(applyCircularLayoutTargets)
}, { deep: true })
watch(() => props.nodes.map((node) => node.id), ids => {
  const available = new Set(ids)
  const next = selectedIds.value.filter((id) => available.has(id))
  if (next.length !== selectedIds.value.length) setSelectedNodes(next)
  if (keyboardNodeId.value && !available.has(keyboardNodeId.value)) keyboardNodeId.value = ids[0] ?? null
  if (hoveredId.value && !available.has(hoveredId.value)) hoveredId.value = null
})
watch(() => props.activeTool, (next, previous) => {
  cancelHoverPreview()
  cancelPrimaryPointerDrag()
  if (previous !== 'create-link' && next === 'create-link') enterCircularLayout()
  else if (previous === 'create-link' && next !== 'create-link') leaveCircularLayout()
  if (next !== 'create-link') pendingSourceId.value = null
})
watch(() => props.readOnly, (readOnly) => {
  if (readOnly) cancelPrimaryPointerDrag()
})
watch(() => props.isEditorOpen, (isOpen) => {
  if (!isOpen) return
  cancelHoverPreview({ forgetPointer: true })
  closeContextMenu()
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
})
watch(viewport, value => {
  emit('viewport-change', { ...value })
  if (isCircularLayout.value) applyCircularLayoutTargets()
}, { deep: true })
watch(viewport, () => {
  rasterSceneVersion += 1
  hoverPreview.refresh()
}, { deep: true, flush: 'post' })
watch(() => [props.viewSettings.nodeScale, props.viewSettings.filterText], () => {
  rasterSceneVersion += 1
  hoverPreview.refresh()
}, { flush: 'post' })
watch(() => [props.viewSettings.nodeScale, props.viewSettings.fontScale] as const, () => {
  if (isCircularLayout.value) applyCircularLayoutTargets()
})
// Raster painting reads these inputs outside Vue's render effect. A paused
// engine must still repaint when the user changes filters, sizes or colours.
watch(() => [props.viewSettings, props.groupColors], scheduleRasterDraw, { deep: true, flush: 'post' })

function selectNode(id: MindmapNodeId | null): void {
  setSelectedNodes(id ? [id] : [], id)
}

function setSelectedNodes(ids: MindmapNodeId[], primaryId?: MindmapNodeId | null): void {
  const unique = Array.from(new Set(ids))
  const nextPrimary = primaryId && unique.includes(primaryId) ? primaryId : unique[unique.length - 1] ?? null
  selectedIds.value = unique
  selectedId.value = nextPrimary
  emit('select', unique)
}

function selectNodeWithModifiers(id: MindmapNodeId, event: PointerEvent): void {
  let next = [...selectedIds.value]
  if (event.ctrlKey || event.metaKey) {
    next = next.includes(id) ? next.filter((selected) => selected !== id) : [...next, id]
  } else if (event.shiftKey) {
    if (!next.includes(id)) next.push(id)
  } else {
    next = [id]
  }
  setSelectedNodes(next, next.includes(id) ? id : next[next.length - 1] ?? null)
}

function pointerScreenPoint(event: PointerEvent): MindmapPoint {
  const rect = svgRef.value!.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function updateSelectionRect(start: MindmapPoint, current: MindmapPoint): void {
  const rect = getMindmapSelectionRect(start, current)
  selectionRect.x = rect.x
  selectionRect.y = rect.y
  selectionRect.width = rect.width
  selectionRect.height = rect.height
}

function finishBoxSelection(state: Extract<DragState, { type: 'selection' }>): void {
  selectionRect.visible = false
  if (!state.moved) {
    if (state.mode === 'replace') selectNode(null)
    return
  }

  const selection = getMindmapSelectionRect(
    { x: state.startX, y: state.startY },
    { x: state.currentX, y: state.currentY },
  )
  const presented = useRasterGraph.value ? rasterPresented : null
  const worldSelection = getMindmapSelectionWorldRect(selection, presented?.frame.viewport ?? viewport)
  const nodes = presented ? renderNodes.value.flatMap(node => {
    const index = presented.indices.get(node.id)
    return index === undefined ? [] : [{ ...node, x: presented.frame.positions[index * 2]!, y: presented.frame.positions[index * 2 + 1]! }]
  }) : renderNodes.value
  const selectedInBox = getNodesInMindmapSelection(
    nodes,
    worldSelection,
    presented?.scene.nodeScale ?? nodeScale.value,
  )
  setSelectedNodes(combineMindmapSelection(state.baseIds, selectedInBox, state.mode))
}

function cancelPrimaryPointerDrag(): void {
  const activeDrag = drag
  if (!activeDrag) return
  if (activeDrag.type === 'node' && activeDrag.captured) {
    activeDrag.members.forEach(({ id }) => releaseNode(id))
  }
  if (activeDrag.type === 'selection') selectionRect.visible = false
  try { svgRef.value?.releasePointerCapture(activeDrag.pointerId) } catch { /* pointer may already be released */ }
  drag = null
}

function toInternalNodes(nodes: MindmapGraphNode[], links: MindmapGraphLink[], current: RuntimeMindmapNode[] = []): MindmapNode[] {
  const currentById = new Map(current.map((node) => [node.id, node]))
  const incomingParent = new Map<string, string>()
  const childrenByParent = new Map<string, string[]>()
  links.filter((link) => link.relationKind === 'parent-child').forEach((link) => {
    if (incomingParent.has(link.targetId)) return
    incomingParent.set(link.targetId, link.sourceId)
    const children = childrenByParent.get(link.sourceId) ?? []
    children.push(link.targetId)
    childrenByParent.set(link.sourceId, children)
  })
  const childIndexById = new Map<string, number>()
  childrenByParent.forEach((children) => children.sort().forEach((id, index) => childIndexById.set(id, index)))
  const positionById = new Map<string, MindmapPoint>(current.map((node) => [node.id, { x: node.x, y: node.y }]))

  return nodes.map((node, index) => {
    const previous = currentById.get(node.id)
    let seed = node.seedPosition
    if (!seed && previous) seed = { x: previous.x, y: previous.y }
    if (!seed) {
      const parentId = incomingParent.get(node.id)
      const parentPosition = parentId ? positionById.get(parentId) : undefined
      const parentSource = parentId ? nodes.find((item) => item.id === parentId) : undefined
      const parentRuntime = parentId ? currentById.get(parentId) : undefined
      if (parentPosition) {
        const parentCount = links.filter((link) => link.relationKind === 'parent-child' && link.targetId === parentId).length
        const parentHasChild = links.some((link) => link.relationKind === 'parent-child' && link.sourceId === parentId)
        const parentLevel = parentRuntime?.level ?? parentSource?.level ?? (parentCount === 0 && parentHasChild ? 0 : 1)
        seed = getMindmapChildSeed({ ...parentPosition, level: parentLevel }, childIndexById.get(node.id) ?? 0)
      }
    }
    if (!seed) {
      const angle = stableAngle(node.id, index)
      const radius = Math.max(12, Math.sqrt(index + 1) * 18)
      seed = { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
    }
    positionById.set(node.id, seed)
    const parentCount = links.filter((link) => link.relationKind === 'parent-child' && link.targetId === node.id).length
    const hasChild = links.some((link) => link.relationKind === 'parent-child' && link.sourceId === node.id)
    const level = node.level ?? (parentCount === 0 ? (hasChild ? 0 : 1) : 1)
    return {
      id: node.id,
      label: node.label,
      x: seed.x,
      y: seed.y,
      level,
      group: node.group ?? 'default',
      color: node.color,
      parentId: incomingParent.get(node.id) ?? null,
      data: { contentKind: node.contentKind, summary: node.summary },
    }
  })
}

function toInternalLinks(links: MindmapGraphLink[]): MindmapLink[] {
  return links.map((link) => ({
    id: link.id,
    source: link.sourceId,
    target: link.targetId,
    kind: link.relationKind === 'parent-child' ? 'hierarchy' : 'reference',
  }))
}

function nodeRadius(node: RuntimeMindmapNode): number { return getNodeRadius(node, nodeScale.value) }
function nodeColor(node: RuntimeMindmapNode): string { return node.color ?? props.groupColors[node.group] ?? '#8b96a6' }
function nodeFontSize(node: RuntimeMindmapNode): number {
  const base = node.level === 0 ? 13 : node.level === 1 ? 12 : 11
  return base * fontScale.value
}
function labelText(node: RuntimeMindmapNode): string {
  const original = graphNodeMap.value.get(node.id)?.label ?? node.label
  const maximum = selectedIds.value.includes(node.id) || node.id === hoveredId.value ? 32 : node.level === 0 ? 24 : 18
  const characters = Array.from(original)
  return characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : original
}
function isLabelLeft(node: RuntimeMindmapNode): boolean {
  const angle = Math.atan2(node.y, node.x)
  return Math.cos(angle) < -0.18
}

// Rendering is synchronous: each successful draw publishes its hit-test snapshot.
const rasterRenderState = { requested: 0, submitted: 0, committed: 0, busy: false, pending: false, mode: 'main', transport: 'uninitialized', lastDrawMs: 0, lastFrameAgeMs: 0 }
let rasterPaintCache: {
  nodes: RuntimeMindmapNode[]; paints: Map<MindmapNodeId, NodePaint>; links: typeof linkPaint.value
  colors: string; showLinks: boolean; scene: RasterScene; indices: Map<MindmapNodeId, number>
} | null = null
let rasterPresented: { frame: RasterFrame; scene: RasterScene; indices: Map<MindmapNodeId, number>; nodeIds: MindmapNodeId[] } | null = null
let rasterOrderCache: { indices: Map<MindmapNodeId, number>; ids: MindmapNodeId[] } | null = null
let rasterPositionBuffer: Float64Array | null = null
let rasterLabelBuffer: Uint32Array | null = null

function prepareRasterCanvas(frame: RasterFrame): HTMLCanvasElement | null {
  const canvas = rasterRef.value
  if (!canvas) return null
  const pixelWidth = Math.max(1, Math.round(frame.width * frame.ratio))
  const pixelHeight = Math.max(1, Math.round(frame.height * frame.ratio))
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }
  return canvas
}

function commitRasterFrame(frame: RasterFrame, scene: RasterScene, indices: Map<MindmapNodeId, number>): void {
  if (!canvasReady.value || !useRasterGraph.value) return
  const canvas = prepareRasterCanvas(frame)
  if (!canvas) return
  // Favor Chromium's CPU-backed 2D surface. Large animated graphs otherwise
  // accumulate expensive deferred GPU raster work despite short JS draw times.
  // No pixel readback is needed by the product rendering path.
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return
  rasterRenderState.transport = '2d'
  const startedAt = performance.now()
  drawRasterFrame(context, scene, frame)
  rasterRenderState.lastDrawMs = performance.now() - startedAt
  rasterRenderState.lastFrameAgeMs = rasterRenderState.lastDrawMs
  // Hit testing and card anchors use the coordinates actually on screen,
  // rather than the simulation's newer, not-yet-painted positions.
  rasterPositionBuffer = rasterPresented?.frame.positions ?? null
  rasterLabelBuffer = frame.labels
  if (rasterOrderCache?.indices !== indices) rasterOrderCache = { indices, ids: [...indices.keys()] }
  rasterPresented = { frame, scene, indices, nodeIds: rasterOrderCache.ids }
  focusFrame.value = frame
  rasterRenderState.committed = frame.id
  rasterSceneVersion += 1
  if (rasterPointer && !drag && !secondaryGesture.active) {
    hoveredId.value = findRasterNodeAtScreenPoint(rasterPointer)?.id ?? null
  }
  hoverPreview.refresh()
}

function drawRasterGraph(nodes: RuntimeMindmapNode[]): void {
  if (!canvasReady.value || !svgRef.value || !useRasterGraph.value) return
  rasterRenderState.requested += 1
  const css = getComputedStyle(svgRef.value)
  const colors = {
    defaultEdge: css.getPropertyValue('--relationship-edge-default').trim() || '#000000',
    accent: css.getPropertyValue('--cm-accent').trim() || '#5b7fff',
    border: css.getPropertyValue('--cm-node-border').trim() || '#d7deea',
    labelBackground: css.getPropertyValue('--cm-bg').trim() || '#fff',
    labelForeground: css.getPropertyValue('--cm-text').trim() || '#334155',
    labelSecondary: css.getPropertyValue('--cm-text-secondary').trim() || '#334155',
    fontFamily: css.fontFamily || 'sans-serif',
  }
  const colorKey = Object.values(colors).join('|')
  const paints = nodePaint.value
  const links = linkPaint.value
  if (!rasterPaintCache || rasterPaintCache.nodes !== nodes || rasterPaintCache.paints !== paints
    || rasterPaintCache.links !== links || rasterPaintCache.colors !== colorKey || rasterPaintCache.showLinks !== showLinks.value) {
    const indices = new Map(nodes.map((node, index) => [node.id, index]))
    const scene: RasterScene = {
      nodes: nodes.map(node => ({ ...paints.get(node.id)! })),
      links: showLinks.value ? links.flatMap(paint => {
        const source = indices.get(paint.link.source), target = indices.get(paint.link.target)
        return source === undefined || target === undefined ? [] : [{ ...paint, source, target, kind: paint.link.kind }]
      }) : [],
      colors,
      nodeScale: nodeScale.value,
    }
    rasterPaintCache = { nodes, paints, links, colors: colorKey, showLinks: showLinks.value, scene, indices }
  }
  const { scene, indices } = rasterPaintCache
  const positions = rasterPositionBuffer?.length === nodes.length * 2 ? rasterPositionBuffer : new Float64Array(nodes.length * 2)
  rasterPositionBuffer = null
  for (let index = 0; index < nodes.length; index += 1) {
    positions[index * 2] = nodes[index]!.x
    positions[index * 2 + 1] = nodes[index]!.y
  }
  const selectedLabels = selectLabelNodes()
  const labels = rasterLabelBuffer?.length === selectedLabels.length ? rasterLabelBuffer : new Uint32Array(selectedLabels.length)
  rasterLabelBuffer = null
  for (let index = 0; index < selectedLabels.length; index += 1) labels[index] = indices.get(selectedLabels[index]!.id)!
  const frame: RasterFrame = {
    id: rasterRenderState.requested, width: svgSize.width, height: svgSize.height,
    ratio: window.devicePixelRatio || 1, viewport: { ...viewport }, positions, labels,
    focusedIndex: graphHasKeyboardFocus.value && keyboardNode.value ? indices.get(keyboardNode.value.id) ?? -1 : -1,
  }
  rasterRenderState.submitted = frame.id
  commitRasterFrame(frame, scene, indices)
}

function handleForceFrame(nodes: RuntimeMindmapNode[]): void {
  if (!canvasReady.value) return
  if (useRasterGraph.value) {
    if (rasterDrawFrame !== null) cancelAnimationFrame(rasterDrawFrame)
    rasterDrawFrame = null
    drawRasterGraph(nodes)
  }
  else {
    rasterSceneVersion += 1
    triggerRef(simulationNodes)
  }
}
function estimateLabelWidth(text: string, fontSize: number): number {
  return Array.from(text).reduce((sum, character) => sum + (character.charCodeAt(0) > 255 ? 1 : 0.58), 0) * fontSize
}
function isNodeDim(node: RuntimeMindmapNode): boolean {
  if (selectedIds.value.includes(node.id)) return false
  const source = graphNodeMap.value.get(node.id)
  if (normalizedFilter.value) return !`${source?.label ?? node.label} ${source?.summary ?? ''}`.toLocaleLowerCase().includes(normalizedFilter.value)
  if (!focusId.value) return false
  return !relatedIds.value.has(node.id)
}
function isLinkDim(link: RenderLink): boolean {
  if (normalizedFilter.value) {
    const source = graphNodeMap.value.get(link.source)
    const target = graphNodeMap.value.get(link.target)
    return !`${source?.label ?? ''} ${source?.summary ?? ''}`.toLocaleLowerCase().includes(normalizedFilter.value)
      || !`${target?.label ?? ''} ${target?.summary ?? ''}`.toLocaleLowerCase().includes(normalizedFilter.value)
  }
  return Boolean(focusId.value) && link.source !== focusId.value && link.target !== focusId.value
}
function isLinkActive(link: RenderLink): boolean {
  return Boolean(focusId.value) && (link.source === focusId.value || link.target === focusId.value)
}

function screenPoint(event: MouseEvent | PointerEvent, camera: MindmapViewport = viewport): MindmapPoint {
  const rect = svgRef.value!.getBoundingClientRect()
  return { x: (event.clientX - rect.left - camera.x) / camera.scale, y: (event.clientY - rect.top - camera.y) / camera.scale }
}

function closeContextMenu(): void {
  contextMenu.open = false
  contextMenu.target = null
}

function openContextMenu(event: MouseEvent, target: ContextMenuTarget): void {
  if (props.isEditorOpen) return
  cancelHoverPreview()
  event.preventDefault()
  event.stopPropagation()
  contextMenu.x = event.clientX
  contextMenu.y = event.clientY
  contextMenu.target = target
  contextMenu.open = true
}

function nodeContextMenuItems(): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { id: 'node-open', label: t('mindmap.contextMenu.open') },
  ]
  if (!props.readOnly) {
    items.push(
      ...(assistantEnabled.value ? [{ id: 'ai-generate', label: t('canvas.panels.aiGenerate') }] : []),
      { id: 'node-add-child', label: t('mindmap.contextMenu.addChild') },
      { id: 'node-create-link', label: t('mindmap.contextMenu.createLink'), separatorBefore: true },
      { id: 'selection-delete', label: t('mindmap.contextMenu.deleteSelected'), danger: true, separatorBefore: true, shortcut: 'Del / Backspace' },
    )
  }
  return items
}

const canvasContextMenuItems = computed<ContextMenuItem[]>(() => {
  const items: ContextMenuItem[] = []
  if (!props.readOnly) items.push({ id: 'canvas-create-root', label: t('mindmap.contextMenu.createRoot') })
  items.push({ id: 'canvas-fit', label: t('mindmap.contextMenu.fit'), separatorBefore: items.length > 0 })
  if (selectedIds.value.length) {
    items.push({ id: 'canvas-clear-selection', label: t('mindmap.contextMenu.clearSelection') })
    if (!props.readOnly) items.push({ id: 'selection-delete', label: t('mindmap.contextMenu.deleteSelected'), danger: true, separatorBefore: true, shortcut: 'Del / Backspace' })
  }
  return items
})

const activeContextMenuItems = computed<ContextMenuItem[]>(() => {
  if (!contextMenu.target) return []
  return contextMenu.target.kind === 'node'
    ? nodeContextMenuItems()
    : canvasContextMenuItems.value
})

function handleContextMenuSelect(action: string): void {
  const target = contextMenu.target
  closeContextMenu()
  if (!target || props.isEditorOpen) return
  if (action === 'ai-generate' && assistantEnabled.value && target.kind === 'node' && !props.readOnly) {
    emit('ai-generate', selectedIds.value.includes(target.nodeId) ? [...selectedIds.value] : [target.nodeId])
    return
  }
  if (action === 'selection-delete') {
    deleteSelectedNodes()
    return
  }
  if (target.kind === 'node') {
    const node = nodeMap.value.get(target.nodeId)
    if (!node) return
    selectNode(target.nodeId)
    if (action === 'node-open') {
      emit('open-node', target.nodeId)
    } else if (action === 'node-add-child' && !props.readOnly) {
      emitAddChild(target.nodeId)
    } else if (action === 'node-create-link' && !props.readOnly) {
      pendingSourceId.value = target.nodeId
      emit('tool-change', 'create-link')
    }
    return
  }
  if (action === 'canvas-create-root' && !props.readOnly) emit('add-root', { seedPosition: target.point })
  else if (action === 'canvas-fit') fit(true)
  else if (action === 'canvas-clear-selection') selectNode(null)
}

function emitAddChild(parentId: MindmapNodeId): void {
  const parent = nodeMap.value.get(parentId)
  if (!parent || props.readOnly) return
  const siblingIndex = simulationLinks.value.filter((link) => link.kind === 'hierarchy' && link.source === parentId).length
  emit('add-child', { parentId, seedPosition: getMindmapChildSeed(parent, siblingIndex) })
}

function onCanvasContextMenu(event: MouseEvent): void {
  if ((event.target as Element)?.closest?.('.cmindmap__node')) return
  if (!svgRef.value) return
  openContextMenu(event, { kind: 'canvas', point: screenPoint(event) })
}

function onNodeContextMenu(event: MouseEvent, id: MindmapNodeId): void {
  if (props.isEditorOpen) return
  if (!selectedIds.value.includes(id)) selectNode(id)
  openContextMenu(event, { kind: 'node', nodeId: id })
}

function deleteSelectedNodes(): void {
  if (props.readOnly || props.isEditorOpen || !selectedIds.value.length) return
  cancelHoverPreview()
  const ids = [...selectedIds.value]
  closeContextMenu()
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
  if (pendingSourceId.value && ids.includes(pendingSourceId.value)) pendingSourceId.value = null
  if (hoveredId.value && ids.includes(hoveredId.value)) hoveredId.value = null
  selectNode(null)
  emit('delete-nodes', ids)
}

function onDeleteKeyDown(event: KeyboardEvent): void {
  if (isHoverPreviewKeyboardContext(event)) return
  if (event.defaultPrevented || event.isComposing || event.repeat || props.readOnly || props.isEditorOpen) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key !== 'Delete' && event.key !== 'Backspace') return
  const isEditing = (target: EventTarget | null): boolean => {
    const element = target as HTMLElement | null
    return Boolean(element?.isContentEditable || element?.closest?.('input, textarea, select, [role="textbox"], [role="dialog"], [aria-modal="true"]'))
  }
  if (isEditing(event.target) || isEditing(document.activeElement) || !selectedIds.value.length) return
  event.preventDefault()
  deleteSelectedNodes()
}

function onWorkspaceContextMenuCapture(event: MouseEvent): void {
  event.preventDefault()
  event.stopPropagation()
  if (contextMenuGuard.consume(event.button)) return
  if (secondaryGesture.active) {
    contextMenuEventSeenDuringSecondaryGesture = true
    return
  }

  const nodeElement = (event.target as Element)?.closest?.('.cmindmap__node') as SVGElement | null
  const nodeId = nodeElement?.dataset.nodeId
    ?? (useRasterGraph.value ? findRasterNodeAtScreenPoint({ x: event.clientX, y: event.clientY })?.id : undefined)
  if (nodeId) onNodeContextMenu(event, nodeId)
  else onCanvasContextMenu(event)
}

function onSecondaryPointerDownCapture(event: PointerEvent): void {
  cancelHoverPreview()
  if (event.button !== 2) return
  contextMenuGuard.reset()
  if (props.activeTool !== 'pointer' || isCircularLayout.value || !svgRef.value) return

  event.preventDefault()
  event.stopPropagation()
  primaryClickTracker.reset()
  contextMenuEventSeenDuringSecondaryGesture = false

  const nodeElement = (event.target as Element)?.closest?.('.cmindmap__node') as SVGElement | null
  const nodeId = nodeElement?.dataset.nodeId
    ?? (useRasterGraph.value ? findRasterNodeAtScreenPoint({ x: event.clientX, y: event.clientY })?.id : undefined)
  const target: ContextMenuTarget = nodeId
    ? { kind: 'node', nodeId }
    : { kind: 'canvas', point: screenPoint(event) }

  secondaryPointerId = event.pointerId
  secondaryGesture.begin(
    { x: event.clientX, y: event.clientY },
    { x: viewport.x, y: viewport.y },
    target,
  )
  closeContextMenu()
}

function onRasterPointerDownCapture(event: PointerEvent): void {
  if (!useRasterGraph.value || event.button !== 0) return
  const node = findRasterNodeAtScreenPoint({ x: event.clientX, y: event.clientY })
  if (!node) return
  event.preventDefault()
  event.stopPropagation()
  onNodePointerDown(event, node.id)
}

function onPointerDownCapture(event: PointerEvent): void {
  onRasterPointerDownCapture(event)
  onSecondaryPointerDownCapture(event)
}

function onSecondaryPointerMove(event: PointerEvent): void {
  if (!secondaryGesture.active || event.pointerId !== secondaryPointerId) return
  event.preventDefault()
  if ((event.buttons & 2) === 0) {
    cancelSecondaryPointerGesture()
    return
  }

  const position = secondaryGesture.move({ x: event.clientX, y: event.clientY })
  if (!position) return
  viewport.x = position.x
  viewport.y = position.y
}

function onSecondaryPointerUp(event: PointerEvent): void {
  if (!secondaryGesture.active || event.pointerId !== secondaryPointerId || event.button !== 2) return
  event.preventDefault()
  const position = secondaryGesture.move({ x: event.clientX, y: event.clientY })
  if (position) {
    viewport.x = position.x
    viewport.y = position.y
  }

  const completed = secondaryGesture.finish()
  secondaryPointerId = null
  if (!completed) return
  if (!contextMenuEventSeenDuringSecondaryGesture) contextMenuGuard.markSecondaryGestureHandled()
  contextMenuEventSeenDuringSecondaryGesture = false
  if (completed.dragging || !svgRef.value?.contains(event.target as Node)) return

  if (completed.target.kind === 'node') {
    onNodeContextMenu(event, completed.target.nodeId)
  } else {
    openContextMenu(event, { kind: 'canvas', point: screenPoint(event) })
  }
}

function cancelSecondaryPointerGesture(): void {
  secondaryGesture.cancel()
  secondaryPointerId = null
  contextMenuEventSeenDuringSecondaryGesture = false
  contextMenuGuard.reset()
}

function onWindowBlur(): void {
  rasterPointer = null
  cancelHoverPreview({ forgetPointer: true })
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
}

function onNodePointerDown(event: PointerEvent, id: MindmapNodeId): void {
  cancelHoverPreview()
  if (event.button !== 0) return
  const node = nodeMap.value.get(id)
  if (!node) return
  if (props.activeTool === 'create-node') {
    if (props.readOnly) return
    selectNode(id)
    emitAddChild(id)
    return
  }
  if (props.activeTool === 'create-link') {
    selectNode(id)
    if (!pendingSourceId.value) {
      pendingSourceId.value = id
      return
    }
    const sourceId = pendingSourceId.value
    pendingSourceId.value = null
    if (sourceId === id || props.readOnly) return
    emit('create-relation', {
      sourceId,
      targetId: id,
      relationKind: props.relationKind,
    })
    return
  }

  const clickAt = Number.isFinite(event.timeStamp) ? event.timeStamp : performance.now()
  primaryClickTracker.record(id, clickAt)
  const hasSelectionModifier = event.ctrlKey || event.metaKey || event.shiftKey
  if (props.activeTool === 'pointer' && !hasSelectionModifier && primaryClickTracker.isDouble(id)) {
    primaryClickTracker.reset()
    selectNode(id)
    event.preventDefault()
    emit('open-node', id)
    return
  }
  if (event.ctrlKey || event.metaKey) {
    selectNodeWithModifiers(id, event)
    primaryClickTracker.reset()
    return
  }
  if (event.shiftKey) {
    selectNodeWithModifiers(id, event)
    primaryClickTracker.reset()
  } else selectNode(id)
  if (props.readOnly || isCircularLayout.value) return
  const svg = svgRef.value
  if (!svg) return
  const camera = { ...(useRasterGraph.value ? rasterPresented?.frame.viewport ?? viewport : viewport) }
  const point = screenPoint(event, camera)
  const memberIds = selectedIds.value.includes(id) ? selectedIds.value : [id]
  const members = memberIds.flatMap((memberId) => {
    const member = nodeMap.value.get(memberId)
    if (!member) return []
    const index = useRasterGraph.value ? rasterPresented?.indices.get(memberId) : undefined
    return [{ id: memberId,
      originX: index === undefined ? member.x : rasterPresented!.frame.positions[index * 2]!,
      originY: index === undefined ? member.y : rasterPresented!.frame.positions[index * 2 + 1]!,
    }]
  })
  drag = { type: 'node', pointerId: event.pointerId, id, startX: point.x, startY: point.y, camera, members, moved: false, captured: false }
  svg.setPointerCapture(event.pointerId)
}

function onBackgroundPointerDown(event: PointerEvent): void {
  cancelHoverPreview()
  if (event.button !== 0 || !svgRef.value || event.target !== svgRef.value) return
  svgRef.value.focus({ preventScroll: true })
  primaryClickTracker.reset()
  if (props.activeTool === 'create-node') {
    if (props.readOnly || (event.target as Element).closest('.cmindmap__node')) return
    selectNode(null)
    emit('add-root', { seedPosition: screenPoint(event) })
    return
  }
  if (props.activeTool === 'create-link') {
    pendingSourceId.value = null
    selectNode(null)
    return
  }
  const start = pointerScreenPoint(event)
  drag = {
    type: 'selection', pointerId: event.pointerId,
    startX: start.x,
    startY: start.y,
    currentX: start.x,
    currentY: start.y,
    moved: false,
    mode: event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'add' : 'replace',
    baseIds: [...selectedIds.value],
  }
  event.preventDefault()
  updateSelectionRect({ x: drag.startX, y: drag.startY }, { x: drag.currentX, y: drag.currentY })
  svgRef.value.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  handleHoverPointerMove(event)
  if (!drag || drag.pointerId !== event.pointerId) return
  if (drag.type === 'node') {
    const point = screenPoint(event, drag.camera)
    const dx = point.x - drag.startX
    const dy = point.y - drag.startY
    if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > 2) {
      drag.moved = true
      primaryClickTracker.reset()
      if (!drag.captured) {
        drag.captured = true
        svgRef.value?.setPointerCapture(event.pointerId)
      }
    }
    if (!drag.captured) return
    movePinnedNodes(drag.members.map(({ id, originX, originY }) => ({ id, x: originX + dx, y: originY + dy })))
    return
  }
  const point = pointerScreenPoint(event)
  drag.currentX = point.x
  drag.currentY = point.y
  if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > 4) {
    drag.moved = true
    selectionRect.visible = true
    updateSelectionRect({ x: drag.startX, y: drag.startY }, point)
  }
}

function onPointerUp(event: PointerEvent): void {
  if (!drag || drag.pointerId !== event.pointerId) return
  const activeDrag = drag
  if (activeDrag.type === 'node') {
    if (activeDrag.captured) activeDrag.members.forEach(({ id }) => releaseNode(id))
    try { svgRef.value?.releasePointerCapture(event.pointerId) } catch { /* pointer may already be released */ }
  } else {
    const point = pointerScreenPoint(event)
    activeDrag.currentX = point.x
    activeDrag.currentY = point.y
    if (Math.hypot(point.x - activeDrag.startX, point.y - activeDrag.startY) > 4) {
      activeDrag.moved = true
      selectionRect.visible = true
      updateSelectionRect({ x: activeDrag.startX, y: activeDrag.startY }, point)
    }
    finishBoxSelection(activeDrag)
    try { svgRef.value?.releasePointerCapture(event.pointerId) } catch { /* pointer may already be released */ }
  }
  drag = null
}

function onPointerCancel(event: PointerEvent): void {
  cancelHoverPreview({ forgetPointer: true })
  if (!drag || drag.pointerId !== event.pointerId) return
  cancelPrimaryPointerDrag()
}

function handleHoverPointerLeave(): void {
  rasterPointer = null
  hoveredId.value = null
  hoverPreview.leaveStage()
}

function handleAssetDragOver(event: DragEvent): void {
  cancelHoverPreview()
  const transfer = event.dataTransfer
  if (!transfer || !Array.from(transfer.types).includes('application/x-constella-asset')) return
  event.preventDefault()
  transfer.dropEffect = props.readOnly ? 'none' : 'copy'
}

function handleAssetDrop(event: DragEvent): void {
  if (props.readOnly) return
  const rawAsset = event.dataTransfer?.getData('application/x-constella-asset')
  if (!rawAsset) return
  try {
    const asset = JSON.parse(rawAsset) as DroppedAsset
    if (!asset.id || !asset.url || !(asset.type === 'image' || asset.type.toLowerCase().startsWith('image/'))) return
    const rect = svgRef.value?.getBoundingClientRect()
    if (!rect) return
    const seedPosition = {
      x: (event.clientX - rect.left - viewport.x) / viewport.scale,
      y: (event.clientY - rect.top - viewport.y) / viewport.scale,
    }
    emit('asset-drop', { asset, seedPosition })
  } catch (error) {
    console.error('[Mindmap] Failed to parse dropped asset:', error)
  }
}

function onWheel(event: WheelEvent): void {
  const svg = svgRef.value
  if (!svg) return
  hoverPreview.wheel({ x: event.clientX, y: event.clientY })
  const rect = svg.getBoundingClientRect()
  zoomAt(event.clientX - rect.left, event.clientY - rect.top, clamp(viewport.scale * Math.exp(-event.deltaY * 0.0012), 0.18, 2.4))
}
function zoomAt(mouseX: number, mouseY: number, nextScale: number): void {
  const previous = viewport.scale
  viewport.x = mouseX - (mouseX - viewport.x) * (nextScale / previous)
  viewport.y = mouseY - (mouseY - viewport.y) * (nextScale / previous)
  viewport.scale = nextScale
}
function zoomBy(factor: number): void {
  cancelHoverPreview()
  const svg = svgRef.value
  if (!svg) return
  zoomAt(svg.clientWidth / 2, svg.clientHeight / 2, clamp(viewport.scale * factor, 0.18, 2.4))
}

function fit(animate = false): void {
  cancelHoverPreview()
  const svg = svgRef.value
  if (!svg || svg.clientWidth <= 0 || svg.clientHeight <= 0) return
  if (renderNodes.value.length === 0) {
    if (fitAnimationFrame !== null) cancelAnimationFrame(fitAnimationFrame)
    fitAnimationFrame = null
    Object.assign(viewport, { x: svg.clientWidth / 2, y: svg.clientHeight / 2, scale: 1 })
    return
  }
  const margin = 85
  const minX = Math.min(...renderNodes.value.map((node) => node.x - nodeRadius(node))) - margin
  const maxX = Math.max(...renderNodes.value.map((node) => node.x + nodeRadius(node))) + margin
  const minY = Math.min(...renderNodes.value.map((node) => node.y - nodeRadius(node))) - margin
  const maxY = Math.max(...renderNodes.value.map((node) => node.y + nodeRadius(node))) + margin
  const width = Math.max(1, maxX - minX)
  const height = Math.max(1, maxY - minY)
  const scale = clamp(Math.min((svg.clientWidth - 60) / width, (svg.clientHeight - 60) / height), 0.18, 1.2)
  const target = {
    scale,
    x: (svg.clientWidth - width * scale) / 2 - minX * scale,
    y: (svg.clientHeight - height * scale) / 2 - minY * scale,
  }
  if (!animate || prefersReducedMotion()) { Object.assign(viewport, target); return }
  animateViewport(target)
}

function animateViewport(target: MindmapViewport): void {
  if (fitAnimationFrame !== null) cancelAnimationFrame(fitAnimationFrame)
  const start = { ...viewport }
  const startedAt = performance.now()
  const tick = (time: number) => {
    const progress = Math.min(1, (time - startedAt) / 260)
    const eased = 1 - Math.pow(1 - progress, 3)
    Object.assign(viewport, {
      x: start.x + (target.x - start.x) * eased,
      y: start.y + (target.y - start.y) * eased,
      scale: start.scale + (target.scale - start.scale) * eased,
    })
    if (progress < 1) fitAnimationFrame = requestAnimationFrame(tick)
    else fitAnimationFrame = null
  }
  fitAnimationFrame = requestAnimationFrame(tick)
}

function applyCircularLayoutTargets(): void {
  const scale = Math.max(0.01, viewport.scale)
  const width = svgSize.width / scale
  const height = svgSize.height / scale
  const center = { x: (svgSize.width / 2 - viewport.x) / scale, y: (svgSize.height / 2 - viewport.y) / scale }
  const positions = layoutMindmapCircular(simulationNodes.value, simulationLinks.value, {
    width,
    height,
    center,
    anchorId: selectedId.value,
    measureNode: (node) => {
      const runtimeNode = node as RuntimeMindmapNode
      return nodeRadius(runtimeNode) + estimateLabelWidth(labelText(runtimeNode), nodeFontSize(runtimeNode)) + 18
    },
  })
  // The ring spring moves nodes smoothly while a lower ordinary-force alpha
  // keeps the rest of the graph from delaying the requested arrangement.
  setLayoutTargets(positions, 0.03, 0.25)
}

function enterCircularLayout(): void {
  if (isCircularLayout.value) return
  isCircularLayout.value = true
  play()
  nextTick(applyCircularLayoutTargets)
}
function leaveCircularLayout(): void {
  if (!isCircularLayout.value) return
  isCircularLayout.value = false
  setLayoutTargets(null)
  if (props.viewSettings.physics) {
    play()
    reheat(0.7)
  } else {
    pause()
  }
}

function clamp(value: number, minimum: number, maximum: number): number { return Math.max(minimum, Math.min(maximum, value)) }
function stableAngle(id: string, index: number): number {
  let hash = index * 31
  for (let i = 0; i < id.length; i += 1) hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0
  return (Math.abs(hash) % 360) * Math.PI / 180
}
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}
function updateSvgSize(): void {
  if (!svgRef.value) return
  rasterSceneVersion += 1
  svgSize.width = svgRef.value.clientWidth
  svgSize.height = svgRef.value.clientHeight
}

function scheduleRasterDraw(): void {
  if (canvasReady.value && useRasterGraph.value && rasterDrawFrame === null) {
    rasterDrawFrame = requestAnimationFrame(() => {
      rasterDrawFrame = null
      drawRasterGraph(simulationNodes.value)
    })
  }
}

watch(useRasterGraph, enabled => {
  focusFrame.value = null
  if (!enabled) {
    rasterPresented = null
    rasterOrderCache = null
    rasterPaintCache = null
    rasterPositionBuffer = null
    rasterLabelBuffer = null
  }
})

onUpdated(scheduleRasterDraw)

onMounted(() => {
  window.addEventListener('keydown', onDeleteKeyDown)
  window.addEventListener('keydown', handleHoverKeyDown, true)
  window.addEventListener('pointermove', onSecondaryPointerMove, true)
  window.addEventListener('pointerup', onSecondaryPointerUp, true)
  window.addEventListener('pointercancel', cancelSecondaryPointerGesture, true)
  window.addEventListener('blur', onWindowBlur)
  document.addEventListener('visibilitychange', handleHoverVisibilityChange)
  hoverPointerMedia?.addEventListener?.('change', handleHoverPointerMediaChange)
  themeObserver = new MutationObserver(scheduleRasterDraw)
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  updateSvgSize()
  nextTick(() => {
    updateSvgSize()
    canvasReady.value = true
    fit()
    drawRasterGraph(simulationNodes.value)
    if (props.activeTool === 'create-link') enterCircularLayout()
    else if (props.viewSettings.physics) reheat(0.48)
    else pause()
  })
  if (svgRef.value) {
    resizeObserver = new ResizeObserver(() => {
      updateSvgSize()
      if (isCircularLayout.value) applyCircularLayoutTargets()
      else fit()
    })
    resizeObserver.observe(svgRef.value)
  }
})
onBeforeUnmount(() => {
  canvasReady.value = false
  rasterPresented = null
  rasterOrderCache = null
  rasterPaintCache = null
  rasterPositionBuffer = null
  rasterLabelBuffer = null
  hoverPreviewDisposed = true
  hoverPreview.dispose()
  closeContextMenu()
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
  contextMenuGuard.reset()
  window.removeEventListener('keydown', onDeleteKeyDown)
  window.removeEventListener('keydown', handleHoverKeyDown, true)
  window.removeEventListener('pointermove', onSecondaryPointerMove, true)
  window.removeEventListener('pointerup', onSecondaryPointerUp, true)
  window.removeEventListener('pointercancel', cancelSecondaryPointerGesture, true)
  window.removeEventListener('blur', onWindowBlur)
  document.removeEventListener('visibilitychange', handleHoverVisibilityChange)
  hoverPointerMedia?.removeEventListener?.('change', handleHoverPointerMediaChange)
  resizeObserver?.disconnect()
  themeObserver?.disconnect()
  if (fitAnimationFrame !== null) cancelAnimationFrame(fitAnimationFrame)
  if (rasterDrawFrame !== null) cancelAnimationFrame(rasterDrawFrame)
})

defineExpose({
  cancelHoverPreview,
  dismissHoverPreview,
  setHoverPreviewCardActive,
  fit,
  focusNode: (id: MindmapNodeId) => {
    const node = renderNodeMap.value.get(id)
    if (!node || !svgRef.value) return
    viewport.x = svgRef.value.clientWidth * 0.48 - node.x * viewport.scale
    viewport.y = svgRef.value.clientHeight * 0.48 - node.y * viewport.scale
    selectNode(id)
  },
  getRasterRenderState: () => ({ ...rasterRenderState }),
  getRenderedNodePosition: (id: MindmapNodeId) => {
    const index = rasterPresented?.indices.get(id)
    return index === undefined ? null : {
      x: rasterPresented!.frame.positions[index * 2], y: rasterPresented!.frame.positions[index * 2 + 1],
      viewport: { ...rasterPresented!.frame.viewport }, frameId: rasterPresented!.frame.id,
    }
  },
  getNodePosition: (id: MindmapNodeId) => {
    const node = nodeMap.value.get(id)
    return node ? { x: node.x, y: node.y } : null
  },
  zoomIn: () => zoomBy(1.18),
  zoomOut: () => zoomBy(1 / 1.18),
})
</script>

<template>
  <section class="cmindmap" :class="{ 'is-circular-layout': isCircularLayout }" :aria-label="t('mindmap.canvasLabel')">
    <canvas ref="rasterRef" class="cmindmap__raster" :class="{ 'is-active': useRasterGraph }" aria-hidden="true" />
    <svg
      ref="svgRef"
      class="cmindmap__svg"
      :tabindex="useRasterGraph ? 0 : -1"
      :role="useRasterGraph ? 'listbox' : undefined"
      :aria-label="useRasterGraph ? t('mindmap.keyboardGraph') : undefined"
      :aria-activedescendant="useRasterGraph && keyboardNode ? keyboardOptionId : undefined"
      :aria-multiselectable="useRasterGraph ? true : undefined"
      :class="{ 'is-rasterized': useRasterGraph, 'is-create-node': activeTool === 'create-node', 'is-create-link': activeTool === 'create-link' }"
      @pointerdown.capture="onPointerDownCapture"
      @pointerdown="onBackgroundPointerDown"
      @pointermove="onPointerMove"
      @pointerleave="handleHoverPointerLeave"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @wheel.prevent="onWheel"
      @contextmenu.capture="onWorkspaceContextMenuCapture"
      @dragover="handleAssetDragOver"
      @drop.prevent.stop="handleAssetDrop"
      @focus="onGraphFocus"
      @blur="graphHasKeyboardFocus = false"
      @keydown="onGraphKeyDown"
    >
      <g
        v-if="useRasterGraph && keyboardNode"
        :id="keyboardOptionId"
        role="option"
        :aria-label="graphNodeMap.get(keyboardNode.id)?.label ?? keyboardNode.label"
        :aria-selected="selectedIds.includes(keyboardNode.id)"
        :aria-posinset="keyboardNodeIndex + 1"
        :aria-setsize="renderNodes.length"
      />
      <defs>
        <marker id="cmindmap-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
        </marker>
      </defs>
      <g :transform="viewportTransform">
        <g v-if="showLinks && !useRasterGraph" class="cmindmap__links">
          <line
            v-for="link in renderLinks"
            :key="link.id"
            class="cmindmap__link"
            :class="{
              'is-reference': link.kind === 'reference',
              'is-active': isLinkActive(link),
              'is-dim': isLinkDim(link),
              'is-pending': pendingSourceId === link.source || pendingSourceId === link.target,
            }"
            :style="{ strokeWidth: `${linkWidth * (isLinkActive(link) ? 1.4 : 1)}px`, markerEnd: link.kind === 'hierarchy' ? 'url(#cmindmap-arrow)' : undefined }"
            :data-link-id="link.id"
            :x1="link.x1" :y1="link.y1" :x2="link.x2" :y2="link.y2"
          />
        </g>
        <g v-if="!useRasterGraph" class="cmindmap__nodes">
          <g
            v-for="node in renderNodes"
            :key="node.id"
            class="cmindmap__node"
            :class="{
              'is-selected': selectedIds.includes(node.id),
              'is-related': relatedIds.has(node.id) && node.id !== focusId,
              'is-hovered': node.id === hoveredId,
              'is-pending': node.id === pendingSourceId,
              'is-dim': isNodeDim(node),
              'is-root': node.level === 0,
              'is-clickable': activeTool !== 'pointer',
            }"
            :transform="`translate(${node.x} ${node.y})`"
            :data-node-id="node.id"
            role="button"
            tabindex="0"
            :aria-label="`${t('mindmap.selectNode')} ${graphNodeMap.get(node.id)?.label ?? node.label}`"
            :aria-pressed="selectedIds.includes(node.id)"
            @pointerenter="hoveredId = node.id"
            @pointerleave="hoveredId = null"
            @pointerdown.stop="onNodePointerDown($event, node.id)"
            @contextmenu.stop="onNodeContextMenu($event, node.id)"
            @keydown.enter.prevent="selectNode(node.id)"
            @keydown.space.prevent="selectNode(node.id)"
          >
            <circle class="cmindmap__node-core" :r="nodeRadius(node)" :fill="nodeColor(node)" />
            <circle class="cmindmap__node-hit" :r="Math.max(16, nodeRadius(node) + 9)" />
          </g>
        </g>
        <g v-if="showLabels && !useRasterGraph" class="cmindmap__labels" aria-hidden="true">
          <text
            v-for="node in labelNodes"
            :key="node.id"
            :class="{ 'is-selected': selectedIds.includes(node.id), 'is-related': relatedIds.has(node.id), 'is-dim': isNodeDim(node), 'is-root': node.level === 0 }"
            :transform="`translate(${node.x} ${node.y})`"
            :x="isLabelLeft(node) ? -(nodeRadius(node) + 9) : nodeRadius(node) + 9"
            :text-anchor="isLabelLeft(node) ? 'end' : 'start'"
            y="4"
            :font-size="nodeFontSize(node)"
            :data-node-id="node.id"
          >{{ labelText(node) }}</text>
        </g>
      </g>
      <g
        v-for="marker in remoteFocusMarkers"
        :key="`remote-focus-${marker.nodeId}`"
        class="cmindmap__remote-focus"
        :data-remote-focus-node-id="marker.nodeId"
        :aria-label="marker.label"
      >
        <circle class="cmindmap__remote-focus-ring" :cx="marker.centerX" :cy="marker.centerY" :r="marker.radius" :stroke="marker.color" />
        <g :transform="`translate(${marker.tagX} ${marker.tagY})`">
          <rect class="cmindmap__remote-focus-tag" :width="marker.labelWidth" height="22" rx="4" :fill="marker.color" />
          <text class="cmindmap__remote-focus-text" :x="marker.labelWidth / 2" y="11" text-anchor="middle">{{ marker.label }}</text>
        </g>
      </g>
      <rect
        v-if="selectionRect.visible"
        class="cmindmap__selection-box"
        :x="selectionRect.x"
        :y="selectionRect.y"
        :width="selectionRect.width"
        :height="selectionRect.height"
      />
    </svg>

    <div v-if="pendingSourceId" class="cmindmap__pending-tip">{{ t('mindmap.chooseRelationTarget') }}</div>
    <div v-if="nodes.length === 0" class="cmindmap__empty" role="img" :aria-label="t('mindmap.empty')">
      <svg class="cmindmap__empty-symbol" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
        <path d="M9 29 18 11 29 34 40 17" />
        <circle cx="9" cy="29" r="2.75" />
        <circle cx="18" cy="11" r="2.75" />
        <circle cx="29" cy="34" r="3.25" />
        <circle cx="40" cy="17" r="2.75" />
      </svg>
    </div>
    <ContextMenu
      :open="contextMenu.open"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="activeContextMenuItems"
      @select="handleContextMenuSelect"
      @dismiss="closeContextMenu"
    />
  </section>
</template>

<style scoped src="./mindmap.css"></style>
