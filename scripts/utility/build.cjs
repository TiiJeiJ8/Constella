const fs = require('node:fs')
const path = require('node:path')
const { temporaryDirectory } = require('../test-support/test-runtime.cjs')
const { web, server, npm, prepare, prepareLegacy, tools } = require('./native.cjs')
const packages = require('./packages.cjs')
const work = temporaryDirectory('utility')
const action = process.argv[2]
const formal = ['release', 'node', 'dir', 'portable'].includes(action)
const supported = action !== 'upgrade'
const evidence = path.join(web, '.cache', supported ? 'utility-validation-45' : 'utility-validation')
const save = (name, data) => fs.writeFileSync(path.join(evidence, `${name}.json`), JSON.stringify(data, null, 2))
async function main() {
    fs.mkdirSync(evidence, { recursive: true })
    if (action === 'upgrade') save('upgrade', { passed: false })
    if (action.startsWith('compare')) save('acceptance', { passed: false })
    const sources = packages.inputs()
    npm(server, 'run', 'build')
    if (formal) return require('./release.cjs')({ work, action, sources })
    const tool = await tools(work)
    const candidate = await (supported ? prepare : prepareLegacy)(work, tool)
    save(action === 'upgrade' ? 'upgrade-initial' : action === 'prepare' ? 'prepared' : 'native', candidate.manifest)
    console.log(candidate.manifest)
    if (action === 'prepare') return
    npm(web, 'run', 'build')
    await packages({ work, action, tool, candidate, save, sources })
}
main().catch(error => {
    console.error(error)
    process.exitCode = 1
    process.once('exit', () => { process.exitCode = 1 })
})
