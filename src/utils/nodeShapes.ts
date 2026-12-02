export type NodeShape = 'rect' | 'ellipse' | 'diamond'

interface NodeSize {
    width: number
    height: number
    shape?: NodeShape
}

/** Konva Ellipse uses a centre origin; node coordinates always use top-left. */
export function getNodeShapeGeometry(node: NodeSize, expansion = 0) {
    const { width, height } = node
    if (node.shape === 'ellipse') {
        return {
            x: width / 2,
            y: height / 2,
            width: width + expansion * 2,
            height: height + expansion * 2
        }
    }
    if (node.shape === 'diamond') {
        return {
            x: 0,
            y: 0,
            points: [width / 2, -expansion, width + expansion, height / 2, width / 2, height + expansion, -expansion, height / 2],
            closed: true,
            lineJoin: 'round'
        }
    }
    return { x: -expansion, y: -expansion, width: width + expansion * 2, height: height + expansion * 2 }
}

/** An inscribed rectangle keeps text layout inside every supported shape. */
export function getNodeContentBounds(node: NodeSize, padding = 2) {
    const ratio = node.shape === 'ellipse' ? Math.SQRT1_2 : node.shape === 'diamond' ? 0.5 : 1
    const width = Math.max(0, node.width * ratio - padding * 2)
    const height = Math.max(0, node.height * ratio - padding * 2)
    return { x: (node.width - width) / 2, y: (node.height - height) / 2, width, height }
}
