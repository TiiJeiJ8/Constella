const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { test } = require('node:test')
const cache = path.resolve(__dirname, '../../.cache')
fs.mkdirSync(cache, { recursive: true })

function run(script, keep = false) {
    return spawnSync(process.execPath, ['-e', `
        const fs = require('node:fs'), path = require('node:path')
        const { temporaryDirectory, createRunDirectory } = require('./test-runtime.cjs')
        ${script}
    `], { cwd: __dirname, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, CONSTELLA_KEEP_TEST_RUNTIME: keep ? '1' : '0' } })
}

test('CLI exits preserve regression evidence and status, not the browser profile', () => {
    const evidence = fs.mkdtempSync(path.join(cache, 'evidence-'))
    try {
        for (const status of [0, 7]) {
            const result = run(`
                const profile = temporaryDirectory('profile')
                fs.writeFileSync(path.join(profile, 'cache'), 'temporary')
                fs.writeFileSync(path.join(${JSON.stringify(evidence)}, 'result.json'), JSON.stringify({profile, status:${status}}))
                process.exit(${status})
            `)
            assert.equal(result.status, status, result.stderr)
            const record = JSON.parse(fs.readFileSync(path.join(evidence, 'result.json')))
            assert.equal(record.status, status)
            assert.equal(fs.existsSync(record.profile), false)
        }
    } finally {
        fs.rmSync(evidence, { recursive: true })
    }
})

test('only newly created directories are owned; dependency junctions and their targets are separate', () => {
    const batch = fs.mkdtempSync(path.join(cache, 'batch-'))
    const shared = path.join(batch, 'shared')
    const runtime = path.join(batch, 'runtime')
    fs.mkdirSync(shared)
    fs.writeFileSync(path.join(shared, 'original'), 'keep')
    fs.symlinkSync(shared, path.join(batch, 'alias'), 'junction')
    try {
        const result = run(`
            const assert = require('node:assert/strict')
            const batch = ${JSON.stringify(batch)}
            assert.throws(() => temporaryDirectory('../escape'))
            for (const target of [path.dirname(batch), path.join(batch, 'shared'), path.join(batch, 'alias', 'child'), path.resolve(batch, '../../outside')]) {
                assert.throws(() => createRunDirectory(target))
            }
            const runtime = createRunDirectory(path.join(batch, 'runtime'))
            fs.symlinkSync(path.join(batch, 'shared'), path.join(runtime, 'node_modules'), 'junction')
        `)
        assert.equal(result.status, 0, result.stderr)
        assert.equal(fs.existsSync(runtime), false)
        assert.deepEqual(fs.readdirSync(shared), ['original'])
    } finally {
        fs.rmSync(batch, { recursive: true })
    }
})

test('a replaced directory is not removed and cleanup failure is visible', () => {
    const batch = fs.mkdtempSync(path.join(cache, 'batch-'))
    const profile = path.join(batch, 'profile')
    try {
        const result = run(`
            const profile = createRunDirectory(${JSON.stringify(profile)})
            fs.renameSync(profile, profile + '-first')
            fs.mkdirSync(profile)
        `)
        assert.equal(result.status, 1)
        assert.match(result.stderr, /cleanup failed/)
        assert.ok(fs.existsSync(profile))
    } finally {
        fs.rmSync(batch, { recursive: true })
    }
})

test('debug retention is opt-in; a separate invocation does not touch a retained directory', () => {
    const batch = fs.mkdtempSync(path.join(cache, 'batch-'))
    try {
        const retained = run(`createRunDirectory(${JSON.stringify(path.join(batch, 'debug'))})`, true)
        assert.equal(retained.status, 0, retained.stderr)
        assert.match(retained.stderr, /retained/)
        const next = run(`temporaryDirectory('profile')`)
        assert.equal(next.status, 0, next.stderr)
        assert.deepEqual(fs.readdirSync(batch), ['debug'])
    } finally {
        fs.rmSync(batch, { recursive: true })
    }
})

test('overlapping invocations keep their own directories until exit', () => {
    const result = run(`
        const assert = require('node:assert/strict')
        const first = temporaryDirectory('vite')
        const second = require('node:child_process').execFileSync(process.execPath,
            ['-e', "console.log(require('./test-runtime.cjs').temporaryDirectory('vite'))"],
            { encoding: 'utf8', windowsHide: true }).trim()
        assert.notEqual(first, second)
        assert.ok(fs.existsSync(first))
        assert.ok(!fs.existsSync(second))
    `)
    assert.equal(result.status, 0, result.stderr)
})

test('failed package validation keeps failure.txt outside the extraction directory', () => {
    const evidence = fs.mkdtempSync(path.join(cache, 'packages-'))
    try {
        const result = spawnSync(process.execPath, [path.resolve(__dirname, '../validate-product-packages.cjs'),
            path.join(evidence, 'missing'), evidence], { encoding: 'utf8', windowsHide: true })
        assert.equal(result.status, 1)
        assert.ok(fs.statSync(path.join(evidence, 'failure.txt')).size > 0)
        assert.deepEqual(fs.readdirSync(evidence), ['failure.txt'])
    } finally {
        fs.rmSync(evidence, { recursive: true })
    }
})
