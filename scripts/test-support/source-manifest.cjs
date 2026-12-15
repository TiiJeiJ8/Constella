const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const web = path.resolve(__dirname, '../..'), workspace = path.dirname(web)
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
function tree(dir) {
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory()
        ? tree(path.join(dir, item.name)) : item.isFile() ? [path.join(dir, item.name)] : [])
}
function captureSources() {
    const sources = {}, tools = {}, repositories = {}
    const groups = { web: ['src', 'electron', 'vendor/muya/src', 'public'], server: ['src', 'config'] }
    for (const repo of ['web', 'server']) {
        const dir = path.join(workspace, repo)
        const files = groups[repo].flatMap(name => tree(path.join(dir, name)))
        files.push(...['package.json', 'package-lock.json', 'tsconfig.json'].map(name => path.join(dir, name)))
        if (repo === 'web') files.push(...['index.html', 'vite.config.ts', 'tsconfig.app.json', 'tsconfig.node.json'].map(name => path.join(dir, name)))
        for (const file of files.filter(fs.existsSync)) sources[path.relative(workspace, file).replaceAll('\\', '/')] = hash(file)
        for (const file of tree(path.join(dir, 'scripts'))) tools[path.relative(workspace, file).replaceAll('\\', '/')] = hash(file)
    }
    for (const repo of ['web', 'server', 'docs']) {
        const cwd = path.join(workspace, repo)
        if (!fs.existsSync(cwd)) continue
        const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim()
        repositories[repo] = { head: git(['rev-parse', 'HEAD']), status: git(['status', '--porcelain']) }
    }
    return { createdAt: new Date().toISOString(), repositories, sources, tools,
        scope: 'Product source, entry/public/build configuration, manifests and executing tool source; no private user data.' }
}
function sourceDifferences(before, after, includeTools = false) {
    const keys = new Set([...Object.keys(before.sources), ...Object.keys(after.sources)])
    const changed = [...keys].filter(key => before.sources[key] !== after.sources[key])
    if (includeTools) for (const key of new Set([...Object.keys(before.tools || {}), ...Object.keys(after.tools || {})])) {
        if (before.tools?.[key] !== after.tools?.[key]) changed.push(key)
    }
    return changed
}
function verifyBuild(context) {
    const file = path.join(context.buildRoot, 'source-before.json')
    if (!fs.existsSync(file) || !fs.existsSync(path.join(context.buildRoot, 'build-result.json'))) {
        throw Error(`Build this context before launching: node scripts/interaction-review/build-runtime.cjs --context=${context.contextFile}`)
    }
    const build = JSON.parse(fs.readFileSync(file, 'utf8'))
    const changed = sourceDifferences(build, captureSources())
    if (changed.length) throw Error('Product source differs from this build; create a new build context: ' + changed.join(', '))
    const result = JSON.parse(fs.readFileSync(path.join(context.buildRoot, 'build-result.json'), 'utf8'))
    if (!result.passed) throw Error('The selected build did not pass')
}
module.exports = { web, workspace, hash, tree, captureSources, sourceDifferences, verifyBuild }
