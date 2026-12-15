// Compatibility entry for the shared isolated runtime builder.
const builder = require('../test-support/runtime-build.cjs')
module.exports = builder
if (require.main === module) builder.buildRuntime(require('../test-support/run-context.cjs').loadContext()).catch(error => { console.error(error); process.exitCode = 1 })
