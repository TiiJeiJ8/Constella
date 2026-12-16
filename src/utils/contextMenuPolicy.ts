export interface ContextMenuActionItem {
    id: string
    [key: string]: unknown
}

const WRITE_ACTIONS = new Set([
    'ai-generate',
    'canvas-create-node',
    'canvas-paste',
    'node-duplicate',
    'node-delete',
    'node-front',
    'node-back',
    'edge-edit',
    'edge-delete',
    'shape-rect',
    'shape-ellipse',
    'shape-diamond',
    'selection-duplicate',
    'selection-delete'
])

export function isContextMenuActionAllowed(actionId: string, canEdit: boolean): boolean {
    return canEdit || !WRITE_ACTIONS.has(actionId)
}

export function filterContextMenuActions<T extends ContextMenuActionItem>(items: T[], canEdit: boolean): T[] {
    const visible = items.filter(item => isContextMenuActionAllowed(item.id, canEdit))
    if (visible[0]?.separatorBefore) {
        visible[0] = { ...visible[0], separatorBefore: false }
    }
    return visible
}
