// SVG updates and hit geometry become expensive before the former 500-node
// boundary. Keep tiny graphs in SVG and use the same 2D renderer above it.
export const RASTER_GRAPH_NODE_THRESHOLD = 32

/** Immutable paint metadata; indices follow the original node drawing order. */
export interface RasterNodePaint {
  /** Already includes the current nodeScale, matching getNodeRadius(). */
  radius: number
  fill: string
  emphasized: boolean
  pending: boolean
  dim: boolean
  text: string
  fontSize: number
  fontWeight: number
}

export interface RasterLinkPaint {
  source: number
  target: number
  kind: 'hierarchy' | 'reference'
  alpha: number
  accent: boolean
  width: number
  dash: number[]
}

export interface RasterColors {
  defaultEdge: string
  accent: string
  border: string
  labelBackground: string
  labelForeground: string
  labelSecondary: string
  fontFamily: string
}

export interface RasterScene {
  nodes: RasterNodePaint[]
  links: RasterLinkPaint[]
  colors: RasterColors
  nodeScale: number
}

/** Mutable coordinates and camera for one complete, independently drawn frame. */
export interface RasterFrame {
  id: number
  width: number
  height: number
  ratio: number
  viewport: { x: number; y: number; scale: number }
  /** Interleaved x/y coordinates, in RasterScene.nodes order. */
  positions: Float64Array
  /** Node indices in the existing selectLabelNodes() acceptance order. */
  labels: Uint32Array
  /** -1 when keyboard focus has no visible ring. */
  focusedIndex: number
}

export type RasterContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function sameDash(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * Draw an entire frame without DOM or Vue access. Canvas allocation/sizing is
 * the caller's responsibility. Keep every primitive in the original order:
 * translucent crossings, circle overlap and text halo alpha depend on it.
 */
export function drawRasterFrame(context: RasterContext, scene: RasterScene, frame: RasterFrame): void {
  const { width, height, ratio, viewport, positions, labels } = frame
  const { nodes, links, colors } = scene
  const scale = Math.max(0.01, viewport.scale)
  const visibleLeft = -viewport.x / scale
  const visibleRight = (width - viewport.x) / scale
  const visibleTop = -viewport.y / scale
  const visibleBottom = (height - viewport.y) / scale

  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  context.setTransform(ratio * viewport.scale, 0, 0, ratio * viewport.scale,
    ratio * viewport.x, ratio * viewport.y)
  context.save()
  try {
    let previousLink: RasterLinkPaint | null = null
    for (let index = 0; index < links.length; index += 1) {
      const link = links[index]!
      const source = nodes[link.source]
      const target = nodes[link.target]
      if (!source || !target) continue
      const sourceX = positions[link.source * 2]!
      const sourceY = positions[link.source * 2 + 1]!
      const targetX = positions[link.target * 2]!
      const targetY = positions[link.target * 2 + 1]!
      const dx = targetX - sourceX
      const dy = targetY - sourceY
      const distance = Math.hypot(dx, dy)
      let x1 = sourceX
      let y1 = sourceY
      let x2 = targetX
      let y2 = targetY
      // Equivalent to geometry.ts, using the already scaled paint radii and
      // packed coordinates rather than allocating two runtime node objects.
      if (distance >= 0.001) {
        const sourceInset = Math.min(source.radius + 1, distance * 0.4)
        const targetInset = Math.min(target.radius + 3, distance * 0.4)
        const directionX = dx / distance
        const directionY = dy / distance
        x1 += directionX * sourceInset
        y1 += directionY * sourceInset
        x2 -= directionX * targetInset
        y2 -= directionY * targetInset
      }

      const lineWidth = link.width
      const margin = lineWidth * 6 + 1 / scale
      if (Math.max(x1, x2) + margin < visibleLeft
        || Math.min(x1, x2) - margin > visibleRight
        || Math.max(y1, y2) + margin < visibleTop
        || Math.min(y1, y2) - margin > visibleBottom) continue
      if (!previousLink || previousLink.alpha !== link.alpha || previousLink.accent !== link.accent
        || previousLink.width !== lineWidth || !sameDash(previousLink.dash, link.dash)) {
        const color = link.accent ? colors.accent : colors.defaultEdge
        context.globalAlpha = link.alpha
        context.strokeStyle = color
        context.fillStyle = color
        context.lineWidth = lineWidth
        context.setLineDash(link.dash)
        previousLink = link
      }
      context.beginPath()
      let shaftEndX = x2
      let shaftEndY = y2
      const angle = Math.atan2(y2 - y1, x2 - x1)
      if (link.kind === 'hierarchy') {
        shaftEndX -= Math.cos(angle) * 4.25 * lineWidth
        shaftEndY -= Math.sin(angle) * 4.25 * lineWidth
      }
      if (link.kind !== 'hierarchy' || Math.hypot(x2 - x1, y2 - y1) > 4.25 * lineWidth) {
        context.moveTo(x1, y1)
        context.lineTo(shaftEndX, shaftEndY)
        context.stroke()
      }
      if (link.kind === 'hierarchy') {
        // SVG markerWidth=5/viewBox=10, refX=8.5, strokeWidth marker units.
        // The shaft stops at the base, so its alpha is not applied twice.
        context.beginPath()
        context.moveTo(x2 + Math.cos(angle) * 0.25 * lineWidth, y2 + Math.sin(angle) * 0.25 * lineWidth)
        context.lineTo(shaftEndX - Math.sin(angle) * 2 * lineWidth, shaftEndY + Math.cos(angle) * 2 * lineWidth)
        context.lineTo(shaftEndX + Math.sin(angle) * 2 * lineWidth, shaftEndY - Math.cos(angle) * 2 * lineWidth)
        context.closePath()
        context.fill()
      }
    }

    context.setLineDash([])
    let previousNodeStyle = ''
    for (let index = 0; index < nodes.length; index += 1) {
      const paint = nodes[index]!
      const x = positions[index * 2]!
      const y = positions[index * 2 + 1]!
      const stroke = paint.emphasized || paint.pending ? colors.accent : colors.border
      const alpha = paint.dim ? 0.2 : 1
      const lineWidth = paint.pending ? 3 : paint.emphasized ? 2 : 1.1
      const margin = paint.radius + lineWidth / 2 + 1 / scale
      if (x + margin < visibleLeft || x - margin > visibleRight
        || y + margin < visibleTop || y - margin > visibleBottom) continue
      const key = `${paint.fill}|${stroke}|${alpha}|${lineWidth}`
      if (previousNodeStyle !== key) {
        context.globalAlpha = alpha
        context.fillStyle = paint.fill
        context.strokeStyle = stroke
        context.lineWidth = lineWidth
        previousNodeStyle = key
      }
      context.beginPath()
      context.arc(x, y, paint.radius, 0, Math.PI * 2)
      context.fill()
      context.stroke()
    }

    const focused = frame.focusedIndex >= 0 ? nodes[frame.focusedIndex] : null
    if (focused) {
      context.globalAlpha = 1
      context.strokeStyle = colors.accent
      context.lineWidth = 2 / viewport.scale
      context.beginPath()
      context.arc(positions[frame.focusedIndex * 2]!, positions[frame.focusedIndex * 2 + 1]!,
        focused.radius + 5 / viewport.scale, 0, Math.PI * 2)
      context.stroke()
    }

    context.lineJoin = 'round'
    context.lineWidth = 3
    context.textBaseline = 'alphabetic'
    for (let index = 0; index < labels.length; index += 1) {
      const nodeIndex = labels[index]!
      const paint = nodes[nodeIndex]
      if (!paint) continue
      const x = positions[nodeIndex * 2]!
      const y = positions[nodeIndex * 2 + 1]!
      const left = Math.cos(Math.atan2(y, x)) < -0.18
      context.globalAlpha = paint.dim ? 0.2 : 1
      context.font = `${paint.fontWeight} ${paint.fontSize}px ${colors.fontFamily}`
      context.textAlign = left ? 'right' : 'left'
      context.strokeStyle = colors.labelBackground
      context.fillStyle = paint.fontWeight > 400 ? colors.labelForeground : colors.labelSecondary
      const labelX = x + (left ? -(paint.radius + 9) : paint.radius + 9)
      context.strokeText(paint.text, labelX, y + 4)
      context.fillText(paint.text, labelX, y + 4)
    }
  } finally {
    context.restore()
  }
}
