import type { BackendStatus } from '../src/types/startup'

export interface BackendProcess {
    shutdown(): void
    kill(): boolean
}

export interface BackendEvents {
    message(value: unknown): void
    error(code: string): void
    exit(code: number | null): void
}

type Options = {
    launch(generation: string, events: BackendEvents, jwtSecret: string): BackendProcess
    changed(status: BackendStatus): void
    prepareSecret?: () => Promise<string>
    disabled?: boolean
    startupMs?: number
    shutdownMs?: number
}

export function createBackendRuntime(options: Options) {
    let serial = 0
    let stopCount = 0
    let status: BackendStatus = { phase: options.disabled ? 'disabled' : 'stopped', changedAt: Date.now(), generation: '' }
    let active: { stop(): Promise<void> } | undefined

    async function start() {
        if (active || options.disabled) return
        const generation = String(++serial)
        const started = performance.now()
        let child: BackendProcess | undefined
        let stopping = false
        let acknowledged = false
        let forced = false
        let deadline: NodeJS.Timeout | undefined
        let finish!: () => void
        const exited = new Promise<void>(resolve => { finish = resolve })
        const run = { stop }
        active = run

        function publish(phase: BackendStatus['phase'], details: Partial<BackendStatus> = {}) {
            status = { ...details, phase, generation, changedAt: Date.now() }
            options.changed(status)
        }
        function fail(code: string) {
            if (active !== run || status.phase === 'failed') return
            publish('failed', { code: code.slice(0, 100) })
            console.error('[BackendRuntime] failed', generation, status.code)
        }
        function stop() {
            if (stopping || active !== run) return exited
            stopping = true
            clearTimeout(startup)
            if (!child) {
                if (active === run) {
                    if (status.phase !== 'failed') publish('stopped')
                    active = undefined
                }
                finish()
                return exited
            }
            deadline = setTimeout(() => {
                forced = true
                fail('SHUTDOWN_TIMEOUT')
                console.error('[BackendRuntime] forced', generation, child?.kill())
                finish()
            }, options.shutdownMs ?? 12000)
            try { child.shutdown() } catch { fail('SHUTDOWN_SEND_FAILED') }
            return exited
        }
        function error(code: string) {
            if (active !== run) return
            fail(code)
            void stop()
        }
        function exit(code: number | null) {
            if (active !== run) return
            clearTimeout(startup)
            clearTimeout(deadline)
            const clean = stopping && acknowledged && !forced && code === 0
            if (status.phase !== 'failed') {
                if (clean) publish('stopped')
                else fail(stopping ? 'SHUTDOWN_FAILED' : 'PROCESS_EXIT')
            }
            console.info('[BackendRuntime] exit', JSON.stringify({ generation, code, clean, forced, acknowledged }))
            active = undefined
            finish()
        }
        function message(raw: unknown) {
            if (active !== run || !raw || typeof raw !== 'object') return
            const value = raw as Record<string, unknown>
            if (value.generation !== generation) return
            if (stopping) {
                if (value.type === 'constella-backend-stopped') acknowledged = true
                return
            }
            if (value.type === 'constella-backend-failed') {
                error(typeof value.code === 'string' ? value.code : 'STARTUP_FAILED')
                return
            }
            if (status.phase !== 'starting' || value.type !== 'constella-backend-ready' ||
                typeof value.port !== 'number' || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535 ||
                typeof value.apiPrefix !== 'string' || typeof value.websocketPath !== 'string') return
            clearTimeout(startup)
            console.info('[BackendRuntime] readyMs', performance.now() - started)
            publish('ready', {
                host: '127.0.0.1', port: value.port, apiPrefix: value.apiPrefix, websocketPath: value.websocketPath,
                instanceId: typeof value.instanceId === 'string' ? value.instanceId : undefined,
                serverName: typeof value.serverName === 'string' ? value.serverName : undefined,
                version: typeof value.version === 'string' ? value.version : undefined
            })
        }
        const startup = setTimeout(() => error('STARTUP_TIMEOUT'), options.startupMs ?? 60000)
        publish('starting')
        try {
            const jwtSecret = options.prepareSecret ? await options.prepareSecret() : ''
            if (active !== run || stopping) return
            child = options.launch(generation, { message, error, exit }, jwtSecret)
        } catch (cause) {
            if (active !== run) return
            fail((cause as NodeJS.ErrnoException).code || 'SPAWN_FAILED')
            exit(null)
        }
    }
    async function retry() {
        const previous = stopCount
        if (active && status.phase === 'failed') await active.stop()
        if (stopCount === previous) await start()
    }
    async function stop() {
        stopCount++
        await active?.stop()
    }
    return { start, retry, stop, getStatus: () => status }
}
