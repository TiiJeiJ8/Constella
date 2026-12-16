import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { PluginPackageManifest } from '../src/plugins/package'

export const PLUGIN_RESOURCE_SCHEME = 'constella-plugin'
export type PluginSource = 'installed' | 'development'

type ResolvePlugin = (source: PluginSource, pluginId: string) => Promise<{
    directory: string
    manifest: PluginPackageManifest
}>

interface Registration {
    source: PluginSource
    pluginId: string
    root?: string
}

const resourceTypes: Record<string, string> = {
    '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf'
}

async function readResource(root: string, name: string, maxBytes: number) {
    if (!name || path.isAbsolute(name) || name.includes(':') || name.includes('\\') || name.split('/').includes('..')) {
        throw new Error('Invalid plugin resource name')
    }
    const target = await fs.realpath(path.resolve(root, name))
    const relative = path.relative(root, target)
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('Plugin resource is outside its package')
    }
    const stat = await fs.stat(target)
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Invalid plugin resource')
    return fs.readFile(target)
}

async function readLocales(root: string, manifest: PluginPackageManifest) {
    const locales: Record<string, unknown> = Object.create(null)
    for (const [locale, name] of Object.entries(manifest.i18n ?? {})) {
        if (path.extname(name).toLowerCase() !== '.json') continue
        try {
            const bytes = await readResource(root, name, 1024 * 1024)
            locales[locale] = JSON.parse(bytes.toString('utf8'))
        } catch {
            continue
        }
    }
    return locales
}

export function createPluginResources(resolvePlugin: ResolvePlugin) {
    const registrations = new Map<string, Registration>()

    async function open(source: PluginSource, pluginId: string) {
        if ((source !== 'installed' && source !== 'development') || typeof pluginId !== 'string' || !pluginId) {
            throw new Error('Invalid plugin selection')
        }
        const baseUrl = `${PLUGIN_RESOURCE_SCHEME}://${randomBytes(16).toString('hex')}/`
        const registration: Registration = { source, pluginId }
        registrations.set(baseUrl, registration)
        try {
            const { directory, manifest } = await resolvePlugin(source, pluginId)
            const root = await fs.realpath(directory)
            const locales = await readLocales(root, manifest)
            if (!registrations.has(baseUrl)) throw new Error('Plugin resources were closed')
            registration.root = root
            return { baseUrl, locales }
        } catch (error) {
            registrations.delete(baseUrl)
            throw error
        }
    }

    function revoke(source: PluginSource, pluginId: string) {
        for (const [baseUrl, registration] of registrations) {
            if (registration.source === source && registration.pluginId === pluginId) registrations.delete(baseUrl)
        }
    }

    async function handle(request: Request): Promise<Response> {
        const missing = () => new Response(null, { status: 404 })
        if (request.method !== 'GET') return new Response(null, { status: 405 })
        try {
            const url = new URL(request.url)
            const baseUrl = `${url.protocol}//${url.host}/`
            const registration = registrations.get(baseUrl)
            if (!registration?.root || url.username || url.password) return missing()
            const name = decodeURIComponent(url.pathname.slice(1))
            const type = resourceTypes[path.extname(name).toLowerCase()]
            if (!type) return missing()
            const bytes = await readResource(registration.root, name, 16 * 1024 * 1024)
            if (!registrations.has(baseUrl)) return missing()
            return new Response(bytes, { headers: {
                'Content-Type': type,
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff'
            } })
        } catch {
            return missing()
        }
    }

    return {
        open, revoke, handle,
        close(baseUrl: string) { registrations.delete(baseUrl) },
        clear() { registrations.clear() }
    }
}
