// Stage research sources only. Native rebuilding and package measurements are
// explicit subsequent commands; production runtime directories stay separate.
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../../..')
const output = path.join(root, '.cache/startup-optimization', `utility-experiment-repro-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
for (const name of ['guard.cjs', 'run-probe.cjs', 'rebuild.mjs', 'system-test.cjs', 'compare-runtimes.cjs', 'measure-packages.cjs']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(output, name))
}
console.log(output)
