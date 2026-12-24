import { utilityProcess } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { BackendEvents, BackendProcess } from './backendRuntime'

type Launch = {
    mode: 'dev' | 'node' | 'utility'
    version: string
    userData: string
    jwtSecret: string
    developmentRoot: string
}

export function launchBackend(options: Launch, generation: string, events: BackendEvents): BackendProcess {
    const { mode, userData, version, developmentRoot, jwtSecret } = options
    const dev = mode === 'dev'
    const root = dev ? developmentRoot : path.join(process.resourcesPath, 'server')
    const entry = path.join(root, 'dist', 'server.js')
    const cwd = dev ? path.resolve(process.env.CONSTELLA_BACKEND_CWD || root) : path.join(userData, 'backend')
    const logDir = path.join(userData, 'logs')
    const env = { ...process.env, NODE_ENV: dev ? 'development' : 'production', CONSTELLA_VERSION: version,
        CONSTELLA_BACKEND_GENERATION: generation } as NodeJS.ProcessEnv
    delete env.JWT_SECRET
    delete env.JWT_SECRET_FILE
    delete env.CONSTELLA_BUNDLED_NODE
    delete env.CONSTELLA_DESKTOP_RUNTIME
    env.CONSTELLA_DESKTOP_RUNTIME = mode
    if (!dev) {
        env.CONSTELLA_CONFIG_DIR = path.join(root, 'config')
        env.CONSTELLA_USER_CONFIG_DIR = userData
        delete env.NODE_PATH
    }
    if (!fs.existsSync(entry)) throw Object.assign(new Error(entry), { code: 'SCRIPT_MISSING' })
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(logDir, { recursive: true })
    const shutdown = { type: 'constella-backend-shutdown', generation }
    function nodeProcessAdapter() {
        const command = dev ? 'node' : path.join(process.resourcesPath, 'node-runtime', 'win-x64', 'node.exe')
        if (!dev) {
            if (!fs.existsSync(command)) throw Object.assign(new Error(command), { code: 'RUNTIME_MISSING' })
            env.CONSTELLA_BUNDLED_NODE = command
            env.PATH = `${path.dirname(command)}${path.delimiter}${process.env.PATH || ''}`
        }
        const child = spawn(command, [entry], { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
        child.on('message', (message: unknown) => {
            if (isSecretRequest(message, generation)) {
                child.send({ type: 'constella-backend-jwt-secret', generation, secret: jwtSecret })
                return
            }
            events.message(message)
        })
        child.on('error', (error: NodeJS.ErrnoException) => events.error(error.code || 'SPAWN_FAILED'))
        child.once('close', events.exit)
        child.once('spawn', () => spawned(child.pid))
        return { child, shutdown: () => {
            if (child.connected) child.send(shutdown, error => { if (error) events.error('SHUTDOWN_SEND_FAILED') })
        }, kill: () => child.kill() }
    }
    function utilityProcessAdapter() {
        const child = utilityProcess.fork(entry, [], { env, cwd, stdio: 'pipe', serviceName: `Constella Backend ${generation}` })
        let pending = false
        let force = false
        child.on('message', (message: unknown) => {
            if (isSecretRequest(message, generation)) {
                child.postMessage({ type: 'constella-backend-jwt-secret', generation, secret: jwtSecret })
                return
            }
            events.message(message)
        })
        child.on('error', () => events.error('UTILITY_FATAL_ERROR'))
        child.once('exit', events.exit)
        child.once('spawn', () => {
            spawned(child.pid)
            if (force) child.kill()
            else if (pending) child.postMessage(shutdown)
        })
        return { child, shutdown: () => {
            if (child.pid) child.postMessage(shutdown)
            else pending = true
        }, kill: () => { force = true; return child.kill() } }
    }
    function spawned(pid?: number) {
        console.info(`[Electron] Backend process spawned with PID: ${pid} (${mode}, generation ${generation})`)
    }
    const adapter = mode === 'utility' ? utilityProcessAdapter() : nodeProcessAdapter()
    const log = fs.createWriteStream(path.join(logDir, 'backend.log'), { flags: 'a' })
    log.on('error', error => console.error('[BackendRuntime] log unavailable', error.message))
    for (const stream of [adapter.child.stdout, adapter.child.stderr]) {
        stream?.on('data', data => {
            if (stream === adapter.child.stderr) console.error(`[Backend Error] ${data}`)
            else console.log(`[Backend] ${data}`)
            if (!dev && !log.destroyed && !log.writableEnded) log.write(data)
        })
    }
    if ('postMessage' in adapter.child) adapter.child.once('exit', () => log.end())
    else adapter.child.once('close', () => log.end())
    return adapter
}

function isSecretRequest(value: unknown, generation: string): boolean {
    if (!value || typeof value !== 'object') return false
    const request = value as Record<string, unknown>
    return request.type === 'constella-backend-jwt-secret-request' && request.generation === generation
}
