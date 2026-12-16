const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { temporaryDirectory, spawnTestProcess, stop } = require('../test-support/test-runtime.cjs')
const { version } = require('../../package.json')

const web = path.resolve(__dirname, '../..')

async function run() {
    const scratch = temporaryDirectory('plugin-integration')
    const sample = 'notice-card-plugin.constella-plugin'
    const archive = fs.readFileSync(path.join(web, 'examples/plugins', sample))
    assert.equal(createHash('sha256').update(archive).digest('hex'), '88f66369bfc6a9d5e9c243ff10fece9e4da04a4775177c425eba3f88d6171b9c')
    fs.writeFileSync(path.join(scratch, sample), archive)
    fs.mkdirSync(path.join(scratch, 'dist-electron'))
    for (const entry of ['main.js', 'preload.js']) {
        const file = path.join('dist-electron', entry)
        assert(fs.existsSync(path.join(web, file)), 'Build the desktop app first with npm run build')
        fs.copyFileSync(path.join(web, file), path.join(scratch, file))
    }
    fs.copyFileSync(path.join(__dirname, 'bootstrap.mjs'), path.join(scratch, 'bootstrap.mjs'))
    fs.copyFileSync(path.resolve(__dirname, '../plugin-isolation-prototype/observeTasks.cjs'), path.join(scratch, 'observeTasks.cjs'))
    fs.writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({
        name: 'constella-plugin-integration', version, type: 'module', main: 'bootstrap.mjs'
    }))

    const { build } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    await build({
        configFile: false, root: __dirname, base: './', publicDir: false, envDir: false,
        logLevel: 'error', cacheDir: path.join(scratch, 'vite'), plugins: [vue()],
        define: { __APP_VERSION__: JSON.stringify(version), __INTLIFY_JIT_COMPILATION__: true },
        resolve: { alias: {
            '@/composables/useCanvasRoom': path.resolve(__dirname, '../plugin-isolation-prototype/canvas.js'),
            '@/services/api': path.resolve(__dirname, '../validate-hover-preview-view-api.ts'),
            '@': path.join(web, 'src'), '@muyajs/core': path.join(web, 'vendor/muya/src/index.ts')
        } },
        build: { outDir: path.join(scratch, 'dist'), minify: false, modulePreload: false }
    })

    const env = { ...process.env, SKIP_BACKEND: 'true', TEMP: scratch, TMP: scratch }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.VITE_DEV_SERVER_URL
    delete env.PSModulePath
    const child = spawnTestProcess(require('electron'), [
        scratch, '--user-data-dir=' + path.join(scratch, 'profile'), '--disable-background-networking'
    ], { env, cwd: web, windowsHide: true, stdio: 'inherit' })
    const timeout = setTimeout(() => {
        console.error('Electron plugin integration timed out')
        stop(child)
    }, 240000)
    try {
        const [code] = await once(child, 'close')
        assert.equal(code, 0, 'Electron plugin integration failed')
        const result = fs.readFileSync(path.join(scratch, 'result.json'), 'utf8')
        const output = path.join(web, '.cache', 'plugin-isolation-integration')
        fs.mkdirSync(output, { recursive: true })
        const report = path.join(output, Date.now() + '.json')
        fs.writeFileSync(report, result, { flag: 'wx' })
        console.log(result, '\n' + report)
    } finally {
        clearTimeout(timeout)
        stop(child)
    }
}

run().catch(error => {
    console.error(error)
    process.exitCode = 1
})
