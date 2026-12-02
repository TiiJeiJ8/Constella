import * as Y from 'yjs'

/** Returns whether a cached room document contains canvas data. */
export function hasYjsContent(doc: Y.Doc): boolean {
    return doc.getMap('nodes').size > 0 || doc.getMap('edges').size > 0
}

/**
 * Clears a stale local room document in place.
 *
 * Keeping the same Y.Doc identity is important: useYjsNodes/useYjsEdges and
 * their UndoManagers attach observers to the document's shared maps. Replacing
 * the Y.Doc object during generation conflict would leave those observers
 * attached to a destroyed document and make the next sync invisible to the UI.
 */
export function clearYjsDocument(doc: Y.Doc, origin: unknown = null): void {
    doc.transact(() => {
        doc.getMap('nodes').clear()
        doc.getMap('edges').clear()
        doc.getMap('collaboration').clear()
    }, origin)
}

/** Distinguishes provider/persistence replay from a local user mutation. */
export function isRemoteYjsOrigin(origin: unknown, provider: unknown, persistence: unknown): boolean {
    return (provider != null && origin === provider)
        || (persistence != null && origin === persistence)
        || origin === 'node-content-migration'
        || origin === 'generation-conflict-reset'
}
