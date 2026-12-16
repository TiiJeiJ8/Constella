export interface AiTextRange {
    document: string
    start: number
    end: number
}

export type AiExtraction = { text: string } | { reason: string }

export interface NodeAiAdapter {
    kind: string
    formats: readonly ('text' | 'markdown')[]
    actions: readonly ('whole' | 'selection')[]
    extract(document: string, range?: AiTextRange): AiExtraction
    createBody?: (body: string) => { kind: string; data: string }
}

export interface BuiltinAiAdapterEntry {
    kind: string
    load: () => Promise<unknown>
}

export type BuiltinAiAdapterResult = { adapter: NodeAiAdapter } | { reason: string }

let generation = 0
const loaders = new Map<string, BuiltinAiAdapterEntry['load']>()
const pending = new Map<string, Promise<BuiltinAiAdapterResult>>()

export function configureBuiltinAiAdapters(entries: readonly BuiltinAiAdapterEntry[]): void {
    generation += 1
    loaders.clear()
    pending.clear()
    for (const { kind, load } of entries) {
        if (typeof kind === 'string' && kind.trim().length > 0 && typeof load === 'function' && !loaders.has(kind)) {
            loaders.set(kind, load)
        }
    }
}

export function loadBuiltinAiAdapter(kind: string): Promise<BuiltinAiAdapterResult> {
    const load = loaders.get(kind)
    if (!load) return Promise.resolve({ reason: 'This built-in node type is not registered for AI materials.' })
    const cached = pending.get(kind)
    if (cached) return cached
    const loadingGeneration = generation
    const result = Promise.resolve().then(load).then(module => {
        if (loadingGeneration !== generation) return { reason: 'Node adapters were reloaded. Refresh the materials.' }
        const adapter = module && typeof module === 'object' && 'default' in module ? module.default : undefined
        if (!adapter || typeof adapter !== 'object' || !('kind' in adapter) || adapter.kind !== kind
            || !('extract' in adapter) || typeof adapter.extract !== 'function'
            || !('formats' in adapter) || !Array.isArray(adapter.formats)
            || adapter.formats.length === 0
            || !adapter.formats.every(format => format === 'text' || format === 'markdown')
            || !('actions' in adapter) || !Array.isArray(adapter.actions)
            || adapter.actions.length === 0
            || !adapter.actions.every(action => action === 'whole' || action === 'selection')) {
            return { reason: 'The built-in AI adapter could not be validated.' }
        }
        return { adapter: adapter as NodeAiAdapter }
    }).catch(() => ({ reason: 'The built-in AI adapter could not be loaded. Reload the node types to try again.' }))
    pending.set(kind, result)
    return result
}

export function validateAiRange(document: string, range?: AiTextRange): string | undefined {
    if (!range) return undefined
    if (range.document !== document || !Number.isInteger(range.start) || !Number.isInteger(range.end)
        || range.start < 0 || range.end > document.length || range.start >= range.end) {
        return 'The selected text can no longer be located. Select it again.'
    }
    return undefined
}
