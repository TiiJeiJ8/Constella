const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const web = path.resolve(__dirname, '../..')
const workspace = path.dirname(web)
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const uniqueId = label => `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`
// Repeated human labels and timestamps can exhaust Chromium's Windows profile path budget.
const compactId = prefix => `${prefix}-${crypto.randomBytes(5).toString('hex')}`
function safeId(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value)) throw Error('Invalid run identifier')
    return value
}
function saveContext(context) {
    fs.mkdirSync(path.dirname(context.contextFile), { recursive: true })
    fs.writeFileSync(context.contextFile, JSON.stringify(context, null, 2) + '\n', { flag: 'wx' })
    return context
}
function createContext(options = {}) {
    const kind = options.kind || 'review'
    const batchId = safeId(options.batchId || (kind === 'regression' ? compactId('b') : uniqueId('review')))
    const base = path.resolve(options.base || (kind === 'regression'
        ? path.join(web, '.cache/regressions', safeId(options.testName || 'application'), batchId)
        : path.join(web, '.cache/interaction-review', batchId)))
    const buildId = safeId(options.buildId || (kind === 'regression' ? compactId('build') : uniqueId('build')))
    const buildRoot = options.buildContext ? options.buildContext.buildRoot : path.join(base, 'builds', buildId)
    return saveContext({ schemaVersion: 1, kind, batchId, buildId, runId: null,
        ...(kind === 'regression' ? { testName: safeId(options.testName || 'application') } : {}),
        createdAt: new Date().toISOString(), contextFile: path.join(base, 'context.json'),
        web, workspace, base, batchRoot: base, buildRoot, runtime: path.join(buildRoot, 'runtime'), runRoot: base,
        ...(options.buildContext ? { buildContextFile: options.buildContext.contextFile } : {}),
        deliver: path.join(base, 'delivery'), verificationRoot: path.join(base, 'verification'),
        applicationVersion: readJson(path.join(web, 'package.json')).version,
        nativeInput: 'unavailable; CDP actions are not Windows native input' })
}
function explicitContextFile() {
    return process.argv.find(value => value.startsWith('--context='))?.slice('--context='.length) || process.env.CONSTELLA_REVIEW_CONTEXT
}
function validateContext(context, contextFile) {
    if (context.schemaVersion !== 1) throw Error('Unsupported review context schema')
    for (const key of ['workspace', 'web', 'base', 'batchRoot', 'buildRoot', 'runtime', 'runRoot', 'deliver', 'verificationRoot']) {
        if (typeof context[key] !== 'string' || !path.isAbsolute(context[key])) throw Error(`Context requires absolute ${key}`)
    }
    for (const key of ['buildRoot', 'runtime', 'runRoot', 'deliver', 'verificationRoot']) {
        if (['buildRoot', 'runtime'].includes(key) && context.buildContextFile) {
            const source = readJson(context.buildContextFile)
            if (source[key] !== context[key]) throw Error(`Context ${key} differs from its selected build`)
            continue
        }
        const relative = path.relative(context.base, context[key])
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw Error(`Context ${key} escapes its batch directory`)
    }
    return { ...context, contextFile: path.resolve(contextFile) }
}
let defaultContext
function loadContext(options = {}) {
    const file = options.contextFile || explicitContextFile()
    if (file) return validateContext(readJson(path.resolve(file)), file)
    if (options.requireExplicit) throw Error('Pass --context=<absolute context.json> or CONSTELLA_REVIEW_CONTEXT')
    defaultContext ||= createContext(options)
    return defaultContext
}
function createRunContext(parent, options = {}) {
    const runId = safeId(options.runId || (parent.kind === 'regression' ? compactId('r') : uniqueId(options.label || 'run')))
    const runRoot = path.join(parent.base, 'runs', runId)
    return saveContext({ ...parent, runId, parentContextFile: parent.contextFile,
        ...(options.label ? { runLabel: options.label } : {}),
        createdAt: new Date().toISOString(), contextFile: path.join(runRoot, 'context.json'),
        runRoot, deliver: path.join(runRoot, 'delivery'), verificationRoot: path.join(runRoot, 'verification') })
}
function scenePath(context, label) {
    return path.join(context.runRoot, 'scenes', context.kind === 'regression' ? compactId('s') : uniqueId(label))
}
function regressionContext(testName) {
    const selected = explicitContextFile() ? loadContext({ requireExplicit: true }) : null
    const context = createContext({ kind: 'regression', testName, ...(selected ? { buildId: selected.buildId, buildContext: selected } : {}) })
    return createRunContext(context, { label: safeId(testName) })
}
module.exports = { createContext, loadContext, createRunContext, regressionContext, scenePath, readJson, uniqueId }
