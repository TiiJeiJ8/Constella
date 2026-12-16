// Build an isolated runtime, never an application installer or release archive.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
const { builtinModules } = require('node:module')
const { loadContext } = require('./run-context.cjs')
const { captureSources, sourceDifferences, web, workspace } = require('./source-manifest.cjs')

async function buildRuntime(context) {
    const { runtime, buildRoot } = context
    fs.mkdirSync(path.dirname(buildRoot), { recursive: true })
    fs.mkdirSync(buildRoot) // A completed or failed build is never overwritten.
    if (context.kind === 'regression' && !context.buildContextFile) {
        require('./test-runtime.cjs').createRunDirectory(runtime)
    }
    const manifest = captureSources()
    manifest.batchId = context.batchId
    manifest.buildId = context.buildId
    fs.writeFileSync(path.join(buildRoot, 'source-before.json'), JSON.stringify(manifest, null, 2))
    for (const repo of ['web', 'server', 'docs']) {
        const cwd = path.join(workspace, repo)
        if (fs.existsSync(cwd)) fs.writeFileSync(path.join(buildRoot, repo + '-before.diff'), cp.execFileSync('git', ['diff', '--binary'], { cwd, windowsHide: true }))
    }
    const { build, loadConfigFromFile } = await import('vite')
    const { config } = await loadConfigFromFile({ command: 'build', mode: 'production' }, undefined, web)
    config.plugins = config.plugins.flat(Infinity).filter(plugin => plugin && !['vite-plugin-electron', 'startup-build-report'].includes(plugin.name))
    await build({ ...config, root: web, configFile: false,
        build: { ...config.build, outDir: path.join(runtime, 'web/dist'), emptyOutDir: true } })
    const electron = entry => build({ configFile: false, root: web, publicDir: false,
        build: { lib: { entry: path.join(web, 'electron', entry + '.ts'), formats: [entry === 'preload' ? 'cjs' : 'es'], fileName: () => entry + '.js' },
            outDir: path.join(runtime, 'web/dist-electron'), emptyOutDir: false,
            rollupOptions: { external: ['electron', ...builtinModules, ...builtinModules.map(name => 'node:' + name)] } },
        resolve: { browserField: false, conditions: ['node'], mainFields: ['module', 'jsnext:main', 'main'] },
        define: { 'process.env': 'process.env' } })
    await electron('main')
    await electron('preload')
    const version = JSON.parse(fs.readFileSync(path.join(web, 'package.json'), 'utf8')).version
    fs.writeFileSync(path.join(runtime, 'web/package.json'), JSON.stringify({ type: 'module', main: 'dist-electron/main.js', version, name: 'constella-interaction-review' }))
    const tsc = cp.spawnSync(process.execPath, [path.join(workspace, 'server/node_modules/typescript/bin/tsc'), '--outDir', path.join(runtime, 'server/dist')],
        { cwd: path.join(workspace, 'server'), encoding: 'utf8', windowsHide: true })
    fs.writeFileSync(path.join(buildRoot, 'server-build.log'), (tsc.stdout || '') + (tsc.stderr || ''))
    if (tsc.status !== 0) throw Error('Isolated server build failed; see server-build.log')
    fs.writeFileSync(path.join(runtime, 'server/dist/package.json'), JSON.stringify({ type: 'commonjs' }))
    fs.symlinkSync(path.join(workspace, 'server/node_modules'), path.join(runtime, 'server/node_modules'), 'junction')
    const after = captureSources()
    fs.writeFileSync(path.join(buildRoot, 'source-after.json'), JSON.stringify(after, null, 2))
    const changed = sourceDifferences(manifest, after)
    if (changed.length) throw Error('Product source changed while building: ' + changed.join(', '))
    const result = { passed: true, batchId: context.batchId, buildId: context.buildId,
        sourceFiles: Object.keys(manifest.sources).length, toolFiles: Object.keys(manifest.tools).length,
        runtime, at: new Date().toISOString(), changed,
        checks: { renderer: true, electronMain: true, electronPreload: true, serverTypeScript: true, vueTypeCheck: false },
        scope: 'Independent production renderer, main/preload and isolated real server over HTTP; not installer or native Windows input.' }
    fs.writeFileSync(path.join(buildRoot, 'build-result.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify({ passed: true, contextFile: context.contextFile, runtime, sourceFiles: result.sourceFiles }))
    return result
}
async function ensureBuild(context) {
    if (!context.buildContextFile && !fs.existsSync(path.join(context.buildRoot, 'build-result.json'))) return buildRuntime(context)
    require('./source-manifest.cjs').verifyBuild(context)
    if (!fs.existsSync(context.runtime)) throw Error('Selected runtime unavailable. Use a review build or CONSTELLA_KEEP_TEST_RUNTIME=1 when creating a reusable regression build.')
}
module.exports = { buildRuntime, ensureBuild }
if (require.main === module) buildRuntime(loadContext()).catch(error => { console.error(error); process.exitCode = 1 })
