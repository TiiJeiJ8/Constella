const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const pruneServerRuntime = require('./prune-server-runtime.cjs')

const webRoot = path.resolve(__dirname, '..')
const serverRoot = process.env.CONSTELLA_SERVER_ROOT
    ? path.resolve(webRoot, process.env.CONSTELLA_SERVER_ROOT)
    : path.resolve(webRoot, '..', 'server')
const runtimeRoot = path.join(webRoot, '.electron-server-runtime')
const runtimeNextRoot = path.join(webRoot, '.electron-server-runtime-next')
const runtimePrevRoot = path.join(webRoot, '.electron-server-runtime-prev')

function copyDir(from, to) {
    fs.cpSync(from, to, { recursive: true, force: true })
}

function copyFile(from, to) {
    fs.copyFileSync(from, to)
}

function run(command, args, cwd) {
    const result = spawnSync(command, args, {
        cwd,
        stdio: 'inherit',
        shell: process.platform === 'win32',
    })

    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(' ')} failed with code ${result.status || 1}`)
    }
}

function sleep(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function removeDirWithRetry(target, retries = 6, delayMs = 300) {
    if (![runtimeNextRoot, runtimePrevRoot].includes(path.resolve(target))) {
        throw new Error(`Unexpected cleanup path: ${target}`)
    }
    if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
        throw new Error(`Refusing to clean linked directory: ${target}`)
    }
    for (let i = 0; i < retries; i += 1) {
        try {
            fs.rmSync(target, { recursive: true, force: true })
            return
        } catch (error) {
            if (i === retries - 1) throw error
            sleep(delayMs * (i + 1))
        }
    }
}

function renameDirWithRetry(from, to, retries = 6, delayMs = 300) {
    const allowed = [runtimeRoot, runtimeNextRoot, runtimePrevRoot]
    if (!allowed.includes(path.resolve(from)) || !allowed.includes(path.resolve(to))) {
        throw new Error('Unexpected runtime rename path')
    }
    for (let i = 0; i < retries; i += 1) {
        try {
            fs.renameSync(from, to)
            return
        } catch (error) {
            if (i === retries - 1 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
            sleep(delayMs * (i + 1))
        }
    }
}

removeDirWithRetry(runtimeNextRoot)
removeDirWithRetry(runtimePrevRoot)
fs.mkdirSync(runtimeNextRoot, { recursive: true })

if (!fs.existsSync(serverRoot) || !fs.statSync(serverRoot).isDirectory()) {
    throw new Error(`[prepare-server-runtime] Backend root does not exist: ${serverRoot}`)
}

copyFile(path.join(serverRoot, 'package.json'), path.join(runtimeNextRoot, 'package.json'))
copyFile(path.join(serverRoot, 'package-lock.json'), path.join(runtimeNextRoot, 'package-lock.json'))
copyDir(path.join(serverRoot, 'dist'), path.join(runtimeNextRoot, 'dist'))
copyDir(path.join(serverRoot, 'config'), path.join(runtimeNextRoot, 'config'))

try {
    run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], runtimeNextRoot)
} catch (error) {
    throw new Error(`[prepare-server-runtime] Production dependency installation failed; previous runtime preserved. ${error.message}`)
}

pruneServerRuntime(runtimeNextRoot)

const bundledNode = path.join(webRoot, '.electron-node-runtime/win-x64/node.exe')
if (process.platform === 'win32' && process.arch === 'x64') {
    if (!fs.existsSync(bundledNode)) throw new Error('Prepare bundled Node before validating the server runtime')
    run(bundledNode, [path.join(__dirname, 'verify-native-runtime.cjs'), runtimeNextRoot], webRoot)
}

if (fs.existsSync(runtimeRoot)) {
    renameDirWithRetry(runtimeRoot, runtimePrevRoot)
}
try {
    renameDirWithRetry(runtimeNextRoot, runtimeRoot)
} catch (error) {
    if (!fs.existsSync(runtimeRoot) && fs.existsSync(runtimePrevRoot)) {
        renameDirWithRetry(runtimePrevRoot, runtimeRoot)
    }
    throw error
}
removeDirWithRetry(runtimePrevRoot)
