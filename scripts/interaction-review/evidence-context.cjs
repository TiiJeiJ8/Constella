const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { loadContext } = require('../test-support/run-context.cjs')
const context = loadContext({ requireExplicit: true })
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) }
function write(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n') }
function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
function captureKey(capture) { return capture.captureIdentity || `${capture.sourceBase || context.base}:${capture.rawFrames}` }
function captureMetadata(capture) { return path.resolve(capture.sourceBase || context.base, capture.rawFrames, '../frames.json') }
function sourceSnapshot() {
    for (const file of [path.join(context.buildRoot, 'source-before.json'), path.join(context.base, 'source-before.json')]) if (fs.existsSync(file)) return { file, value: json(file) }
    throw Error('Build this context before assembling evidence: source-before.json is missing')
}
module.exports = { ...context, context, json, write, hash, captureKey, captureMetadata, sourceSnapshot }
