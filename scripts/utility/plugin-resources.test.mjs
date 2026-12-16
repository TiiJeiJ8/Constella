import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createPluginResources } from '../../electron/pluginResources.ts'
import testRuntime from '../test-support/test-runtime.cjs'

function fixture() {
    const directory = testRuntime.temporaryDirectory('plugin-resources')
    fs.mkdirSync(path.join(directory, 'dist'))
    fs.writeFileSync(path.join(directory, 'dist', 'card.js'), 'export default "card"')
    fs.writeFileSync(path.join(directory, 'dist', '配色.mjs'), 'export const color = "blue"')
    fs.writeFileSync(path.join(directory, 'labels.json'), '{"title":"Card"}')
    fs.writeFileSync(path.join(directory, 'invalid.json'), '{')
    const manifest = { i18n: { en: 'labels.json', invalid: 'invalid.json', missing: 'missing.json' } }
    return { manifest, directory }
}

function get(resources, registration, file = 'dist/card.js') {
    return resources.handle(new Request(new URL(file, registration.baseUrl)))
}

test('package modules have browser-compatible headers and locales are read separately', async () => {
    const sample = fixture()
    const resources = createPluginResources(async () => sample)
    const registration = await resources.open('installed', 'card')
    assert.match(registration.baseUrl, /^constella-plugin:\/\/[a-f0-9]{32}\/$/)
    assert.deepEqual({ ...registration.locales }, { en: { title: 'Card' } })
    const response = await get(resources, registration)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'text/javascript')
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*')
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.equal(await response.text(), 'export default "card"')
    assert.equal((await get(resources, registration, 'dist/配色.mjs')).status, 200)
    assert.equal((await get(resources, registration, 'labels.json')).status, 404)
    assert.equal((await get(resources, registration, 'missing.js')).status, 404)
    resources.clear()
})

test('close, disable and window reload release only the matching registrations', async () => {
    const sample = fixture()
    const resources = createPluginResources(async () => sample)
    const first = await resources.open('installed', 'card')
    const second = await resources.open('installed', 'card')
    const development = await resources.open('development', 'card')
    assert.notEqual(first.baseUrl, second.baseUrl)
    resources.close(first.baseUrl)
    assert.equal((await get(resources, first)).status, 404)
    assert.equal((await get(resources, second)).status, 200)
    resources.revoke('installed', 'card')
    assert.equal((await get(resources, second)).status, 404)
    assert.equal((await get(resources, development)).status, 200)
    const pending = get(resources, development)
    resources.clear()
    assert.equal((await pending).status, 404)
    assert.equal((await get(resources, development)).status, 404)
})

test('a late catalog lookup cannot reopen a disabled plugin', async () => {
    const sample = fixture()
    const resources = createPluginResources(async () => sample)
    const pending = resources.open('development', 'card')
    resources.revoke('development', 'card')
    await assert.rejects(pending, /resources were closed/)
})
