const fs = require('node:fs')
if (process.parentPort) {
    process.parentPort.once('message', () => process.exit(0))
    require('../verify-native-runtime.cjs')(process.env.PROBE_RUNTIME, process.env.PROBE_DIR)
        .then(result => process.parentPort.postMessage(result))
        .catch(error => process.parentPort.postMessage({ error: error.message }))
} else {
    const { app, utilityProcess } = require('electron')
    app.whenReady().then(() => {
        const worker = utilityProcess.fork(__filename, [], { stdio: 'inherit' })
        let result
        worker.on('message', message => {
            result = message
            worker.postMessage('received')
        })
        setTimeout(() => { worker.kill(); app.exit(2) }, 25000)
        worker.on('exit', code => {
            fs.writeFileSync(process.env.PROBE_RESULT, JSON.stringify(result || { error: `probe exited ${code}` }))
            app.exit(result?.passed && code === 0 ? 0 : 1)
        })
    })
}
