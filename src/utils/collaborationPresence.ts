import type { AwarenessViewMode, UserState } from '@/composables/useAwareness'

export type CollaborationMember = UserState

export function getMemberViewMode(member: Pick<UserState, 'viewMode'>): AwarenessViewMode {
    return member.viewMode === 'mindmap' ? 'mindmap' : 'canvas'
}

export function filterMembersByViewMode(members: CollaborationMember[], mode: AwarenessViewMode): CollaborationMember[] {
    return members.filter(member => getMemberViewMode(member) === mode)
}

export function getMindmapCollaboratorFocuses(
    members: CollaborationMember[],
    nodeIds: Iterable<string>
): Map<string, CollaborationMember[]> {
    const availableNodeIds = new Set(nodeIds)
    const focuses = new Map<string, CollaborationMember[]>()

    filterMembersByViewMode(members, 'mindmap').forEach(member => {
        const nodeId = member.hoveredNodeId
        if (!nodeId || !availableNodeIds.has(nodeId)) return
        const users = focuses.get(nodeId) || []
        users.push(member)
        focuses.set(nodeId, users)
    })

    return focuses
}
