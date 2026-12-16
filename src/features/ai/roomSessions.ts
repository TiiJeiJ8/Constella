import type { AiWorkspaceLockedState } from './workspace'

export interface AiRoomSessionIdentity {
    scope: string
    roomId: string
    memberRecordId: string
}
export interface AiRoomSessionAccess extends AiRoomSessionIdentity {
    canView: boolean
    canEdit: boolean
}
export interface AiRoomSessionRecovery {
    state: AiWorkspaceLockedState
    canEdit: boolean
}

export function createAiRoomSessionCache(events?: EventTarget) {
    const sessions = new Map<string, { identity: AiRoomSessionIdentity; state: AiWorkspaceLockedState }>()
    let scope: string | null = null
    const key = (identity: AiRoomSessionIdentity) => JSON.stringify([identity.scope, identity.roomId, identity.memberRecordId])
    function clear(): void { sessions.clear(); scope = null }
    function reconcileIdentity(currentScope: string | null): void {
        if (scope !== currentScope) clear()
        scope = currentScope
    }
    function clearRoom(roomId: string): void {
        for (const [sessionKey, entry] of sessions) if (entry.identity.roomId === roomId) sessions.delete(sessionKey)
    }
    function stashExpired(identity: AiRoomSessionIdentity, state: AiWorkspaceLockedState): boolean {
        if (!identity.scope || !identity.roomId || !identity.memberRecordId || state.roomId !== identity.roomId) return false
        reconcileIdentity(identity.scope)
        clearRoom(identity.roomId)
        if (state.tasks.length) sessions.set(key(identity), { identity: { ...identity }, state })
        return true
    }
    function take(access: AiRoomSessionAccess): AiRoomSessionRecovery | null {
        reconcileIdentity(access.scope)
        const entry = sessions.get(key(access))
        if (!entry || !access.canView) { clearRoom(access.roomId); return null }
        if (access.canEdit) sessions.delete(key(access))
        return { state: entry.state, canEdit: access.canEdit }
    }
    function discardTask(identity: Pick<AiRoomSessionIdentity, 'scope' | 'roomId'>, taskId: string): void {
        for (const [sessionKey, entry] of sessions) {
            if (entry.identity.scope !== identity.scope || entry.identity.roomId !== identity.roomId) continue
            const tasks = entry.state.tasks.filter(task => task.id !== taskId)
            if (!tasks.length) { sessions.delete(sessionKey); continue }
            entry.state = {
                ...entry.state,
                tasks,
                sentPreviews: entry.state.sentPreviews.filter(sent => sent.taskId !== taskId),
                activeTaskId: entry.state.activeTaskId === taskId ? tasks[tasks.length - 1]!.id : entry.state.activeTaskId
            }
        }
    }
    const resetEvents = ['auth-cleared', 'api-service-changed']
    for (const name of resetEvents) events?.addEventListener(name, clear)
    return {
        stashExpired, take, reconcileIdentity, clear, clearRoom, discardTask,
        dispose() {
            clear()
            for (const name of resetEvents) events?.removeEventListener(name, clear)
        }
    }
}

export const aiRoomSessions = createAiRoomSessionCache(typeof window === 'undefined' ? undefined : window)
