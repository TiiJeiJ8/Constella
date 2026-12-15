export interface CursorPosition {
    x: number
    y: number
}

interface CursorSample {
    position: CursorPosition
    receivedAt: number
}

interface CursorTrack {
    current: CursorPosition
    samples: CursorSample[]
}

export interface CursorInterpolationOptions {
    bufferMs?: number
    maxJumpDistance?: number
    now?: () => number
    requestFrame?: (callback: () => void) => number
    cancelFrame?: (id: number) => void
}

const DEFAULT_BUFFER_MS = 80
const DEFAULT_MAX_JUMP_DISTANCE = 600
const POSITION_EPSILON = 0.01

function samePosition(left: CursorPosition, right: CursorPosition): boolean {
    return Math.abs(left.x - right.x) < POSITION_EPSILON && Math.abs(left.y - right.y) < POSITION_EPSILON
}

function interpolate(left: CursorPosition, right: CursorPosition, ratio: number): CursorPosition {
    return {
        x: left.x + (right.x - left.x) * ratio,
        y: left.y + (right.y - left.y) * ratio
    }
}

export class CursorInterpolationManager {
    private readonly cursors = new Map<number, CursorTrack>()
    private readonly bufferMs: number
    private readonly maxJumpDistance: number
    private readonly now: () => number
    private readonly requestFrame: (callback: () => void) => number
    private readonly cancelFrame: (id: number) => void
    private rafId: number | null = null
    private onUpdateCallback: ((cursors: Map<number, CursorPosition>) => void) | null = null

    constructor(options: CursorInterpolationOptions = {}) {
        this.bufferMs = Math.max(0, options.bufferMs ?? DEFAULT_BUFFER_MS)
        this.maxJumpDistance = Math.max(0, options.maxJumpDistance ?? DEFAULT_MAX_JUMP_DISTANCE)
        this.now = options.now || (() => performance.now())
        this.requestFrame = options.requestFrame || (callback => requestAnimationFrame(callback))
        this.cancelFrame = options.cancelFrame || (id => cancelAnimationFrame(id))
    }

    updateCursor(clientId: number, target: CursorPosition, maxJumpDistance = this.maxJumpDistance): void {
        const receivedAt = this.now()
        const existing = this.cursors.get(clientId)
        if (!existing) {
            this.cursors.set(clientId, {
                current: { ...target },
                samples: [{ position: { ...target }, receivedAt }]
            })
            this.triggerUpdate()
            return
        }

        const latest = existing.samples[existing.samples.length - 1]!
        const jump = Math.hypot(target.x - latest.position.x, target.y - latest.position.y)
        if (jump > Math.max(0, maxJumpDistance)) {
            existing.current = { ...target }
            existing.samples = [{ position: { ...target }, receivedAt }]
            this.triggerUpdate()
            return
        }
        if (samePosition(latest.position, target)) return

        const timestamp = Math.max(receivedAt, latest.receivedAt)
        const sample = { position: { ...target }, receivedAt: timestamp }
        if (timestamp === latest.receivedAt) existing.samples[existing.samples.length - 1] = sample
        else existing.samples.push(sample)
        this.pruneSamples(existing, timestamp)
        this.startAnimation()
    }

    removeCursor(clientId: number): void {
        if (!this.cursors.delete(clientId)) return
        if (this.cursors.size === 0) this.stopAnimation()
        this.triggerUpdate()
    }

    clear(): void {
        if (this.cursors.size === 0) {
            this.stopAnimation()
            return
        }
        this.cursors.clear()
        this.stopAnimation()
        this.triggerUpdate()
    }

    onUpdate(callback: (cursors: Map<number, CursorPosition>) => void): void {
        this.onUpdateCallback = callback
        this.triggerUpdate()
    }

    getCurrentPositions(): Map<number, CursorPosition> {
        return new Map(Array.from(this.cursors, ([clientId, cursor]) => [clientId, { ...cursor.current }]))
    }

    destroy(): void {
        this.stopAnimation()
        this.cursors.clear()
        this.onUpdateCallback = null
    }

    private pruneSamples(cursor: CursorTrack, now: number): void {
        const cutoff = now - this.bufferMs
        while (cursor.samples.length > 2 && cursor.samples[1]!.receivedAt <= cutoff) cursor.samples.shift()
    }

    private sampleAt(cursor: CursorTrack, renderAt: number): CursorPosition {
        const first = cursor.samples[0]!
        if (renderAt <= first.receivedAt) return first.position

        for (let index = 1; index < cursor.samples.length; index += 1) {
            const right = cursor.samples[index]!
            const left = cursor.samples[index - 1]!
            if (renderAt > right.receivedAt) continue
            const span = right.receivedAt - left.receivedAt
            if (span <= 0) return right.position
            return interpolate(left.position, right.position, (renderAt - left.receivedAt) / span)
        }
        return cursor.samples[cursor.samples.length - 1]!.position
    }

    private startAnimation(): void {
        if (this.rafId !== null) return
        this.rafId = this.requestFrame(this.animate)
    }

    private stopAnimation(): void {
        if (this.rafId === null) return
        this.cancelFrame(this.rafId)
        this.rafId = null
    }

    private animate = (): void => {
        this.rafId = null
        const now = this.now()
        const renderAt = now - this.bufferMs
        let hasMovement = false
        let timelinePending = false

        this.cursors.forEach(cursor => {
            const next = this.sampleAt(cursor, renderAt)
            if (!samePosition(cursor.current, next)) {
                cursor.current = next
                hasMovement = true
            }
            if (renderAt < cursor.samples[cursor.samples.length - 1]!.receivedAt) timelinePending = true
            this.pruneSamples(cursor, now)
        })

        if (hasMovement) this.triggerUpdate()
        if (timelinePending) this.startAnimation()
    }

    private triggerUpdate(): void {
        if (!this.onUpdateCallback) return
        this.onUpdateCallback(this.getCurrentPositions())
    }
}
