const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { EventEmitter, once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { spawnTestProcess } = require('../test-support/test-runtime.cjs')

const root = path.resolve(__dirname, '../..')
const pluginId = 'dev.constella.notice-card'
const archiveHash = '88f66369bfc6a9d5e9c243ff10fece9e4da04a4775177c425eba3f88d6171b9c'

function compileCatalog() {
    const main = fs.readFileSync(path.join(root, 'electron/main.ts'), 'utf8')
    function section(start, stop) {
        const begin = main.indexOf(start)
        const end = main.indexOf(stop, begin)
        assert(begin >= 0 && end > begin, 'Plugin catalog source changed: ' + start)
        return main.slice(begin, end)
    }
    const source = [
        fs.readFileSync(path.join(root, 'src/plugins/package.ts'), 'utf8'),
        section('const PLUGIN_SCAN_DIR', 'const MAX_CLIPBOARD_IMAGE_BYTES'),
        section('const developmentPluginDiagnostics', 'const TARGET_MIN_NATIVE_WINDOW_WIDTH'),
        section('function ensureDir(', 'function createWindow('),
        'export { installPluginPackageInternal, addDevelopmentPluginInternal, extractArchiveToDirectory,',
        'listInstalledPluginsInternal, listDevelopmentPluginsInternal, updateInstalledPluginEnabledState,',
        'updateDevelopmentPluginEnabledState, stopDevelopmentPluginWatcher }'
    ].join('\n')
    return new vm.Script(ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, { filename: 'prototype-catalog.js' })
}

module.exports = async function createCatalog(scratch) {
    const runtime = path.join(root, '.cache/test-runtime')
    assert(path.resolve(scratch).startsWith(runtime + path.sep))
    assert.equal(path.relative(path.dirname(scratch), fs.realpathSync.native(path.dirname(scratch))), '')
    fs.mkdirSync(scratch, { recursive: true })
    assert.equal(path.relative(scratch, fs.realpathSync.native(scratch)), '')
    const directory = fs.mkdtempSync(path.join(scratch, 'catalog-'))
    const filename = 'notice-card-plugin.constella-plugin'
    const bytes = fs.readFileSync(path.join(root, 'examples/plugins', filename))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), archiveHash)
    const archive = path.join(directory, filename)
    fs.writeFileSync(archive, bytes, { flag: 'wx' })

    const catalog = compileCatalog()
    const events = new EventEmitter()
    const env = { ...process.env, TEMP: directory, TMP: directory }
    delete env.PSModulePath
    function open(source) {
        const api = {}
        catalog.runInNewContext({
            exports: api, fs, path, console, setTimeout, clearTimeout,
            process: { platform: process.platform }, os: { tmpdir: () => directory },
            spawn: (file, args, options) => spawnTestProcess(file, args, { ...options, env }),
            app: {
                getPath(name) {
                    assert.equal(name, 'userData')
                    return path.join(directory, source)
                },
                getVersion: () => require('../../package.json').version,
                getLocale: () => 'en-US'
            },
            dialog: { showMessageBox(options) {
                assert(options.message.includes('Notice Card Plugin'))
                return { response: 1 }
            } },
            mainWindow: { isDestroyed: () => false, webContents: { send: events.emit.bind(events) } }
        })
        return api
    }

    const installed = open('installed')
    const development = open('development')
    const devDir = path.join(directory, 'sample')
    const close = () => development.stopDevelopmentPluginWatcher(pluginId)
    try {
        const record = await installed.installPluginPackageInternal(null, archive)
        assert.equal(record.source, 'archive')
        assert.equal(record.id, pluginId)
        await development.extractArchiveToDirectory(archive, devDir)
        const added = await development.addDevelopmentPluginInternal(null, devDir)
        assert.equal(added.id, pluginId)
    } catch (error) {
        close()
        throw error
    }

    async function lookup(source, enabled) {
        assert(['installed', 'development'].includes(source))
        const records = source === 'installed'
            ? await installed.listInstalledPluginsInternal()
            : await development.listDevelopmentPluginsInternal()
        assert.equal(records.length, 1)
        assert.equal(records[0].id, pluginId)
        assert.equal(records[0].enabled, enabled)
        return records[0]
    }

    async function resource(source) {
        const record = await lookup(source, true)
        const read = file => fs.readFileSync(path.join(record.installDir || record.sourcePath, file), 'utf8')
        const node = record.manifest.nodes[0]
        assert.equal(node.kind, 'notice-card')
        const labels = {}
        for (const locale of ['zh-CN', 'en-US']) {
            labels[locale] = JSON.parse(read(record.manifest.i18n[locale])).canvas.nodeTypes[node.kind]
        }
        return { kind: node.kind, labels, renderer: read(node.renderer), editor: read(node.editor) }
    }

    return {
        resource, close,
        async toggle(source, enabled) {
            assert(['installed', 'development'].includes(source))
            if (source === 'installed') await installed.updateInstalledPluginEnabledState(pluginId, enabled)
            else await development.updateDevelopmentPluginEnabledState(pluginId, enabled)
            await lookup(source, enabled)
        },
        async reloadDevelopment() {
            const record = await lookup('development', true)
            const target = path.join(record.sourcePath, 'manifest.json')
            const [[event]] = await Promise.all([
                once(events, 'development-plugin-changed', { signal: AbortSignal.timeout(5000) }),
                fs.promises.utimes(target, new Date(), new Date())
            ])
            assert.equal(event.pluginId, pluginId)
            assert.equal(event.changedPath, target)
            await resource('development')
        }
    }
}
