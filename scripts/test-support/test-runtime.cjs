const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const cache = path.resolve(__dirname, '../../.cache')
const scratch = path.join(cache, 'test-runtime')
const owned = new Map()
const children = new Set()

function spawnTestProcess(...args) {
    const child = spawn(...args)
    children.add(child)
    child.once('close', () => children.delete(child))
    return child
}

function stop(child) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null || child.killed) return
    if (process.platform === 'win32') {
        const result = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        if (result.status === 0) children.delete(child)
    } else child.kill('SIGTERM')
}

function launchEdge(port, url, log, options = []) {
    const profile = temporaryDirectory('edge')
    return spawnTestProcess('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
        '--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
        '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-background-mode', '--disable-component-update', ...options, url
    ], { windowsHide: true, stdio: ['ignore', log, log] })
}

function checkParent(directory) {
    const parent = path.dirname(directory)
    if (!directory.startsWith(cache + path.sep) || path.relative(parent, fs.realpathSync.native(parent))) {
        throw Error(`Unsafe test runtime path: ${directory}`)
    }
}

function createRunDirectory(target) {
    const directory = path.resolve(target)
    checkParent(directory)
    fs.mkdirSync(directory)
    return remember(directory)
}

function remember(directory) {
    if (!owned.size) process.once('exit', release)
    owned.set(directory, fs.lstatSync(directory, { bigint: true }))
    return directory
}

function temporaryDirectory(label) {
    if (!/^[a-z][a-z0-9-]*$/.test(label)) throw Error('Invalid temporary directory label')
    fs.mkdirSync(cache, { recursive: true })
    checkParent(scratch)
    fs.mkdirSync(scratch, { recursive: true })
    const prefix = path.join(scratch, label + '-')
    checkParent(prefix)
    return remember(fs.mkdtempSync(prefix))
}

function release() {
    for (const child of children) stop(child)
    for (const [directory, original] of owned) {
        if (process.env.CONSTELLA_KEEP_TEST_RUNTIME === '1') {
            console.error('[test-runtime] retained:', directory)
            continue
        }
        try {
            checkParent(directory)
            const current = fs.lstatSync(directory, { bigint: true, throwIfNoEntry: false })
            if (!current) continue
            if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino || current.birthtimeNs !== original.birthtimeNs) {
                throw Error('Directory was replaced')
            }
            fs.rmSync(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
        } catch (error) {
            console.error('[test-runtime] cleanup failed:', directory, error.message)
            process.exitCode ||= 1
        }
    }
}

module.exports = { temporaryDirectory, createRunDirectory, launchEdge, spawnTestProcess, stop }
