import type { NodeContent } from './index'

interface EditorTarget {
    nodeId: string
    kind: string
    readOnly: boolean
}

const hostFields = new Set(['hostOnly', 'ai', 'sources', 'aiSources', 'aiProvenance', 'constella'])

export function moduleUrl(base: string, path: string): string {
    const name = path.replace(/\\/g, '/')
    if (!/^constella-plugin:\/\/[a-f0-9]{32}\/$/.test(base) || name.startsWith('/') ||
        /[:?#]/.test(name) || name.split('/').includes('..') || !/\.m?js$/i.test(name)) {
        throw new Error('Invalid plugin module path')
    }
    return base + name.split('/').filter(part => part && part !== '.').map(encodeURIComponent).join('/')
}

export function nodeMessage(bundle: unknown, group: 'nodeTypes' | 'nodeTypeDesc', kind: string): string | undefined {
    if (!isRecord(bundle)) return
    const messages = isRecord(bundle.canvas) && bundle.canvas[group]
    const value = (isRecord(messages) ? messages[kind] : undefined) ?? bundle['canvas.' + group + '.' + kind]
    return typeof value === 'string' ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

function copyJson(value: unknown, depth = 0): unknown {
    if (depth > 64) throw new TypeError('Invalid metadata nesting')
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value
    if (Array.isArray(value)) return value.map(item => copyJson(item, depth + 1))
    if (!isRecord(value)) throw new TypeError('Invalid metadata value')
    return Object.fromEntries(Object.entries(value)
        .filter(([key]) => depth > 0 || !hostFields.has(key))
        .map(([key, item]) => [key, copyJson(item, depth + 1)]))
}

export function viewContent(content: NodeContent): NodeContent {
    const result: NodeContent = { kind: content.kind, data: content.data, displayMode: content.displayMode ?? 'full' }
    if (content.metadata) result.metadata = copyJson(content.metadata) as Record<string, unknown>
    return result
}

export function editorPatch(args: unknown, target: EditorTarget): Partial<NodeContent> | undefined {
    if (target.readOnly || !target.nodeId || !Array.isArray(args)) return
    if (args.length === 1 && typeof args[0] === 'string') return { data: args[0] }
    const [nodeId, patch] = args
    if (args.length !== 2 || nodeId !== target.nodeId || !isRecord(patch)) return
    if (patch.kind !== undefined && patch.kind !== target.kind) return
    if (typeof patch.data !== 'string') return
    const result: Partial<NodeContent> = { data: patch.data }
    if (patch.metadata !== undefined) {
        if (!isRecord(patch.metadata)) return
        try {
            result.metadata = copyJson(patch.metadata) as Record<string, unknown>
        } catch {
            return
        }
    }
    return result
}
