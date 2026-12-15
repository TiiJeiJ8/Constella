const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')
const { spawnTestProcess, stop } = require('../test-support/test-runtime.cjs')

async function until(check, label, timeout = 30000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
        const value = await check()
        if (value) return value
        await delay(60)
    }
    throw Error(`Timeout: ${label}`)
}
function alive(pid) {
    try { process.kill(pid, 0); return true } catch { return false }
}
async function listen(port = 0, host = '127.0.0.1') {
    const server = net.createServer().listen(port, host)
    await once(server, 'listening')
    return server
}
function memory(pid, backend) {
    const command = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,PrivatePageCount,Name | ConvertTo-Json -Compress'
    const tasks = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true }))
    const tree = new Set([pid])
    for (const parent of tree) for (const task of tasks) if (task.ParentProcessId === parent) tree.add(task.ProcessId)
    const children = tasks.filter(task => tree.has(task.ProcessId))
    const server = children.find(task => task.ProcessId === backend)
    assert.ok(server)
    const total = key => children.reduce((sum, task) => sum + Number(task[key]), 0)
    return { backendExe: server.Name, backendWorking: Number(server.WorkingSetSize), backendPrivate: Number(server.PrivatePageCount),
        treeWorking: total('WorkingSetSize'), treePrivate: total('PrivatePageCount') }
}
async function session(exe, profile, callback, options = {}) {
    fs.mkdirSync(profile, { recursive: true })
    const socket = await listen()
    const debug = socket.address().port
    await new Promise(resolve => socket.close(resolve))
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(path$|node_|npm_|electron_|vite_|skip_backend|jwt_|cors_|constella_|db_|yjs_)/i.test(key)))
    const windows = process.env.SystemRoot
    assert.ok(windows && !fs.existsSync(path.join(windows, 'System32/node.exe')) && !fs.existsSync(path.join(windows, 'node.exe')))
    env.PATH = `${windows}\\System32;${windows}`
    env.PORT = String(options.port || 0)
    const start = performance.now()
    const child = spawnTestProcess(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${debug}`, '--remote-debugging-address=127.0.0.1', '--no-first-run'],
        { cwd: profile, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const closed = once(child, 'close')
    let output = '', cdp, sequence = 0
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { output += bytes })
    const pid = () => Number([...output.matchAll(/Backend process spawned with PID: (\d+)/g)].at(-1)?.[1])
    try {
        const page = await until(async () => {
            if (child.exitCode !== null) throw Error(`Early desktop exit: ${child.exitCode}`)
            const pages = await fetch(`http://127.0.0.1:${debug}/json/list`).then(res => res.json()).catch(() => [])
            return pages.find(item => item.type === 'page' && item.url.startsWith('file:'))
        }, 'renderer')
        cdp = new WebSocket(page.webSocketDebuggerUrl)
        await once(cdp, 'open')
        const evaluate = expression => new Promise((resolve, reject) => {
            const id = ++sequence
            const timer = setTimeout(() => reject(Error('Renderer timeout')), 10000)
            const receive = event => {
                const message = JSON.parse(event.data)
                if (message.id !== id) return
                cdp.removeEventListener('message', receive)
                clearTimeout(timer)
                if (message.error || message.result.exceptionDetails) reject(Error('Renderer evaluation failed'))
                else resolve(message.result.result.value)
            }
            cdp.addEventListener('message', receive)
            cdp.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
        })
        const status = () => evaluate('window.electron?.getBackendStatus()')
        await until(() => evaluate('!!window.electron'), 'preload')
        if (options.conflict) {
            await until(async () => (await status()).phase === 'failed', 'port conflict')
            assert.equal((await status()).code, 'EADDRINUSE')
            await new Promise(resolve => options.conflict.close(resolve))
            await until(() => output.includes('[BackendRuntime] exit'), 'failed process release')
            await evaluate('window.electron.retryBackend()')
        }
        const ready = options.historical ? await until(async () => {
            const response = await fetch(`http://127.0.0.1:${options.port}/api/v1/health`).catch(() => null)
            return response?.ok && pid() && { port: options.port, apiPrefix: '/api/v1', websocketPath: '/ws' }
        }, 'historical backend') : await until(async () => {
            const value = await status()
            if (value?.phase === 'failed') throw Error(`Failed: ${value.code}`)
            return value?.phase === 'ready' && value
        }, 'backend ready', 62000)
        try {
            if (!options.historical) await until(() => evaluate('!!window.__CONSTELLA_STARTUP__?.snapshot().marks.interactive'), 'interactive')
        } catch (error) {
            const state = await evaluate(`({startup: window.__CONSTELLA_STARTUP__?.snapshot(), visibility: document.visibilityState,
                mounted: !!document.querySelector('#app[data-v-app]'), height: document.querySelector('.home-view')?.offsetHeight})`).catch(() => null)
            console.error('[renderer]', state)
            throw error
        }
        const interactiveMs = performance.now() - start
        const readyMs = Number(output.match(/\[BackendRuntime\] readyMs ([\d.]+)/)?.[1])
        if (!options.historical) assert.ok(readyMs && pid(), 'Missing runtime telemetry')
        const origin = `http://127.0.0.1:${ready.port}`
        const health = await (await fetch(origin + ready.apiPrefix + '/health')).json()
        if (!options.historical) {
            assert.ok(ready.instanceId)
            assert.equal(ready.instanceId, health.data.instanceId)
        }
        const metrics = options.memory ? memory(child.pid, pid()) : {}
        await callback?.({ ready, origin, evaluate, pid, status })
        if (options.crash) child.kill()
        else await evaluate('setTimeout(()=>window.electron.close(), 50);true')
        await until(() => child.exitCode !== null || child.signalCode, 'app exit', 16000)
        await until(() => !alive(pid()), 'backend exit', 14000)
        await closed
        if (!options.crash) {
            assert.equal(child.exitCode, 0)
            if (!options.historical) assert.match(output.split('[BackendRuntime] exit').at(-1), /"clean":true,"forced":false,"acknowledged":true/)
        }
        const released = await listen(ready.port)
        released.close()
        return { readyMs, interactiveMs, ...metrics }
    } catch (error) {
        console.error(output.split('\n').filter(line => /BackendRuntime|\[Startup\]|\[Backend Error\]|Error:/.test(line)).slice(-15).join('\n'))
        throw error
    } finally {
        cdp?.close()
        stop(child)
    }
}
module.exports = { session, listen, until, alive }
