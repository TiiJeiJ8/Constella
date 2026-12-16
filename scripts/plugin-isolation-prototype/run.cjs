const fs = require('node:fs')
const path = require('node:path')
const { once } = require('node:events')
const { temporaryDirectory, spawnTestProcess, stop } = require('../test-support/test-runtime.cjs')

const web = path.resolve(__dirname, '../..')
const scratch = temporaryDirectory('plugin-prototype')
const interactive = process.argv.includes('--interactive')

async function run() {
    const { build } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    await build({
        configFile: false, root: __dirname, base: './', publicDir: false, envDir: false,
        logLevel: 'error', cacheDir: path.join(scratch, 'vite'), plugins: [vue()],
        define: { __APP_VERSION__: JSON.stringify(require('../../package.json').version), __INTLIFY_JIT_COMPILATION__: true },
        resolve: { alias: {
            '@/composables/useCanvasRoom': path.join(__dirname, 'canvas.js'),
            '@/services/api': path.resolve(__dirname, '../validate-hover-preview-view-api.ts'),
            '@': path.join(web, 'src'), '@muyajs/core': path.join(web, 'vendor/muya/src/index.ts')
        } },
        build: { outDir: path.join(scratch, 'page'), minify: false, modulePreload: false }
    })
    const env = { ...process.env, CONSTELLA_PROTOTYPE_DIR: scratch }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawnTestProcess(require('electron'), [
        path.join(__dirname, 'main.cjs'), '--user-data-dir=' + path.join(scratch, 'profile'),
        '--disable-background-networking', ...(interactive ? ['--interactive'] : [])
    ], { env, cwd: web, windowsHide: true, stdio: 'inherit' })
    const timeout = interactive ? null : setTimeout(() => {
        console.error('Electron prototype timed out after 240 seconds')
        stop(child)
    }, 240000)
    try {
        const [code] = await once(child, 'close')
        if (code !== 0) throw Error('Electron prototype exited with code ' + code)
        if (interactive) return
        const result = fs.readFileSync(path.join(scratch, 'result.json'), 'utf8')
        const output = path.join(web, '.cache', 'plugin-isolation-prototype')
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
