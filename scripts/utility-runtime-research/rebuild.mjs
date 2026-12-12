import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rebuild } from '@electron/rebuild'
const root = process.cwd()
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), 'runtime')
if (!target.startsWith(path.join(root, '.cache/startup-optimization') + path.sep)) throw new Error('Run a prepared research copy under .cache/startup-optimization')
const pkg = path.join(target, 'node_modules/better-sqlite3')
fs.cpSync(path.resolve(root, '../server/node_modules/better-sqlite3'), pkg, {
    recursive: true,
    filter: source => !source.split(path.sep).includes('build')
})
await rebuild({ buildPath: target, electronVersion: '39.8.10', arch: 'x64', onlyModules: ['better-sqlite3'], force: true, buildFromSource: true })
console.log('Electron SQLite isolated rebuild complete')
