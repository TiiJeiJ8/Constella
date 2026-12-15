const fs = require('node:fs'), path = require('node:path')
const { spawn } = require('node:child_process')
const { createContext, loadContext } = require('../test-support/run-context.cjs')
const workflow = require('./workflows/v1.5.0.json')
const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3)
function execute(command, args, context) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: context.web, stdio: 'inherit', windowsHide: true,
            env: { ...process.env, CONSTELLA_REVIEW_CONTEXT: context.contextFile } })
        child.once('error', reject)
        child.once('exit', code => resolve(code === null ? 1 : code))
    })
}
async function record(context, set) {
    const tasks = workflow.sets[set]
    if (!tasks) throw Error('Unknown workflow set: ' + set)
    const results = []
    const queueFile = path.join(context.verificationRoot, 'workflow-' + Date.now() + '.json')
    fs.mkdirSync(path.dirname(queueFile), { recursive: true })
    for (const args of tasks) {
        const startedAt = new Date().toISOString()
        const exitCode = await execute(process.execPath, [path.join(__dirname, args[0]), ...args.slice(1)], context)
        results.push({ command: args, startedAt, finishedAt: new Date().toISOString(), exitCode })
        fs.writeFileSync(queueFile, JSON.stringify({ batchId: context.batchId, set, results }, null, 2))
        if (exitCode !== 0 && !process.argv.includes('--continue-on-error')) throw Error(`Recording failed: ${args.join(' ')} (${exitCode})`)
    }
    return results
}
async function main() {
    const stage = process.argv[2]
    if (stage === '--list') { console.log(JSON.stringify(workflow, null, 2)); return }
    if (!stage || stage === '--help') {
        console.log('Stages: prepare | build | record --set=remaining | assemble | verify | package\nPass --context=<absolute context.json> after prepare; no stage launches without an explicit choice.')
        return
    }
    if (stage === 'prepare') {
        const context = createContext({ batchId: option('batch'), buildId: option('build') })
        console.log(JSON.stringify({ contextFile: context.contextFile, batchId: context.batchId, buildId: context.buildId }))
        return
    }
    const context = loadContext({ requireExplicit: true })
    if (stage === 'build') return require('./build-runtime.cjs').buildRuntime(context)
    if (stage === 'record') return record(context, option('set') || 'remaining')
    const forwarded = process.argv.slice(3).filter(arg => !arg.startsWith('--context='))
    const node = (script, args = []) => execute(process.execPath, [path.join(__dirname, script), ...args], context)
    let code
    if (stage === 'assemble') {
        code = await node('assemble-review.cjs', forwarded)
        if (!code) code = await node('prepare-review.cjs')
        if (!code) code = await node('build-review-guide.cjs')
        if (!code) code = await node('hash-review.cjs', ['--write'])
    } else if (stage === 'verify') {
        code = await node('hash-review.cjs')
        if (!code) code = await node('validate-review.cjs', ['--read-only', ...forwarded])
        if (!code) code = await execute(process.env.PYTHON || 'python', [path.join(__dirname, 'verify-delivery-media.py')], context)
    } else if (stage === 'package') {
        code = await execute(process.env.PYTHON || 'python', [path.join(__dirname, 'package-review.py'), ...forwarded], context)
    } else throw Error('Unknown review stage: ' + stage)
    if (code) throw Error(`Review ${stage} failed (${code})`)
}
module.exports = { main, record }
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
