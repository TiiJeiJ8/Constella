export interface CanvasToolIconPath {
    d: string
    fill?: string
    stroke?: string
    strokeWidth?: number
}

export interface CanvasToolIconCircle {
    cx: number
    cy: number
    r: number
    fill?: string
}

export interface CanvasToolIcon {
    paths: CanvasToolIconPath[]
    circles: CanvasToolIconCircle[]
}

/** Shared 24px outline icons for the Toolbox and related canvas controls. */
export const TOOL_ICONS: Record<'select' | 'pan' | 'node' | 'edge' | 'reset', CanvasToolIcon> = {
    select: {
        paths: [{ d: 'M6 4.5 17.5 10.8 12.5 12.4 15.6 18.8 13.7 19.6 10.6 13.3 7.2 16.5Z' }],
        circles: []
    },
    pan: {
        paths: [
            { d: 'M12 4.5v15M4.5 12h15', strokeWidth: 1.6 },
            { d: 'm12 4.5 2 2M12 4.5l-2 2M19.5 12l-2-2M19.5 12l-2 2M12 19.5l2-2M12 19.5l-2-2M4.5 12l2-2M4.5 12l2 2', strokeWidth: 1.6 }
        ],
        circles: [{ cx: 12, cy: 12, r: 1.2 }]
    },
    node: {
        paths: [{ d: 'M6.5 7.5h11a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2Z' }],
        circles: []
    },
    edge: {
        paths: [
            { d: 'M7 16.5c3-6 7-6 10-9', strokeWidth: 1.9 },
            { d: 'm15.7 7.5 2.8-.3-.8 2.7', strokeWidth: 1.9 }
        ],
        circles: [{ cx: 7, cy: 16.5, r: 1.7 }, { cx: 17.8, cy: 7.2, r: 1.7 }]
    },
    reset: {
        paths: [
            { d: 'M4.75 10a7.5 7.5 0 1 1 .75 5.75', strokeWidth: 1.8 },
            { d: 'M4.75 4.75V10H10', strokeWidth: 1.8 }
        ],
        circles: []
    }
}
