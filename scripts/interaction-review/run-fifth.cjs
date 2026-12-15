// Compatibility entry: use the serial workflow runner.
const { loadContext } = require('../test-support/run-context.cjs')
require('./runner.cjs').record(loadContext({ requireExplicit: true }), 'fifth').catch(error => { console.error(error); process.exitCode = 1 })
