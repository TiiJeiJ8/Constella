export interface CanvasNodePaint {
    fill: string
    stroke: string
}

export interface ImageNodeThemePaint {
    background: string
    border: string
}

const DEFAULT_IMAGE_FILLS = new Set(['#fff', '#ffffff'])
const DEFAULT_IMAGE_STROKES = new Set(['#ddd', '#dcdfe6', '#e0e0e0'])

/** Theme the legacy white image-card defaults while preserving custom styling. */
export function resolveCanvasNodePaint(
    node: {
        fill?: string
        stroke?: string
        rectConfig?: { fill?: string; stroke?: string }
        content?: { kind?: string }
    },
    imageTheme: ImageNodeThemePaint
): CanvasNodePaint {
    // RenderNode stores its paint in rectConfig; import/export records keep it
    // on the node itself. Resolve both before applying the image defaults.
    const fill = node.rectConfig?.fill || node.fill || '#667eea'
    const stroke = node.rectConfig?.stroke || node.stroke || '#5568d3'
    if (node.content?.kind !== 'image') return { fill, stroke }

    return {
        fill: DEFAULT_IMAGE_FILLS.has(fill.trim().toLowerCase()) ? imageTheme.background : fill,
        stroke: DEFAULT_IMAGE_STROKES.has(stroke.trim().toLowerCase()) ? imageTheme.border : stroke
    }
}
