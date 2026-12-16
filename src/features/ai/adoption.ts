import * as Y from 'yjs'
import { reactive } from 'vue'
import { createYjsNode } from '../../composables/useYjsNodes'
import { createAiId } from './id'
import { checkMarkdownFormat } from './markdownFormat'

export interface AiSourceReference {
    nodeId: string
    scope: 'whole' | 'selection' | 'image'
    viaSummary: boolean
}
export interface AiProvenance {
    version: 1
    operationId: string
    sources: AiSourceReference[]
    edited?: boolean
}
export interface AiAdoptionInput {
    body: string
    kind: 'text' | 'markdown'
    sources: AiSourceReference[]
    parentId: string | null
    position: { x: number; y: number }
    identity: string
}
export interface AiAdoptionContext {
    doc: Y.Doc
    generation: number
    writable: boolean
    identity: string
}
export interface AiReadback {
    doc: Y.Doc
    generation: number
    release: () => void
}
export interface AiAdoptionOperation {
    id: string
    nodeId: string
    edgeId: string | null
    generation: number
    input: AiAdoptionInput
    status:
        | 'ready'
        | 'checking'
        | 'pending'
        | 'incomplete'
        | 'changed'
        | 'generation-changed'
        | 'confirmed'
        | 'detached'
        | 'failed'
    error: string
    written: boolean
    wasComplete: boolean
}
interface AiAdoptionOptions {
    context: () => AiAdoptionContext | null
    checkAccess: () => Promise<boolean>
    transact: (action: () => void) => void
    readback: (generation: number, signal: AbortSignal) => Promise<AiReadback>
}

function field(value: unknown, key: string): any {
    return value instanceof Y.Map ? value.get(key) : undefined
}
export function readAiProvenance(value: unknown): AiProvenance | null {
    if (!value || typeof value !== 'object') return null
    const record = value as Partial<AiProvenance>
    if (
        record.version !== 1 ||
        typeof record.operationId !== 'string' ||
        !Array.isArray(record.sources)
    )
        return null
    if (
        !record.sources.every(
            (source) =>
                typeof source?.nodeId === 'string' &&
                ['whole', 'selection', 'image'].includes(source.scope) &&
                typeof source.viaSummary === 'boolean',
        )
    )
        return null
    return record as AiProvenance
}

export function inspectAiAdoption(
    doc: Y.Doc,
    operation: AiAdoptionOperation,
): 'complete' | 'detached' | 'absent' | 'incomplete' | 'changed' {
    const nodes = doc.getMap('nodes'),
        edges = doc.getMap('edges')
    const node = nodes.get(operation.nodeId),
        edge = operation.edgeId ? edges.get(operation.edgeId) : undefined
    if (!node && !edge) return 'absent'
    if (!node) return 'incomplete'
    const content = field(node, 'content')
    const provenance = field(content, 'metadata')?.ai
    if (
        field(content, 'kind') !== operation.input.kind ||
        field(node, 'contentText')?.toString() !== operation.input.body ||
        provenance?.operationId !== operation.id ||
        JSON.stringify(provenance.sources) !== JSON.stringify(operation.input.sources)
    )
        return 'changed'
    if (!operation.edgeId) return 'complete'
    if (!edge)
        return operation.wasComplete && !nodes.has(operation.input.parentId!)
            ? 'detached'
            : 'incomplete'
    if (
        field(edge, 'sourceId') !== operation.input.parentId ||
        field(edge, 'targetId') !== operation.nodeId ||
        field(edge, 'relationKind') !== 'parent-child'
    )
        return 'changed'
    return nodes.has(operation.input.parentId!) ? 'complete' : 'incomplete'
}

export function createAiAdoption(options: AiAdoptionOptions) {
    const contexts = new WeakMap<AiAdoptionOperation, Y.Doc>()
    const pending = new WeakMap<AiAdoptionOperation, Promise<void>>()
    const controllers = new Set<AbortController>()
    function prepare(input: AiAdoptionInput): AiAdoptionOperation {
        const context = options.context()
        if (!context?.writable || context.identity !== input.identity || !input.body.trim())
            throw Error('permission-unavailable')
        if (input.kind === 'markdown' && checkMarkdownFormat(input.body))
            throw Error('unsupported-markdown')
        if (
            input.parentId &&
            (!input.sources.some((source) => source.nodeId === input.parentId) ||
                !context.doc.getMap('nodes').has(input.parentId))
        )
            throw Error('parent-unavailable')
        const operation: AiAdoptionOperation = reactive({
            id: createAiId(),
            nodeId: createAiId(),
            edgeId: input.parentId ? createAiId() : null,
            generation: context.generation,
            input: {
                ...input,
                position: { ...input.position },
                sources: input.sources.map((source) => ({ ...source })),
            },
            status: 'ready',
            error: '',
            written: false,
            wasComplete: false,
        })
        contexts.set(operation, context.doc)
        return operation
    }
    function current(operation: AiAdoptionOperation): AiAdoptionContext {
        const context = options.context()
        if (!context?.writable || context.identity !== operation.input.identity)
            throw Error('permission-unavailable')
        if (
            (!operation.written && context.doc !== contexts.get(operation)) ||
            context.generation !== operation.generation ||
            (context.doc.getMap('collaboration').get('generation') ?? 0) !== operation.generation
        )
            throw Error('generation-changed')
        return context
    }
    async function execute(operation: AiAdoptionOperation): Promise<void> {
        const controller = new AbortController()
        controllers.add(controller)
        operation.status = 'checking'
        operation.error = ''
        try {
            if (!(await options.checkAccess()) || controller.signal.aborted)
                throw Error('permission-unavailable')
            const context = current(operation),
                doc = context.doc
            const nodes = doc.getMap('nodes'),
                edges = doc.getMap('edges')
            if (!operation.written) {
                if (operation.input.parentId && !nodes.has(operation.input.parentId))
                    throw Error('parent-unavailable')
                if (
                    nodes.has(operation.nodeId) ||
                    (operation.edgeId && edges.has(operation.edgeId))
                )
                    throw Error('result-id-occupied')
                const node = createYjsNode({
                    id: operation.nodeId,
                    ...operation.input.position,
                    width: 240,
                    height: 180,
                    fill: '#667eea',
                    stroke: '#5568d3',
                    content: {
                        kind: operation.input.kind,
                        data: operation.input.body,
                        metadata: {
                            ai: {
                                version: 1,
                                operationId: operation.id,
                                sources: operation.input.sources.map((source) => ({ ...source })),
                            },
                        },
                    },
                })
                const edge = operation.edgeId
                    ? new Y.Map<unknown>(
                          Object.entries({
                              sourceId: operation.input.parentId,
                              targetId: operation.nodeId,
                              relationKind: 'parent-child',
                              type: 'bezier',
                              startArrow: 'none',
                              endArrow: 'arrow',
                              colorMode: 'default',
                              strokeWidth: 2,
                              aiAdoption: {
                                  operationId: operation.id,
                                  sourceId: operation.input.parentId,
                                  targetId: operation.nodeId,
                              },
                          }),
                      )
                    : null
                try {
                    options.transact(() => {
                        try {
                            nodes.set(operation.nodeId, node)
                            operation.written = true
                            if (edge && operation.edgeId) edges.set(operation.edgeId, edge)
                            operation.wasComplete = true
                        } catch (error) {
                            if (edges.get(operation.edgeId || '') === edge)
                                edges.delete(operation.edgeId!)
                            if (nodes.get(operation.nodeId) === node) nodes.delete(operation.nodeId)
                            operation.written =
                                nodes.has(operation.nodeId) ||
                                Boolean(operation.edgeId && edges.has(operation.edgeId))
                            throw error
                        }
                    })
                } finally {
                    const local = inspectAiAdoption(doc, operation)
                    operation.written = operation.written || local !== 'absent'
                    operation.wasComplete = operation.wasComplete || local === 'complete'
                }
            }
            const local = inspectAiAdoption(doc, operation)
            if (local !== 'complete' && local !== 'detached') {
                operation.status =
                    local === 'changed' || local === 'absent' ? 'changed' : 'incomplete'
                return
            }
            const replica = await options.readback(operation.generation, controller.signal)
            try {
                if (!(await options.checkAccess()) || controller.signal.aborted)
                    throw Error('permission-unavailable')
                current(operation)
                if (
                    replica.generation !== operation.generation ||
                    (replica.doc.getMap('collaboration').get('generation') ?? 0) !==
                        operation.generation
                )
                    throw Error('generation-changed')
                const result = inspectAiAdoption(replica.doc, operation)
                const latest = inspectAiAdoption(doc, operation)
                operation.status =
                    result === 'complete' && latest === 'complete'
                        ? 'confirmed'
                        : result === 'detached' && latest === 'detached'
                          ? 'detached'
                          : result === 'changed' || latest === 'changed' || latest === 'absent'
                            ? 'changed'
                            : 'pending'
            } finally {
                replica.release()
            }
        } catch (error) {
            operation.error = error instanceof Error ? error.message : String(error)
            operation.status =
                operation.error === 'generation-changed'
                    ? 'generation-changed'
                    : operation.written
                      ? 'pending'
                      : 'failed'
        } finally {
            controllers.delete(controller)
        }
    }
    function commit(operation: AiAdoptionOperation): Promise<void> {
        if (['confirmed', 'detached', 'generation-changed'].includes(operation.status))
            return Promise.resolve()
        const running = pending.get(operation)
        if (running) return running
        const result = execute(operation).finally(() => pending.delete(operation))
        pending.set(operation, result)
        return result
    }
    return {
        prepare,
        commit,
        cancel() {
            for (const controller of controllers) controller.abort()
        },
    }
}
