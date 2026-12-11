import { computed, createApp, h, nextTick, reactive, ref } from 'vue'
import MindmapCanvas from '../src/features/mindmap/MindmapCanvas.vue'
import NodeHoverPreview from '../src/components/canvas/NodeHoverPreview.vue'
import { createDefaultMindmapViewSettings } from '../src/features/mindmap/viewSettings'
import { getNodeRadius } from '../src/features/mindmap/geometry'
import { RASTER_GRAPH_NODE_THRESHOLD } from '../src/features/mindmap/rasterGraphRenderer'
import { i18n } from '../src/locales'
import type { ForceSettings, MindmapGraphLink, MindmapGraphNode, MindmapTool, MindmapViewport, MindmapViewSettings } from '../src/features/mindmap/types'
import '../src/style.css'

type Bounds = { x: number; y: number; width: number; height: number }
type SourceNode = MindmapGraphNode & { content: Record<string, unknown> }
type Config = {
  width?: number
  height?: number
  left?: number
  top?: number
  nodes?: SourceNode[]
  links?: MindmapGraphLink[]
  activeTool?: MindmapTool
  readOnly?: boolean
  editor?: boolean
  physics?: boolean
  forceSettings?: Partial<ForceSettings>
  viewSettings?: Partial<MindmapViewSettings>
  groupColors?: Record<string, string>
  scale?: number
  theme?: 'light' | 'dark'
}

let app: ReturnType<typeof createApp> | null = null
let host: HTMLElement | null = null
let graphRef: any
let state: any
let events: Record<string, any[]>
let preview = ref<{ nodeId: string | null; bounds: Bounds | null }>({ nodeId: null, bounds: null })
const nativeRequestAnimationFrame = globalThis.requestAnimationFrame.bind(globalThis)
const nativeCancelAnimationFrame = globalThis.cancelAnimationFrame.bind(globalThis)
let rafHoldInstalled = false
let rafHolding = false
let nextSyntheticRafId = -1
let heldRafCallbacks = new Map<number, { callback: FrameRequestCallback; nativeId?: number }>()
let rafStats = { held: 0, released: 0, canceled: 0, executed: 0 }
let clearRectCapture: { context: CanvasRenderingContext2D; original: CanvasRenderingContext2D['clearRect'] } | null = null
let rasterDrawSamples: Array<{ positions: Record<string, { x: number; y: number } | null>; renderState: any }> = []
let rasterSizeCapture: { canvas: HTMLCanvasElement; writes: Array<{ dimension: string; value: number }> } | null = null
const pixelReferences = new Map<string, { pixels: Uint8ClampedArray; summary: ReturnType<typeof rasterPixels> }>()

function installRafFixture() {
  if (rafHoldInstalled) return
  rafHoldInstalled = true
  rafStats = { held: 0, released: 0, canceled: 0, executed: 0 }
  heldRafCallbacks = new Map()
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    if (rafHolding) {
      const id = nextSyntheticRafId--
      heldRafCallbacks.set(id, { callback })
      rafStats.held += 1
      return id
    }
    let id = 0
    id = nativeRequestAnimationFrame(time => {
      heldRafCallbacks.delete(id)
      rafStats.executed += 1
      callback(time)
    })
    return id
  }) as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = ((id: number) => {
    const pending = heldRafCallbacks.get(id)
    if (pending) {
      if (pending.nativeId !== undefined) nativeCancelAnimationFrame(pending.nativeId)
      heldRafCallbacks.delete(id)
      rafStats.canceled += 1
      return
    }
    nativeCancelAnimationFrame(id)
  }) as typeof cancelAnimationFrame
}

export function holdAnimationFrames() {
  installRafFixture()
  if (rafHolding) throw new Error('Animation frame hold is already active')
  rafHolding = true
  return animationFrameStats()
}

export function releaseAnimationFrames() {
  rafHolding = false
  const queued = [...heldRafCallbacks.entries()].filter(([, item]) => item.nativeId === undefined)
  for (const [id, item] of queued) {
    rafStats.released += 1
    const nativeId = nativeRequestAnimationFrame(time => {
      heldRafCallbacks.delete(id)
      rafStats.executed += 1
      item.callback(time)
    })
    item.nativeId = nativeId
  }
  return animationFrameStats()
}

export function animationFrameStats() {
  return { ...rafStats, holding: rafHolding, queued: heldRafCallbacks.size }
}

export function startRasterDrawCapture(ids: string[]) {
  if (clearRectCapture) throw new Error('Raster draw capture is already active')
  if (graphRef.value?.getRasterRenderState?.().mode !== 'main') throw new Error('Raster draw capture requires the main renderer')
  const canvas = document.querySelector<HTMLCanvasElement>('.cmindmap__raster.is-active')
  const context = canvas?.getContext('2d')
  if (!context) throw new Error('Main raster 2D context is unavailable')
  rasterDrawSamples = []
  const original = context.clearRect
  context.clearRect = function (...args: Parameters<CanvasRenderingContext2D['clearRect']>) {
    rasterDrawSamples.push({
      positions: Object.fromEntries(ids.map(id => [id, graphRef.value?.getNodePosition?.(id) ?? null])),
      renderState: graphRef.value?.getRasterRenderState?.(),
    })
    return original.apply(this, args)
  }
  clearRectCapture = { context, original }
  return { active: true }
}

export function stopRasterDrawCapture() {
  if (clearRectCapture) clearRectCapture.context.clearRect = clearRectCapture.original
  clearRectCapture = null
  return rasterDrawSamples.map(sample => JSON.parse(JSON.stringify(sample)))
}

const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
export async function settle() {
  await nextTick()
  if (document.querySelector('.cmindmap__raster.is-active') && !state?.viewSettings.physics) {
    await waitForRasterIdle()
  } else await pause()
}

export async function waitForRasterIdle() {
  const deadline = performance.now() + 10000
  let previous = -1, stable = 0
  // Observe more than one frame so pending Vue/RAF drawing cannot look idle
  // merely because its request has not been issued yet.
  while (performance.now() < deadline) {
    await nextTick(); await frame()
    const current = graphRef.value?.getRasterRenderState?.()
    if (!document.querySelector('.cmindmap__raster.is-active')) return current
    const idle = current && current.requested > 0 && current.requested === current.committed && !current.busy && !current.pending
    stable = idle && current.requested === previous ? stable + 1 : 0
    previous = current?.requested ?? -1
    if (idle && stable >= 2) return current
  }
  throw new Error(`Raster did not commit its latest request: ${JSON.stringify(graphRef.value?.getRasterRenderState?.())}`)
}

export function node(id: string, options: Partial<SourceNode> = {}): SourceNode {
  return {
    id,
    label: `Graph ${id}`,
    summary: `Graph ${id} summary`,
    contentKind: 'text',
    color: '#667eea',
    content: { kind: 'text', data: `Graph ${id}\nPreview content remains read only.` },
    ...options,
  }
}

function graphNodes(source: SourceNode[]): MindmapGraphNode[] {
  return source.map(({ content: _content, ...graphNode }) => graphNode)
}

function record(name: string, value: unknown) { ;(events[name] ||= []).push(value) }

export async function mount(config: Config = {}) {
  unmount()
  installRafFixture()
  const width = config.width ?? 920
  const height = config.height ?? 650
  const source = config.nodes || [node('a')]
  const viewSettings = reactive({
    ...createDefaultMindmapViewSettings(),
    ...config.forceSettings,
    ...config.viewSettings,
    physics: config.physics ?? false,
  })
  document.documentElement.setAttribute('data-theme', config.theme || 'light')
  document.body.style.margin = '0'
  host = document.createElement('div')
  host.id = 'graph-hover-preview-fixture'
  Object.assign(host.style, {
    position: 'absolute', left: `${config.left ?? 83}px`, top: `${config.top ?? 61}px`,
    width: `${width}px`, height: `${height}px`, isolation: 'isolate',
  })
  document.body.append(host)
  graphRef = ref(null)
  state = reactive({
    source,
    nodes: graphNodes(source),
    links: config.links || [],
    activeTool: config.activeTool || 'pointer',
    readOnly: config.readOnly || false,
    editor: config.editor || false,
    viewSettings,
    groupColors: config.groupColors || {},
    fixtureSize: { width, height },
    viewport: null as MindmapViewport | null,
  })
  events = {}
  preview.value = { nodeId: null, bounds: null }
  const current = computed(() => state.source.find((item: SourceNode) => item.id === preview.value.nodeId))
  const render = () => h('div', { style: 'position:absolute;inset:0;isolation:isolate' }, [
    h(MindmapCanvas, {
      ref: graphRef,
      nodes: state.nodes,
      links: state.links,
      activeTool: state.activeTool,
      relationKind: 'parent-child',
      viewSettings: state.viewSettings,
      groupColors: state.groupColors,
      readOnly: state.readOnly,
      isEditorOpen: state.editor,
      hoverPreviewEnabled: true,
      onHoverPreviewChange: (value: { nodeId: string | null; bounds: Bounds | null }) => { preview.value = value; record('preview', value) },
      onSelect: (value: string[]) => record('select', value),
      onOpenNode: (value: string) => record('open', value),
      onViewportChange: (value: MindmapViewport) => { state.viewport = value; record('viewport', value) },
      onToolChange: (value: MindmapTool) => { state.activeTool = value; record('tool', value) },
      onNodeUpdate: (value: unknown) => record('update', value),
      onDeleteNodes: (value: string[]) => record('delete', value),
      onCreateRelation: (value: unknown) => record('relation', value),
      onAddRoot: (value: unknown) => record('add-root', value),
      onAddChild: (value: unknown) => record('add-child', value),
      onAssetDrop: (value: unknown) => record('asset-drop', value),
    }),
    current.value && preview.value.bounds ? h(NodeHoverPreview, {
      key: `preview-${current.value.id}`,
      content: current.value.content,
      roomId: 'fixture-room',
      bounds: preview.value.bounds,
      viewport: { width: state.fixtureSize.width, height: state.fixtureSize.height },
      dark: config.theme === 'dark',
      onCardEnter: () => graphRef.value?.setHoverPreviewCardActive?.(true),
      onCardLeave: () => graphRef.value?.setHoverPreviewCardActive?.(false),
      onDismiss: () => graphRef.value?.dismissHoverPreview?.(),
    }) : null,
  ])
  app = createApp({ render })
  app.use(i18n)
  app.mount(host)
  await settle()
  if (typeof config.scale === 'number') {
    zoomTo(config.scale)
    await settle()
  }
  return snapshot()
}

function zoomTo(scale: number) {
  if (!Number.isFinite(scale) || scale <= 0 || !graphRef.value) return
  // Exercise the production public zoom controls. Their 1.18 steps mean the
  // requested value is approximate; callers assert the actual reported scale.
  const currentScale = state.viewport?.scale || 1
  const count = Math.round(Math.log(scale / currentScale) / Math.log(1.18))
  const method = count >= 0 ? 'zoomIn' : 'zoomOut'
  for (let index = 0; index < Math.abs(count); index += 1) graphRef.value[method]?.()
}

export async function patch(value: Partial<Config> & { nodes?: SourceNode[] }, wait = true) {
  if (value.nodes) {
    state.source = value.nodes
    state.nodes = graphNodes(value.nodes)
  }
  if (value.links) state.links = value.links
  if (value.activeTool) state.activeTool = value.activeTool
  if (typeof value.readOnly === 'boolean') state.readOnly = value.readOnly
  if (typeof value.editor === 'boolean') state.editor = value.editor
  if (typeof value.physics === 'boolean') state.viewSettings.physics = value.physics
  if (value.forceSettings) Object.assign(state.viewSettings, value.forceSettings)
  if (value.viewSettings) Object.assign(state.viewSettings, value.viewSettings)
  if (value.groupColors) state.groupColors = value.groupColors
  if (value.theme) document.documentElement.setAttribute('data-theme', value.theme)
  if (typeof value.scale === 'number') zoomTo(value.scale)
  if (wait) await settle()
  else await nextTick()
  return snapshot()
}

export async function resizeHost(width: number, height: number) {
  if (!host || !state) throw new Error('Graph fixture must be mounted before resize')
  Object.assign(host.style, { width: `${width}px`, height: `${height}px` })
  Object.assign(state.fixtureSize, { width, height })
  // Keep production drawing held while allowing the real ResizeObserver and
  // Vue updates to observe the final CSS dimensions before RAF is released.
  await nextTick()
  await new Promise<void>(resolve => nativeRequestAnimationFrame(() => resolve()))
  await new Promise<void>(resolve => nativeRequestAnimationFrame(() => resolve()))
  await nextTick()
  return rasterSurfaceGeometry()
}

export function rasterSurfaceGeometry() {
  const canvas = document.querySelector<HTMLCanvasElement>('.cmindmap__raster')
  const svg = document.querySelector<SVGSVGElement>('.cmindmap__svg')
  const rect = (element: Element | null) => {
    const box = element?.getBoundingClientRect()
    return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null
  }
  return { host: rect(host), canvas: rect(canvas), svg: rect(svg),
    backing: canvas ? { width: canvas.width, height: canvas.height } : null,
    ratio: devicePixelRatio, inlineSize: canvas ? { width: canvas.style.width, height: canvas.style.height } : null }
}

export function startRasterSizeCapture() {
  if (rasterSizeCapture) throw new Error('Raster size capture is already active')
  const canvas = document.querySelector<HTMLCanvasElement>('.cmindmap__raster.is-active')
  if (!canvas) throw new Error('Raster size capture requires the active canvas')
  const capture = { canvas, writes: [] as Array<{ dimension: string; value: number }> }
  for (const dimension of ['width', 'height'] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, dimension)!
    Object.defineProperty(canvas, dimension, { configurable: true,
      get: () => descriptor.get!.call(canvas),
      set: (value: number) => { capture.writes.push({ dimension, value }); descriptor.set!.call(canvas, value) },
    })
  }
  rasterSizeCapture = capture
  return rasterSurfaceGeometry()
}

export function stopRasterSizeCapture() {
  if (!rasterSizeCapture) throw new Error('Raster size capture is not active')
  const capture = rasterSizeCapture
  rasterSizeCapture = null
  const result = { writes: capture.writes, sameCanvas: capture.canvas === document.querySelector('.cmindmap__raster'),
    surface: rasterSurfaceGeometry() }
  for (const dimension of ['width', 'height'] as const) delete (capture.canvas as any)[dimension]
  return result
}

export function rasterPixelAtNode(id: string) {
  const canvas = document.querySelector<HTMLCanvasElement>('.cmindmap__raster')
  if (!canvas) throw new Error('Raster pixel inspection requires a canvas')
  const readback = readRasterPixels()
  const center = point(id), bounds = canvas.getBoundingClientRect()
  const x = Math.round((center.x - bounds.x) * canvas.width / bounds.width)
  const y = Math.round((center.y - bounds.y) * canvas.height / bounds.height)
  let coloredPixels = 0, alphaSum = 0
  for (let sampleY = Math.max(0, y - 2); sampleY <= Math.min(canvas.height - 1, y + 2); sampleY += 1) {
    for (let sampleX = Math.max(0, x - 2); sampleX <= Math.min(canvas.width - 1, x + 2); sampleX += 1) {
      const alpha = readback.pixels[(sampleY * canvas.width + sampleX) * 4 + 3]!
      alphaSum += alpha
      if (alpha) coloredPixels += 1
    }
  }
  return { center, backingPoint: { x, y }, coloredPixels, alphaSum }
}

export function point(id: string, localX = 0.5, localY = 0.5) {
  const core = document.querySelector<SVGCircleElement>(`.cmindmap__node[data-node-id="${CSS.escape(id)}"] .cmindmap__node-hit`)
  // Large Graphs are painted into one canvas and deliberately have no per-node
  // DOM. Use the coordinates/camera of the committed bitmap so hit inspection
  // follows the frame actually presented by the production renderer.
  const rect = core?.getBoundingClientRect() ?? runtimeNodeRect(id, true)
  if (!rect) throw new Error(`Graph node ${id} is not rendered`)
  return { x: rect.left + rect.width * localX, y: rect.top + rect.height * localY }
}

function runtimeNodeRect(id: string, hit = false) {
  const node = state?.nodes.find((item: MindmapGraphNode) => item.id === id)
  const raster = document.querySelector('.cmindmap__raster.is-active')
  const position = raster ? graphRef.value?.getRenderedNodePosition?.(id) : graphRef.value?.getNodePosition?.(id)
  const viewport = position?.viewport ?? state?.viewport
  const svg = document.querySelector<SVGSVGElement>('.cmindmap__svg')?.getBoundingClientRect()
  if (!node || !position || !viewport || !svg) return null
  const parentCount = state.links.filter((link: MindmapGraphLink) => link.relationKind === 'parent-child' && link.targetId === id).length
  const hasChild = state.links.some((link: MindmapGraphLink) => link.relationKind === 'parent-child' && link.sourceId === id)
  const level = node.level ?? (parentCount === 0 && hasChild ? 0 : 1)
  const coreRadius = getNodeRadius({ level }, state.viewSettings.nodeScale)
  const radius = hit ? Math.max(16, coreRadius + 9) : coreRadius
  return {
    left: svg.left + viewport.x + (position.x - radius) * viewport.scale,
    top: svg.top + viewport.y + (position.y - radius) * viewport.scale,
    width: radius * 2 * viewport.scale,
    height: radius * 2 * viewport.scale,
  }
}

export function nodeBounds(id: string): Bounds | null {
  const core = document.querySelector<SVGCircleElement>(`.cmindmap__node[data-node-id="${CSS.escape(id)}"] .cmindmap__node-core`)
  const rect = core?.getBoundingClientRect() ?? runtimeNodeRect(id)
  if (!rect) return null
  const svg = document.querySelector<SVGSVGElement>('.cmindmap__svg')!.getBoundingClientRect()
  return { x: rect.left - svg.left, y: rect.top - svg.top, width: rect.width, height: rect.height }
}

export function cardGeometry() {
  const card = document.querySelector<HTMLElement>('[data-canvas-hover-preview]')
  if (!card) return null
  const body = card.querySelector<HTMLElement>('.node-hover-preview__blocks')
  const footer = card.querySelector<HTMLElement>('.node-hover-preview__footer')
  const rect = (element: Element | null) => {
    if (!element) return null
    const box = element.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom }
  }
  return { card: rect(card), body: rect(body), footer: rect(footer), clientHeight: body?.clientHeight || 0, scrollHeight: body?.scrollHeight || 0, scrollTop: body?.scrollTop || 0 }
}

function readRasterPixels() {
  const canvas = document.querySelector<HTMLCanvasElement>('.cmindmap__raster')
  if (!canvas) throw new Error('Graph raster canvas is not mounted')
  // The production surface can own a bitmaprenderer context. Read through a
  // separate 2D surface so inspection neither changes nor locks its transport.
  const scratch = document.createElement('canvas')
  scratch.width = canvas.width; scratch.height = canvas.height
  const context = scratch.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Graph raster readback context is unavailable')
  context.drawImage(canvas, 0, 0)
  return { width: canvas.width, height: canvas.height,
    pixels: context.getImageData(0, 0, canvas.width, canvas.height).data }
}

function summarizeRasterPixels({ width, height, pixels }: ReturnType<typeof readRasterPixels>) {
  let checksum = 2166136261, alphaSum = 0, coloredPixels = 0
  for (let index = 0; index < pixels.length; index += 1) {
    checksum = Math.imul(checksum ^ pixels[index]!, 16777619)
    if (index % 4 === 3) {
      alphaSum += pixels[index]!
      if (pixels[index]) coloredPixels += 1
    }
  }
  return { width, height, checksum: (checksum >>> 0).toString(16), alphaSum, coloredPixels }
}

export function rasterPixels() { return summarizeRasterPixels(readRasterPixels()) }

export function captureRasterReference(name: string) {
  const readback = readRasterPixels()
  const summary = summarizeRasterPixels(readback)
  pixelReferences.set(name, { pixels: readback.pixels, summary })
  return summary
}

export function compareRasterReference(name: string) {
  const reference = pixelReferences.get(name)
  if (!reference) throw new Error(`Unknown raster pixel reference ${name}`)
  const readback = readRasterPixels()
  const { pixels } = readback
  let differingPixels = 0, maxChannelDelta = 0, absoluteChannelDelta = 0
  for (let index = 0; index < Math.max(pixels.length, reference.pixels.length); index += 4) {
    let differs = false
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs((pixels[index + channel] ?? 0) - (reference.pixels[index + channel] ?? 0))
      if (delta) differs = true
      maxChannelDelta = Math.max(maxChannelDelta, delta); absoluteChannelDelta += delta
    }
    if (differs) differingPixels += 1
  }
  const actual = summarizeRasterPixels(readback)
  return { name, equal: differingPixels === 0 && pixels.length === reference.pixels.length
      && actual.width === reference.summary.width && actual.height === reference.summary.height,
    differingPixels, maxChannelDelta, absoluteChannelDelta, expected: reference.summary, actual }
}

export function renderedPosition(id: string) { return graphRef.value?.getRenderedNodePosition?.(id) ?? null }
export function nodePosition(id: string) { return graphRef.value?.getNodePosition?.(id) ?? null }
export function rasterNodeThreshold() { return RASTER_GRAPH_NODE_THRESHOLD }
export function renderedGeometry(id: string) {
  return { point: point(id), bounds: nodeBounds(id), position: renderedPosition(id), renderState: graphRef.value?.getRasterRenderState?.(),
    preview: preview.value, cards: document.querySelectorAll('[data-canvas-hover-preview]').length }
}
export function clearRasterReferences() { pixelReferences.clear() }

export function cardPoint() {
  const rect = document.querySelector<HTMLElement>('[data-canvas-hover-preview]')?.getBoundingClientRect()
  if (!rect) throw new Error('Graph preview card is not mounted')
  return { x: rect.left + rect.width / 2, y: rect.top + Math.min(35, rect.height / 2) }
}

export function nativeEvent(name: string, value: { x?: number; y?: number } = {}) {
  if (name === 'focus-card') document.querySelector<HTMLElement>('[data-canvas-hover-preview]')?.focus()
  else if (name === 'select-card-text') {
    const text = document.querySelector('.node-hover-preview__block-text')
    if (!text) throw new Error('Card text must be mounted before creating the controlled DOM selection')
    const range = document.createRange(); range.selectNodeContents(text)
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
    ;(document.activeElement as HTMLElement)?.blur()
  } else if (name === 'clear-selection') window.getSelection()?.removeAllRanges()
  else if (name === 'touch') document.querySelector('.cmindmap__svg')?.dispatchEvent(new PointerEvent('pointermove', {
    bubbles: true, pointerType: 'touch', clientX: value.x || 0, clientY: value.y || 0,
  }))
  else if (name === 'blur') window.dispatchEvent(new Event('blur'))
  else if (name === 'hidden') {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete (document as any).hidden
  }
  return snapshot()
}

export function snapshot() {
  const card = document.querySelector<HTMLElement>('[data-canvas-hover-preview]')
  const svg = document.querySelector<SVGSVGElement>('.cmindmap__svg')
  const optionId = svg?.getAttribute('aria-activedescendant')
  const option = optionId ? document.getElementById(optionId) : null
  return JSON.parse(JSON.stringify({
    preview: preview.value,
    cards: document.querySelectorAll('[data-canvas-hover-preview]').length,
    cardText: card?.innerText || '',
    cardScroll: card?.scrollTop || 0,
    cardGeometry: cardGeometry(),
    viewport: state?.viewport,
    physics: state?.viewSettings?.physics,
    events,
    source: state?.source,
    selectedTextLength: window.getSelection()?.toString().length || 0,
    activeElement: document.activeElement?.tagName,
    renderedNodes: document.querySelectorAll('.cmindmap__node').length,
    rasterActive: document.querySelector('.cmindmap__raster')?.classList.contains('is-active') || false,
    graphNodeCount: state?.nodes?.length || 0,
    rasterRenderState: graphRef.value?.getRasterRenderState?.() ?? null,
    animationFrames: animationFrameStats(),
    rasterVisible: Boolean(document.querySelector('.cmindmap__raster')
      && getComputedStyle(document.querySelector('.cmindmap__raster')!).display !== 'none'),
    keyboard: {
      focused: document.activeElement === svg,
      role: svg?.getAttribute('role'),
      tabIndex: svg?.getAttribute('tabindex'),
      option: option ? {
        role: option.getAttribute('role'), label: option.getAttribute('aria-label'),
        selected: option.getAttribute('aria-selected'),
        position: Number(option.getAttribute('aria-posinset')),
        count: Number(option.getAttribute('aria-setsize')),
      } : null,
    },
    contextMenu: document.querySelector<HTMLElement>('.ct-context-menu')?.innerText || null,
    media: { hover: matchMedia('(any-hover: hover) and (any-pointer: fine)').matches, dpr: devicePixelRatio },
  }))
}

export function unmount() {
  const before = animationFrameStats()
  app?.unmount(); app = null
  const afterProductUnmount = animationFrameStats()
  host?.remove(); host = null
  stopRasterDrawCapture()
  if (rasterSizeCapture) stopRasterSizeCapture()
  rafHolding = false
  for (const [id, item] of heldRafCallbacks) {
    if (item.nativeId !== undefined) nativeCancelAnimationFrame(item.nativeId)
    heldRafCallbacks.delete(id)
    rafStats.canceled += 1
  }
  if (rafHoldInstalled) {
    globalThis.requestAnimationFrame = nativeRequestAnimationFrame
    globalThis.cancelAnimationFrame = nativeCancelAnimationFrame
    rafHoldInstalled = false
  }
  return { before, afterProductUnmount, afterFixtureCleanup: animationFrameStats() }
}

;(window as any).__graphHoverFixture = { mount, patch, point, nodeBounds, nodePosition, rasterNodeThreshold, cardPoint, cardGeometry, rasterPixels,
  resizeHost, rasterSurfaceGeometry, startRasterSizeCapture, stopRasterSizeCapture, rasterPixelAtNode,
  waitForRasterIdle, settle, renderedPosition, renderedGeometry, captureRasterReference, compareRasterReference, clearRasterReferences,
  holdAnimationFrames, releaseAnimationFrames, animationFrameStats, startRasterDrawCapture, stopRasterDrawCapture,
  nativeEvent, snapshot, unmount, node }
