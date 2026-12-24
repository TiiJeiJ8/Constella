export type BackendPhase = 'disabled' | 'starting' | 'ready' | 'failed' | 'stopped'

export interface BackendStatus {
    phase: BackendPhase
    generation: string
    changedAt: number
    host?: string
    port?: number
    apiPrefix?: string
    websocketPath?: string
    instanceId?: string
    serverName?: string
    version?: string
    code?: string
}

export type StartupMilestone = 'shellVisible' | 'animationStarted' | 'animationFinished' | 'targetPresentable' | 'interactive'

export interface StartupController {
    previewAnimation(canvas: HTMLCanvasElement, variant: 'stars' | 'cards', play: boolean): () => void
    targetReady(target: string): void
    fail(error: unknown, retry?: () => void, back?: () => void): void
    snapshot(): { marks: Partial<Record<StartupMilestone, number>>; intro: boolean; target: string; error: boolean }
    whenRevealed(callback: () => void): () => void
}
