const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { createRequire } = require('node:module')
async function verify(runtime, scratch) {
    const load = createRequire(path.join(runtime, 'package.json'))
    for (const name of ['better-sqlite3', 'classic-level', 'level', 'sharp']) {
        if (!load.resolve(name).startsWith(path.join(runtime, 'node_modules') + path.sep)) throw Error(`Missing staged ${name}`)
    }
    const Database = load('better-sqlite3'), database = new Database(path.join(scratch, 'probe.db'))
    database.exec('CREATE TABLE probe(value TEXT); INSERT INTO probe VALUES (\'native-ok\')')
    if (database.prepare('SELECT value FROM probe').get().value !== 'native-ok') throw Error('SQLite query failed')
    database.close()
    const reopened = new Database(path.join(scratch, 'probe.db'), { readonly: true })
    if (reopened.prepare('SELECT value FROM probe').get().value !== 'native-ok') throw Error('SQLite reopen failed')
    reopened.close()
    const { Level } = load('level'), level = new Level(path.join(scratch, 'level'))
    await level.open(); await level.put('probe', 'native-ok')
    if (await level.get('probe') !== 'native-ok') throw Error('LevelDB roundtrip failed')
    await level.close()
    const reader = new Level(path.join(scratch, 'level'))
    await reader.open()
    if (await reader.get('probe') !== 'native-ok') throw Error('LevelDB reopen failed')
    await reader.close()
    const sharp = load('sharp'), formats = []
    for (const format of ['png', 'jpeg', 'webp']) {
        const input = await sharp({ create: { width: 8, height: 6, channels: 4, background: { r: 25, g: 80, b: 140, alpha: 1 } } }).toFormat(format).toBuffer()
        const { data, info } = await sharp(input).resize(4, 3).webp().toBuffer({ resolveWithObject: true })
        if (!data.length || info.width !== 4 || info.height !== 3 || info.format !== 'webp') throw Error(`Sharp ${format} conversion failed`)
        formats.push(format)
    }
    return { passed: true, electron: process.versions.electron, node: process.version, abi: process.versions.modules, sqlite: true, leveldb: true, sharp: formats }
}
module.exports = verify
if (require.main === module) {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'constella-native-'))
    verify(path.resolve(process.argv[2] || '.electron-server-runtime'), scratch)
        .then(result => console.log(JSON.stringify(result)))
        .catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
            const resolved = fs.realpathSync.native(scratch)
            if (path.dirname(resolved) === fs.realpathSync.native(os.tmpdir()) && path.basename(resolved).startsWith('constella-native-')) fs.rmSync(resolved, { recursive: true, force: true })
        })
}
