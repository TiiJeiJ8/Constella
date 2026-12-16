// Exercise the real registration coordinator with controlled asynchronous
// catalogue boundaries. Renderer/editor imports are outside this seam.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const assert = require('node:assert/strict'), ts = require('typescript')
const root = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(root, 'src/plugins/register.ts'), 'utf8')
const glob = "import.meta.glob<any>('./**/index.ts', { eager: true })"
assert.ok(source.includes(glob), 'Registration discovery seam changed')
const aiGlob = "import.meta.glob('./**/ai.ts')"
assert.ok(source.includes(aiGlob), 'Built-in AI adapter discovery seam changed')
const code = ts.transpileModule(source.replace(glob, '__builtinModules').replace(aiGlob, '__aiModules'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const checks = []
function fixture() {
    const aiRegistry = {}
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'src/plugins/aiRegistry.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, { exports: aiRegistry })
    let release, reject, calls = 0, active = 0, maximum = 0, watchers = 0
    const catalogues = [], kinds = new Map()
    const registry = {
        clearPluginDiagnostics() {}, register(plugin) { kinds.set(plugin.meta.kind, plugin) },
        setBuiltinKinds() {}, get(kind) { return kinds.get(kind) }, setFallback() {},
        clear() { kinds.clear() }, getRegisteredKinds() { return [...kinds.keys()] },
        getPluginDiagnostics() { return [] }, subscribePluginDiagnostics() {}
    }
    const installed = {
        refreshDevelopmentPluginsCatalog() {
            calls++; active++; maximum = Math.max(maximum, active)
            return new Promise((resolve, fail) => {
                release = () => { active--; resolve([]) }
                reject = () => { active--; fail(Error('synthetic catalogue failure')) }
                catalogues.push({ release, reject })
            })
        },
        refreshDevelopmentPluginDiagnostics: async () => {}, refreshInstalledPluginsCatalog: async () => [],
        subscribeDevelopmentPluginChanges() { watchers++ }
    }
    const modules = {
        '@/locales': { i18n: { global: { t: key => key, mergeLocaleMessage() {} } } },
        '@/utils/useToast': { useToast: () => ({ info() {}, error() {} }) },
        './index': { pluginRegistry: registry }, './installed': installed,
        './aiRegistry': aiRegistry,
        './runtime': {
            registerDevelopmentPluginsRuntime: async () => {}, registerInstalledPluginsRuntime: async () => {},
            releasePluginResources: async () => { assert.equal(kinds.size, 0) }
        }
    }
    const exports = {}
    vm.runInNewContext(code, {
        exports, require(name) { assert.ok(modules[name], `Unexpected dependency ${name}`); return modules[name] },
        console: { log() {} }, localStorage: { getItem: () => '{}' },
        __builtinModules: { './blank/index.ts': { pluginPlugin: { meta: { kind: 'blank' } } } },
        __aiModules: {}
    }, { filename: 'actual-register.ts' })
    return { ...exports, catalogues, kinds, stats: () => ({ calls, active, maximum, watchers }) }
}
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
async function main() {
    const f = fixture(), initial = f.registerPlugins()
    assert.equal(f.registerPlugins(), initial)
    const refresh = f.reloadPlugins()
    assert.equal(f.reloadPlugins(), refresh)
    assert.equal(f.registerPlugins(), refresh, 'New callers must wait for queued refresh')
    assert.equal(f.stats().calls, 1, 'Refresh must not overlap initial catalogue')
    f.catalogues[0].release(); await initial; await tick()
    assert.equal(f.stats().calls, 2)
    f.catalogues[1].release(); await refresh
    assert.equal(f.stats().maximum, 1)
    assert.equal(f.stats().watchers, 1)
    assert.ok(f.kinds.has('blank'))
    await f.registerPlugins(); assert.equal(f.stats().calls, 2)
    checks.push('concurrent initial callers and queued refresh serialize; watcher binds once; final registry usable')
    const g = fixture(), failed = g.registerPlugins()
    const rejected = assert.rejects(failed, /synthetic catalogue failure/)
    g.catalogues[0].reject(); await rejected
    const retry = g.registerPlugins(); assert.notEqual(retry, failed)
    g.catalogues[1].release(); await retry
    assert.equal(g.stats().calls, 2); assert.ok(g.kinds.has('blank'))
    checks.push('failed initial catalogue can be explicitly retried without reusing rejected work')
    const report = { passed: true, at: new Date().toISOString(), checks,
        scope: 'actual register.ts coordinator; controlled catalogue/runtime boundaries, no installed external plugin execution' }
    const out = path.join(root, '.cache/startup-optimization/plugin-registration')
    fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
