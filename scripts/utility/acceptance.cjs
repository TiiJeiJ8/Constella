const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const { session, until, alive, listen } = require('./desktop.cjs')
const { web, hash } = require('./native.cjs')
const { inventory } = require('../validate-product-packages.cjs')
const dataset = require('./dataset.cjs')

function shortcuts(name) {
    const command = `$shell = New-Object -ComObject WScript.Shell; foreach ($place in 'DesktopDirectory','Programs') {
        $file = Join-Path ([Environment]::GetFolderPath($place)) ($env:CHECK_SHORTCUT + '.lnk')
        if (Test-Path -LiteralPath $file) { $shell.CreateShortcut($file).TargetPath } else { '-' }
    }`
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.UTF8Encoding]::new();' + command], {
        windowsHide: true, encoding: 'utf8', env: { ...process.env, CHECK_SHORTCUT: name }
    }).trim().split(/\r?\n/)
}
async function installed(work, current, check, choices = 'none') {
    const { guid, setup, executableName } = current
    const keys = [`Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`, `Software\\${guid}`]
    const existing = () => ['HKCU', 'HKLM'].some(hive => keys.some(key => ['32', '64'].some(view => {
        const result = spawnSync('reg.exe', ['query', `${hive}\\${key}`, `/reg:${view}`], { windowsHide: true })
        if (result.error) throw result.error
        return result.status === 0
    })))
    assert.ok(!existing(), 'Candidate registration already exists; refusing to replace it')
    const name = path.basename(executableName, '.exe')
    assert.equal(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'if (Get-Process -Name $env:TEST_PRODUCT -ErrorAction SilentlyContinue) { "running" }'],
    { env: { ...process.env, TEST_PRODUCT: name }, windowsHide: true, encoding: 'utf8' }).trim(), '', 'Close the application before testing')
    assert.deepEqual(shortcuts(name), ['-', '-'], 'Existing shortcuts; refusing to replace them')
    const destination = path.join(work, `安装 目录 ${choices}`, name)
    assert.ok(!fs.existsSync(destination))
    const run = (exe, args) => execFileSync(exe, args, { windowsHide: true, windowsVerbatimArguments: true, timeout: 120000, stdio: 'inherit' })
    const exe = path.join(destination, executableName)
    const uninstaller = path.join(destination, `Uninstall ${executableName}`)
    try {
        const flags = []
        if (choices === 'both' || choices === 'desktop') flags.push('--desktop-shortcut')
        if (choices === 'both' || choices === 'menu') flags.push('--start-menu-shortcut')
        run(setup, ['/S', '/currentuser', ...flags, `/D=${destination}`])
        assert.ok(fs.existsSync(exe) && fs.existsSync(uninstaller) && existing(), 'Installation not confirmed')
        assert.equal(fs.realpathSync.native(destination), destination)
        assert.equal(hash(exe), hash(current.exe))
        assert.deepEqual(shortcuts(name), ['desktop', 'menu'].map(kind => choices === 'both' || choices === kind ? exe : '-'))
        assert.equal(fs.existsSync(path.join(destination, 'resources/node-runtime')), current.runtime === 'node')
        return await check?.(exe)
    } finally {
        if (fs.existsSync(uninstaller) && fs.realpathSync.native(destination) === destination) {
            run(uninstaller, ['/S', `_?=${destination}`])
            await until(() => !fs.existsSync(exe) && !existing(), 'silent uninstall')
            assert.deepEqual(shortcuts(name), ['-', '-'], 'Shortcut remained after uninstall')
        }
    }
}
function copyProfile(source, destination) {
    fs.mkdirSync(destination)
    fs.cpSync(path.join(source, 'backend'), path.join(destination, 'backend'), { recursive: true })
    for (const name of ['jwt-key-v1.json', 'config.local.yaml']) {
        const entry = path.join(source, name)
        if (fs.existsSync(entry)) fs.cpSync(entry, path.join(destination, name))
    }
}
async function defaultRoundtrip(work, previous, current) {
    const data = dataset()
    const original = path.join(work, 'default-original')
    const upgraded = path.join(work, 'default-upgraded')
    const restored = path.join(work, 'default-restored')
    await session(previous.exe, original, context => data(context, 'original'))
    copyProfile(original, upgraded)
    await session(current.exe, upgraded, context => data(context, 'upgraded'))
    copyProfile(upgraded, restored)
    await session(previous.exe, restored, context => data(context))
    return [previous.summary.electron, current.summary.electron, previous.summary.electron]
}
async function identity({ ready, evaluate }) {
    const id = JSON.stringify(ready.instanceId)
    const services = await evaluate(`window.electron.discoverLanServers(1800).then(items=>items.filter(item=>item.instanceId===${id}))`)
    assert.equal(services.length, 1, 'mDNS must identify one service')
    assert.equal(services[0].port, ready.port)
    await until(() => evaluate(`document.querySelectorAll('.discovery-pill[data-server-id="${ready.instanceId}"]').length===1`), 'one home pill')
}
async function recovery(work, exe) {
    const profile = path.join(work, 'recovery')
    const conflict = await listen(0, '0.0.0.0')
    try {
        await session(exe, profile, async ({ status, evaluate, pid }) => {
            const previous = await status()
            const old = pid()
            process.kill(old)
            await until(async () => !alive(old) && (await status()).phase === 'failed', 'backend crash')
            await evaluate('Promise.all([window.electron.retryBackend(),window.electron.retryBackend()])')
            await until(async () => (await status()).phase === 'ready', 'manual retry')
            assert.equal(Number((await status()).generation), Number(previous.generation) + 1)
            assert.notEqual(pid(), old)
        }, { port: conflict.address().port, conflict })
    } finally { if (conflict.listening) conflict.close() }
    await session(exe, profile, null, { crash: true })
    await session(exe, profile)
}
function desktopUI(work, kind, exe) {
    const env = { ...process.env, CONSTELLA_DESKTOP_EVIDENCE: work, CONSTELLA_EXPECT_BACKEND_ACK: '1' }
    execFileSync(process.execPath, [path.join(web, 'scripts/validate-desktop.cjs'), kind, exe],
        { env, stdio: 'inherit', windowsHide: true, timeout: 300000 })
    const report = JSON.parse(fs.readFileSync(path.join(work, `desktop-${kind}-latest.json`)))
    assert.ok(report.passed)
    return Object.keys(report).filter(key => report[key] === true)
}
async function samples(work, groups, save) {
    const rows = []
    for (let index = 0; index < 5; index++) {
        for (const warm of [false, true]) {
            for (const group of index % 2 ? ['B', 'A'] : ['A', 'B']) {
                const metrics = await session(groups[group], path.join(work, `sample-${group}-${index}`), null, { memory: true })
                assert.equal(metrics.backendExe.toLowerCase() === 'node.exe', group === 'A')
                rows.push({ group, index, warm, ...metrics })
                save('samples', rows)
            }
        }
    }
    const summary = {}
    for (const group of ['A', 'B']) for (const warm of [false, true]) {
        const batch = rows.filter(row => row.group === group && row.warm === warm)
        const result = summary[group + (warm ? '-warm' : '-fresh')] = {}
        for (const metric of ['readyMs', 'interactiveMs', 'backendWorking', 'backendPrivate', 'treeWorking', 'treePrivate']) {
            const values = batch.map(row => row[metric]).sort((left, right) => left - right)
            result[metric] = { median: values[2], max: values[4] }
        }
    }
    save('statistics', summary)
}
async function acceptance({ work, baseline, previous, current, save, target }) {
    const results = { passed: false }
    const tasks = {
        roundtrip: async () => {
            const data = dataset()
            for (const [exe, edit] of [[baseline.exe, 'initial'], [current.exe, 'update'], [baseline.exe, null]]) {
                await session(exe, path.join(work, 'roundtrip'), context => data(context, edit))
            }
        },
        discovery: () => session(current.exe, path.join(work, 'discovery'), identity),
        recovery: () => recovery(work, current.exe),
        installation: () => installed(work, current, async exe => {
            const files = inventory(path.dirname(exe)).filter(item => item.path !== `Uninstall ${current.executableName}`)
            assert.deepEqual(files, current.installerFiles, 'Installed files differ from the verified installer')
            results.installedFiles = files.length
            await session(exe, path.join(work, 'nsis-profile'))
            results.installerUI = desktopUI(work, 'installer', exe)
        }, 'both'),
        menuOnly: () => installed(work, current, null, 'menu'),
        desktopOnly: () => installed(work, current, null, 'desktop'),
        noShortcuts: () => installed(work, current),
        pdf: () => {
            const output = path.join(work, 'pdf')
            execFileSync(process.execPath, [path.join(web, 'scripts/validate-electron-pdf-output.cjs'), target.exe, output], { windowsHide: true, stdio: 'inherit', timeout: 95000 })
            const report = JSON.parse(fs.readFileSync(path.join(output, 'result.json')))
            assert.equal(report.electron, target.version)
            assert.ok(report.passed)
            return { electron: report.electron, passed: report.results.length }
        },
        zipUI: () => desktopUI(work, 'zip', current.exe),
        measurements: () => samples(work, { A: baseline.exe, B: current.exe }, save)
    }
    if (previous) tasks.defaultRoundtrip = () => defaultRoundtrip(work, previous, current)
    const errors = []
    for (const [name, task] of Object.entries(tasks)) {
        console.log('[acceptance]', name)
        try { results[name] = await task() || true }
        catch (error) { results[name] = false; errors.push(error); console.error(error.message) }
        save('acceptance', results)
    }
    if (errors.length) throw new AggregateError(errors, 'Acceptance incomplete')
    return results
}
module.exports = Object.assign(acceptance, { installed, shortcuts, identity, recovery, desktopUI, samples, copyProfile })
