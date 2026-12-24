const path = require('node:path')
const root = path.resolve(process.cwd(), '.cache/startup-optimization')
if (!path.resolve(__dirname).startsWith(root + path.sep)) {
    throw new Error('Run prepare.cjs first, then execute the isolated copy with web as cwd')
}
