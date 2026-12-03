<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ContextMenu, { type ContextMenuItem } from '@/components/base/ContextMenu.vue'
import {
  createCanvasContextMenuGuard,
  createCanvasPrimaryClickTracker,
  createCanvasSecondaryGesture,
} from '@/utils/canvasSecondaryGesture'
import { getNodeRadius, getRelationLineEndpoints } from './geometry'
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
  nodes: MindmapGraphNode[]
  links: MindmapGraphLink[]
  activeTool: MindmapTool
  relationKind: MindmapRelationKind
  initialSettings?: Partial<ForceSettings>
  groupColors?: Record<string, string>
  viewSettings: MindmapViewSettings
  readOnly?: boolean
  isEditorOpen?: boolean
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

type DragState =
  | { type: 'node'; pointerId: number; id: MindmapNodeId; startX: number; startY: number; members: Array<{ id: MindmapNodeId; originX: number; originY: number }>; moved: boolean; captured: boolean }
  | { type: 'selection'; pointerId: number; startX: number; startY: number; currentX: number; currentY: number; moved: boolean; mode: 'replace' | 'add' | 'toggle'; baseIds: MindmapNodeId[] }

type ContextMenuTarget = { kind: 'node'; nodeId: MindmapNodeId } | { kind: 'canvas'; point: MindmapPoint }

const props = withDefaults(defineProps<Props>(), {
  initialSettings: () => ({}),
  groupColors: () => ({}),
  viewSettings: createDefaultMindmapViewSettings,
  readOnly: false,
  isEditorOpen: false,
})

const emit = defineEmits<{
  (event: 'tool-change', tool: MindmapTool): void
  (event: 'relation-kind-change', kind: MindmapRelationKind): void
  (event: 'select', ids: MindmapNodeId[]): void
  (event: 'open-node', id: MindmapNodeId): void
  (event: 'add-root', payload: { seedPosition: MindmapPoint }): void
  (event: 'add-child', payload: { parentId: MindmapNodeId; seedPosition: MindmapPoint }): void
  (event: 'create-relation', payload: MindmapCreateRelationPayload): void
  (event: 'delete-nodes', ids: MindmapNodeId[]): void
  (event: 'asset-drop', payload: { asset: DroppedAsset; seedPosition: MindmapPoint }): void
  (event: 'viewport-change', viewport: MindmapViewport): void
}>()

const { t } = useI18n({ useScope: 'global' })
const svgRef = ref<SVGSVGElement | null>(null)
const selectedId = ref<MindmapNodeId | null>(null)
const selectedIds = ref<MindmapNodeId[]>([])
const hoveredId = ref<MindmapNodeId | null>(null)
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
let secondaryPointerId: number | null = null
let contextMenuEventSeenDuringSecondaryGesture = false
let drag: DragState | null = null
let resizeObserver: ResizeObserver | null = null
let fitAnimationFrame: number | null = null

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
  pinNode,
  movePinnedNode,
  releaseNode,
} = useForceMindmap(initialNodes, internalLinks.value, initialForceSettings)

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

const renderNodes = computed<RuntimeMindmapNode[]>(() => simulationNodes.value)
const renderNodeMap = computed(() => new Map(renderNodes.value.map((node) => [node.id, node])))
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

const labelNodes = computed<RuntimeMindmapNode[]>(() => {
  if (!showLabels.value) return []
  const scale = Math.max(0.01, viewport.scale)
  const buffer = 140 / scale
  const visible = {
    left: -viewport.x / scale - buffer,
    right: (svgSize.width - viewport.x) / scale + buffer,
    top: -viewport.y / scale - buffer,
    bottom: (svgSize.height - viewport.y) / scale + buffer,
  }
  const candidates = renderNodes.value.filter((node) => {
    if (node.x < visible.left || node.x > visible.right || node.y < visible.top || node.y > visible.bottom) return false
    const source = graphNodeMap.value.get(node.id)
    const matchesFilter = normalizedFilter.value
      ? `${source?.label ?? node.label} ${source?.summary ?? ''}`.toLocaleLowerCase().includes(normalizedFilter.value)
      : true
    if (normalizedFilter.value) return matchesFilter
    if (selectedIds.value.includes(node.id) || relatedIds.value.has(node.id) || node.level === 0) return true
    if (scale < 0.34) return false
    if (scale < 0.62) return node.level <= 1
    return true
  })
  const priority = (node: RuntimeMindmapNode): number => {
    if (selectedIds.value.includes(node.id)) return 0
    if (node.id === hoveredId.value) return 1
    if (node.level === 0) return 2
    if (normalizedFilter.value) return 3
    if (relatedIds.value.has(node.id)) return 4
    if (node.level === 1) return 5
    return 6
  }
  candidates.sort((a, b) => priority(a) - priority(b)
    || (nodeDegrees.value.get(b.id) ?? 0) - (nodeDegrees.value.get(a.id) ?? 0)
    || a.id.localeCompare(b.id),
  )

  const cellSize = 160
  const grid = new Map<string, LabelRect[]>()
  const accepted: RuntimeMindmapNode[] = []
  const cellKey = (x: number, y: number) => `${x},${y}`
  candidates.forEach((node) => {
    const fontSize = nodeFontSize(node)
    const text = labelText(node)
    const width = estimateLabelWidth(text, fontSize)
    const leftward = isLabelLeft(node)
    const offset = nodeRadius(node) + 10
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
    const occupied: LabelRect[] = []
    for (let x = minCellX; x <= maxCellX; x += 1) {
      for (let y = minCellY; y <= maxCellY; y += 1) occupied.push(...(grid.get(cellKey(x, y)) ?? []))
    }
    const overlaps = occupied.some((other) => !(rect.right < other.left || rect.left > other.right
      || rect.bottom < other.top || rect.top > other.bottom))
    if (overlaps) return
    accepted.push(node)
    for (let x = minCellX; x <= maxCellX; x += 1) {
      for (let y = minCellY; y <= maxCellY; y += 1) {
        const key = cellKey(x, y)
        const bucket = grid.get(key) ?? []
        bucket.push(rect)
        grid.set(key, bucket)
      }
    }
  })
  return accepted
})

watch(() => [props.nodes, props.links] as const, ([nodes, links]) => {
  setData(toInternalNodes(nodes, links, simulationNodes.value), toInternalLinks(links))
  if (isCircularLayout.value) nextTick(applyCircularLayoutTargets)
}, { deep: true })
watch(() => props.nodes.map((node) => node.id), ids => {
  const available = new Set(ids)
  const next = selectedIds.value.filter((id) => available.has(id))
  if (next.length !== selectedIds.value.length) setSelectedNodes(next)
})
watch(() => props.activeTool, (next, previous) => {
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
  closeContextMenu()
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
})
watch(viewport, value => {
  emit('viewport-change', { ...value })
  if (isCircularLayout.value) applyCircularLayoutTargets()
}, { deep: true })
watch(() => [props.viewSettings.nodeScale, props.viewSettings.fontScale] as const, () => {
  if (isCircularLayout.value) applyCircularLayoutTargets()
})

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
  const worldSelection = getMindmapSelectionWorldRect(selection, viewport)
  const selectedInBox = getNodesInMindmapSelection(
    renderNodes.value,
    worldSelection,
    nodeScale.value,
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

function screenPoint(event: MouseEvent | PointerEvent): MindmapPoint {
  const rect = svgRef.value!.getBoundingClientRect()
  return { x: (event.clientX - rect.left - viewport.x) / viewport.scale, y: (event.clientY - rect.top - viewport.y) / viewport.scale }
}

function closeContextMenu(): void {
  contextMenu.open = false
  contextMenu.target = null
}

function openContextMenu(event: MouseEvent, target: ContextMenuTarget): void {
  if (props.isEditorOpen) return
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
  if (nodeId) onNodeContextMenu(event, nodeId)
  else onCanvasContextMenu(event)
}

function onSecondaryPointerDownCapture(event: PointerEvent): void {
  if (event.button !== 2) return
  contextMenuGuard.reset()
  if (props.activeTool !== 'pointer' || isCircularLayout.value || !svgRef.value) return

  event.preventDefault()
  event.stopPropagation()
  primaryClickTracker.reset()
  contextMenuEventSeenDuringSecondaryGesture = false

  const nodeElement = (event.target as Element)?.closest?.('.cmindmap__node') as SVGElement | null
  const nodeId = nodeElement?.dataset.nodeId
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
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
}

function onNodePointerDown(event: PointerEvent, id: MindmapNodeId): void {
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
  const point = screenPoint(event)
  const memberIds = selectedIds.value.includes(id) ? selectedIds.value : [id]
  const members = memberIds.flatMap((memberId) => {
    const member = nodeMap.value.get(memberId)
    return member ? [{ id: memberId, originX: member.x, originY: member.y }] : []
  })
  drag = { type: 'node', pointerId: event.pointerId, id, startX: point.x, startY: point.y, members, moved: false, captured: false }
  svg.setPointerCapture(event.pointerId)
}

function onBackgroundPointerDown(event: PointerEvent): void {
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
  if (!drag || drag.pointerId !== event.pointerId) return
  if (drag.type === 'node') {
    const point = screenPoint(event)
    const dx = point.x - drag.startX
    const dy = point.y - drag.startY
    if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > 2) {
      drag.moved = true
      primaryClickTracker.reset()
      if (!drag.captured) {
        drag.captured = true
        drag.members.forEach(({ id, originX, originY }) => pinNode(id, originX, originY))
        svgRef.value?.setPointerCapture(event.pointerId)
      }
    }
    if (!drag.captured) return
    drag.members.forEach(({ id, originX, originY }) => movePinnedNode(id, originX + dx, originY + dy))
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
  if (!drag || drag.pointerId !== event.pointerId) return
  cancelPrimaryPointerDrag()
}

function handleAssetDragOver(event: DragEvent): void {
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
  const svg = svgRef.value
  if (!svg) return
  zoomAt(svg.clientWidth / 2, svg.clientHeight / 2, clamp(viewport.scale * factor, 0.18, 2.4))
}

function fit(animate = false): void {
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
  svgSize.width = svgRef.value.clientWidth
  svgSize.height = svgRef.value.clientHeight
}

onMounted(() => {
  window.addEventListener('keydown', onDeleteKeyDown)
  window.addEventListener('pointermove', onSecondaryPointerMove, true)
  window.addEventListener('pointerup', onSecondaryPointerUp, true)
  window.addEventListener('pointercancel', cancelSecondaryPointerGesture, true)
  window.addEventListener('blur', onWindowBlur)
  updateSvgSize()
  nextTick(() => {
    updateSvgSize()
    fit()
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
  closeContextMenu()
  primaryClickTracker.reset()
  cancelPrimaryPointerDrag()
  cancelSecondaryPointerGesture()
  contextMenuGuard.reset()
  window.removeEventListener('keydown', onDeleteKeyDown)
  window.removeEventListener('pointermove', onSecondaryPointerMove, true)
  window.removeEventListener('pointerup', onSecondaryPointerUp, true)
  window.removeEventListener('pointercancel', cancelSecondaryPointerGesture, true)
  window.removeEventListener('blur', onWindowBlur)
  resizeObserver?.disconnect()
  if (fitAnimationFrame !== null) cancelAnimationFrame(fitAnimationFrame)
})

defineExpose({
  fit,
  focusNode: (id: MindmapNodeId) => {
    const node = renderNodeMap.value.get(id)
    if (!node || !svgRef.value) return
    viewport.x = svgRef.value.clientWidth * 0.48 - node.x * viewport.scale
    viewport.y = svgRef.value.clientHeight * 0.48 - node.y * viewport.scale
    selectNode(id)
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
    <svg
      ref="svgRef"
      class="cmindmap__svg"
      tabindex="-1"
      :class="{ 'is-create-node': activeTool === 'create-node', 'is-create-link': activeTool === 'create-link' }"
      @pointerdown.capture="onSecondaryPointerDownCapture"
      @pointerdown="onBackgroundPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @wheel.prevent="onWheel"
      @contextmenu.capture="onWorkspaceContextMenuCapture"
      @dragover="handleAssetDragOver"
      @drop.prevent.stop="handleAssetDrop"
    >
      <defs>
        <marker id="cmindmap-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
        </marker>
      </defs>
      <g :transform="viewportTransform">
        <g v-if="showLinks" class="cmindmap__links">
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
            :x1="link.x1" :y1="link.y1" :x2="link.x2" :y2="link.y2"
          />
        </g>
        <g class="cmindmap__nodes">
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
        <g v-if="showLabels" class="cmindmap__labels" aria-hidden="true">
          <text
            v-for="node in labelNodes"
            :key="node.id"
            :class="{ 'is-selected': selectedIds.includes(node.id), 'is-related': relatedIds.has(node.id), 'is-dim': isNodeDim(node), 'is-root': node.level === 0 }"
            :transform="`translate(${node.x} ${node.y})`"
            :x="isLabelLeft(node) ? -(nodeRadius(node) + 9) : nodeRadius(node) + 9"
            :text-anchor="isLabelLeft(node) ? 'end' : 'start'"
            y="4"
            :font-size="nodeFontSize(node)"
          >{{ labelText(node) }}</text>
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
