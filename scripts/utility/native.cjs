const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const { execFileSync, spawnSync } = require('node:child_process')
const assert = require('node:assert/strict')
const prune = require('../prune-server-runtime.cjs')
const web = path.resolve(__dirname, '../..')
const server = path.resolve(web, '../server')
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const sqlite = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node'

function npm(cwd, ...args) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'inherit', windowsHide: true })
}
function install(source, destination, ...args) {
    fs.mkdirSync(destination)
    for (const name of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(source, name), path.join(destination, name))
    npm(destination, 'ci', '--no-fund', '--no-audit', '--prefer-offline', '--fetch-retries=2',
        '--registry=https://registry.npmjs.org', '--replace-registry-host=always', ...args)
    return createRequire(path.join(destination, 'package.json'))
}
function preflight() {
    assert.equal(`${process.platform}-${process.arch}`, 'win32-x64')
    const root = process.env['ProgramFiles(x86)']
    const vswhere = path.join(root, 'Microsoft Visual Studio/Installer/vswhere.exe')
    const output = (command, args) => execFileSync(command, args, { encoding: 'utf8', windowsHide: true }).trim()
    const python = output(process.env.PYTHON || 'python', ['--version'])
    const msvc = output(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationVersion'])
    const kits = path.join(root, 'Windows Kits/10/Include')
    const sdk = fs.readdirSync(kits).filter(version => fs.existsSync(path.join(kits, version, 'um/Windows.h'))).sort().pop()
    assert.ok(python && sdk && msvc, 'Requires Python, Windows SDK and MSVC x64')
    return { python, sdk, msvc }
}
function probe(target, runtime, work) {
    const scratch = fs.mkdtempSync(path.join(work, 'probe-'))
    const result = path.join(scratch, 'result.json')
    const env = { ...process.env, PROBE_RUNTIME: runtime, PROBE_DIR: scratch, PROBE_RESULT: result }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_PATH
    const child = spawnSync(target.exe, [path.join(__dirname, 'probe.cjs'), `--user-data-dir=${scratch}`],
        { env, cwd: scratch, windowsHide: true, timeout: 45000, encoding: 'utf8' })
    if (child.error) throw child.error
    if (!fs.existsSync(result)) throw Error(`No probe result: ${child.status} ${child.stderr}`)
    const report = read(result)
    if (!report.passed || child.status !== 0) throw Error(report.error || child.stderr)
    assert.equal(report.electron, target.version)
    assert.equal(report.abi, target.abi)
    return report
}
async function tools(work) {
    const requirements = preflight()
    const load = install(path.join(__dirname, 'toolchain'), path.join(work, 'tools'), '--ignore-scripts')
    const { rebuild } = await import(pathToFileURL(load.resolve('@electron/rebuild')))
    const { getAbi } = await import(pathToFileURL(load.resolve('node-abi')))
    return { requirements, rebuild, getAbi, load }
}
function upgradeInputs(work) {
    const source = path.join(work, 'upgrade-inputs')
    fs.mkdirSync(source)
    const production = read(path.join(server, 'package.json'))
    const lock = read(path.join(server, 'package-lock.json'))
    const upgrade = read(path.join(__dirname, 'upgrade/package-lock.json')).packages
    const version = upgrade['node_modules/better-sqlite3'].version
    production.dependencies['better-sqlite3'] = version
    lock.packages[''].dependencies['better-sqlite3'] = version
    for (const key of ['node_modules/better-sqlite3', 'node_modules/node-addon-api']) lock.packages[key] = upgrade[key]
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify(production))
    fs.writeFileSync(path.join(source, 'package-lock.json'), JSON.stringify(lock))
    return source
}
async function prepareLegacy(work, tool, tag = 0) {
    const directory = path.join(work, 'legacy')
    if (tag) return prepare(work, tool, createRequire(path.join(directory, 'package.json')), tag)
    const load = install(path.join(__dirname, 'legacy'), directory, '--ignore-scripts')
    execFileSync(process.execPath, [path.join(directory, 'node_modules/electron/install.js')], {
        cwd: directory, stdio: 'inherit', timeout: 240000, windowsHide: true,
        env: { ...process.env, electron_config_cache: path.join(work, 'downloads') }
    })
    return prepare(work, tool, load, tag)
}
async function prepare(work, tool, electron = require, tag = 0) {
    const version = electron('electron/package.json').version
    const target = { version, exe: electron('electron'), abi: tool.getAbi(version, 'electron') }
    console.log('Preparing Electron', version, 'ABI', target.abi)
    const runtime = path.join(work, `runtime-${tag}`)
    const start = performance.now()
    const upgrading = version === require('./upgrade/package.json').dependencies.electron
    install(upgrading ? upgradeInputs(work) : server, runtime, '--omit=dev', '--ignore-scripts')
    if (upgrading) {
        const prebuilt = path.join(runtime, 'node_modules/better-sqlite3/prebuilds')
        assert.equal(fs.realpathSync.native(prebuilt), prebuilt)
        assert.equal(path.dirname(runtime), work)
        fs.renameSync(prebuilt, path.join(work, 'unused-prebuilds'))
    }
    for (const name of ['dist', 'config']) fs.cpSync(path.join(server, name), path.join(runtime, name), { recursive: true })
    const headers = path.join(os.homedir(), '.electron-gyp')
    const header = path.join(headers, version, 'include/node/node.h')
    const library = path.join(headers, version, 'x64/node.lib')
    if (!fs.existsSync(header) || !fs.existsSync(library)) {
        execFileSync(process.execPath, [tool.load.resolve('node-gyp/bin/node-gyp.js'), 'install', `--target=${version}`,
            '--dist-url=https://electronjs.org/headers', `--devdir=${headers}`, '--arch=x64'], { stdio: 'inherit', windowsHide: true })
    }
    assert.ok(fs.existsSync(header) && fs.existsSync(library), 'Missing Electron SDK')
    const buildStart = performance.now()
    await tool.rebuild({ buildPath: runtime, electronVersion: version, arch: 'x64', onlyModules: ['better-sqlite3'], force: true, buildFromSource: true })
    const rebuildMs = Math.round(performance.now() - buildStart)
    const before = probe(target, runtime, work)
    const { removedFiles, removedBytes } = prune(runtime)
    const after = probe(target, runtime, work)
    assert.deepEqual(after, before)
    const binaries = fs.readdirSync(runtime, { recursive: true }).filter(name => /\.(node|dll)$/i.test(name))
    const manifest = { ...tool.requirements, platform: process.platform, arch: process.arch, before, after, rebuildMs,
        totalMs: Math.round(performance.now() - start), removedBytes, removedFiles,
        serverLock: hash(path.join(runtime, 'package-lock.json')), toolLock: hash(path.join(__dirname, 'toolchain/package-lock.json')),
        modules: Object.fromEntries(['better-sqlite3', 'classic-level', 'sharp'].map(name => [name, read(path.join(runtime, 'node_modules', name, 'package.json')).version])),
        binaries: Object.fromEntries(binaries.map(name => [name, hash(path.join(runtime, name))])) }
    return { runtime, target, manifest }
}
module.exports = { web, server, npm, install, hash, prepare, prepareLegacy, tools, probe, sqlite }
