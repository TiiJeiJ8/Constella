/** Shared light-theme default for newly created and legacy canvas edges. */
export const DEFAULT_CANVAS_EDGE_COLOR = '#000000'
export const DARK_CANVAS_EDGE_COLOR = '#cbd5e1'

export type CanvasEdgeColorMode = 'default' | 'custom'

export function getCanvasEdgeDefaultColor(theme?: unknown): string {
    const resolvedTheme = theme ?? (
        typeof document === 'undefined'
            ? undefined
            : document.documentElement.getAttribute('data-theme')
    )
    return resolvedTheme === 'dark' ? DARK_CANVAS_EDGE_COLOR : DEFAULT_CANVAS_EDGE_COLOR
}

function hasColor(color: unknown): color is string {
    return typeof color === 'string' && color.trim().length > 0
}

function isLegacyDefaultColor(color: string): boolean {
    const normalized = color.trim().toLowerCase()
    return normalized === DEFAULT_CANVAS_EDGE_COLOR || normalized === '#000'
}

/**
 * Older documents stored the light-theme default as a concrete black value.
 * Treat that value as automatic unless the edge explicitly records a custom
 * color, so those existing edges can follow the user's current theme.
 */
export function normalizeCanvasEdgeColorMode(mode: unknown, color: unknown): CanvasEdgeColorMode {
    if (mode === 'default' || mode === 'custom') return mode
    if (!hasColor(color) || isLegacyDefaultColor(color)) return 'default'
    return 'custom'
}

export function resolveCanvasEdgeColor(
    color: unknown,
    mode?: unknown,
    defaultColor: string = getCanvasEdgeDefaultColor()
): string {
    const normalizedMode = normalizeCanvasEdgeColorMode(mode, color)
    if (normalizedMode === 'default' || !hasColor(color)) return defaultColor
    return color
}
