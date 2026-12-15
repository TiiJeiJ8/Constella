const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const load = require('node:module').createRequire(path.resolve(__dirname, '../../../server/package.json'))
const Y = load('yjs')
const { WebsocketProvider } = load('y-websocket')
const WebSocket = load('ws')
const sharp = load('sharp')
const { until } = require('./desktop.cjs')

module.exports = function dataset() {
    const credentials = { username: 'synthetic_user', password: crypto.randomBytes(24).toString('hex') }
    const assets = [], snapshots = []
    let roomId, token
    return async function check({ origin, ready }, edit) {
        const base = origin + ready.apiPrefix
        const headers = () => token ? { Authorization: `Bearer ${token}` } : {}
        async function api(route, body) {
            const response = await fetch(base + route, { method: body ? 'POST' : 'GET',
                headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            assert.ok(response.ok, `${route}: HTTP ${response.status}`)
            return (await response.json()).data
        }
        if (!roomId) {
            token = (await api('/auth/register', { ...credentials, email: 'synthetic@example.invalid' })).access_token
            roomId = (await api('/rooms', { name: 'Utility roundtrip' })).room.id
        }
        const room = `/rooms/${roomId}`
        assert.equal((await api(room)).room.id, roomId)
        assert.ok((await api('/auth/login', credentials)).access_token)
        assert.equal((await fetch(base + room)).status, 401)
        const state = await api(room + '/collaboration-state')
        const relay = await api(room + '/relay-token', {})
        const doc = new Y.Doc()
        const provider = new WebsocketProvider(origin.replace('http:', 'ws:') + ready.websocketPath, roomId, doc, {
            WebSocketPolyfill: WebSocket, disableBc: true, params: { token: relay.relay_token, protocol: '1', generation: String(state.generation) }
        })
        provider.messageHandlers[4] = () => {}
        try {
            await until(() => provider.synced, 'Yjs sync')
            const nodes = doc.getMap('nodes')
            for (const { id, name } of snapshots) {
                assert.equal(nodes.get(name)?.get('contentText')?.toString(), name)
                assert.equal((await api(`${room}/snapshots/${id}`)).snapshot.state.nodes[0].id, name)
            }
            if (edit) {
                nodes.set(edit, new Y.Map([['x', 314], ['contentText', new Y.Text(edit)]]))
                const state = { nodes: [{ id: edit, x: 314, y: 12 }], edges: [] }
                const snapshot = (await api(room + '/snapshots', { name: edit, auto: false, state })).snapshot
                snapshots.push({ id: snapshot.id, name: edit })
                for (const format of ['png', 'jpeg', 'webp']) {
                    const data = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#32579a' } }).toFormat(format).toBuffer()
                    const form = new FormData()
                    form.append('file', new Blob([data], { type: `image/${format}` }), `${edit}.${format}`)
                    const response = await fetch(base + room + '/assets', { method: 'POST', headers: headers(), body: form })
                    assert.ok(response.ok, `${format}: ${response.status}`)
                    const asset = (await response.json()).data
                    assets.push({ id: asset.id, data })
                }
            }
            for (const { id, data } of assets) {
                const get = async target => {
                    const response = await fetch(`${base}${room}/assets/${id}/${target}`, { headers: headers() })
                    assert.ok(response.ok, `${target}: ${response.status}`)
                    return Buffer.from(await response.arrayBuffer())
                }
                assert.ok(data.equals(await get('file')))
                assert.equal((await sharp(await get('preview')).metadata()).format, 'webp')
            }
        } finally { provider.destroy(); doc.destroy() }
    }
}
