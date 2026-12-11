/** A server advertised by the desktop LAN discovery bridge. */
export interface DiscoveredServer {
    id: string
    name: string
    url: string
    host: string
    port: number
    apiPrefix: string
    websocketPath: string
    instanceId: string
    version: string
    addresses: string[]
    discoveredAt: string
}
