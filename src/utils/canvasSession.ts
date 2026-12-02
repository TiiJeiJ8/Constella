const KEY = 'constella.canvas-session.v1'

export interface CanvasSessionScope {
    serverUrl: string
    userId: string
}

function serverIdentity(value: string): string {
    return value.replace(/\/+$/, '')
}

/** Navigation metadata only; credentials and canvas data never enter this record. */
export function saveCanvasSession(scope: CanvasSessionScope, roomId: string): void {
    try {
        localStorage.setItem(KEY, JSON.stringify({
            serverUrl: serverIdentity(scope.serverUrl), userId: scope.userId, roomId
        }))
    } catch { /* Remembering the last room is optional. */ }
}

export function readCanvasSession(scope: CanvasSessionScope): string | null {
    try {
        const stored = JSON.parse(localStorage.getItem(KEY) || 'null')
        if (stored?.serverUrl !== serverIdentity(scope.serverUrl) || stored?.userId !== scope.userId) return null
        return typeof stored.roomId === 'string' && stored.roomId.length > 0 ? stored.roomId : null
    } catch {
        return null
    }
}

export function clearCanvasSession(): void {
    try { localStorage.removeItem(KEY) } catch { /* Optional storage. */ }
}
