const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { prepare, prepareLegacy, probe, sqlite, hash } = require('./native.cjs')
const { session } = require('./desktop.cjs')
const { copyProfile } = require('./acceptance.cjs')
const dataset = require('./dataset.cjs')

module.exports = async function upgrade({ work, candidate, tool, pack, save }) {
    const report = { lock: hash(path.join(__dirname, 'upgrade/package-lock.json')), passed: false }
    const data = dataset()
    const original = path.join(work, 'profile-original')
    const isolated = path.join(work, 'profile-upgrade')
    const initial = await pack(work, 'initial', candidate, true)
    await session(initial, original, context => data(context, 'original'))
    report.initial = true
    try {
        const next = await prepare(work, tool, require, 1)
        report.next = next.manifest
        const binary = path.join(next.runtime, sqlite)
        const correct = fs.readFileSync(binary)
        try {
            fs.copyFileSync(path.join(candidate.runtime, sqlite), binary)
            assert.throws(() => probe(next.target, next.runtime, work), /NODE_MODULE_VERSION/)
            report.wrongAbiBlocked = true
        } finally { fs.writeFileSync(binary, correct) }
        probe(next.target, next.runtime, work)
        const exe = await pack(work, 'C', next, true)
        copyProfile(original, isolated)
        await session(exe, isolated, context => data(context, 'upgrade'))
        await session(exe, isolated, context => data(context))
        report.persistence = true
    } finally {
        save('upgrade', report)
        const rebuilt = await prepareLegacy(work, tool, 2)
        const returned = await pack(work, 'return', rebuilt, true)
        const restored = path.join(work, 'profile-restored')
        copyProfile(report.persistence ? isolated : original, restored)
        await session(returned, restored, context => data(context))
        report.rollback = rebuilt.manifest
        report.passed = !!report.persistence && !!report.wrongAbiBlocked
        save('upgrade', report)
    }
}
