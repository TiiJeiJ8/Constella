// Run with the bundled Node, not the build machine's Node or Electron ABI.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { createRequire } = require('node:module')
const runtime = path.resolve(process.argv[2] || '.electron-server-runtime')
const load = createRequire(path.join(runtime, 'package.json'))
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'constella-native-'))
async function main() {
    const Database = load('better-sqlite3'), database = new Database(path.join(scratch, 'probe.db'))
    database.exec('CREATE TABLE probe(value TEXT); INSERT INTO probe VALUES (\'native-ok\')')
    if (database.prepare('SELECT value FROM probe').get().value !== 'native-ok') throw Error('SQLite query failed')
    database.close()
    const { Level } = load('level'), level = new Level(path.join(scratch, 'level'))
    await level.open(); await level.put('probe', 'native-ok')
    if (await level.get('probe') !== 'native-ok') throw Error('LevelDB roundtrip failed')
    await level.close()
    const sharp = load('sharp'), formats = []
    for (const format of ['png', 'jpeg', 'webp']) {
        const input = await sharp({ create: { width: 8, height: 6, channels: 4, background: { r: 25, g: 80, b: 140, alpha: 1 } } }).toFormat(format).toBuffer()
        const { data, info } = await sharp(input).resize(4, 3).webp().toBuffer({ resolveWithObject: true })
        if (!data.length || info.width !== 4 || info.height !== 3 || info.format !== 'webp') throw Error(`Sharp ${format} conversion failed`)
        formats.push(format)
    }
    console.log(JSON.stringify({ passed: true, node: process.version, abi: process.versions.modules, sqlite: true, leveldb: true, sharp: formats }))
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
    const resolved = path.resolve(scratch)
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('constella-native-')) fs.rmSync(resolved, { recursive: true, force: true })
})
