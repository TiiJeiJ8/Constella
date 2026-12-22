import { watch } from 'vue'
import { apiService } from '../../services/api'
import { currentAiIdentity, aiIdentityStatus } from './identity'
import { aiRuntimeModelSource, aiRuntimeTemplates, aiRuntimeTransport } from './runtime'
import { createAiRoomTasks } from './roomTasks'
import { assistantEnabled } from './preferences'

export const aiRoomTasks = createAiRoomTasks({
    enabled: () => assistantEnabled.value,
    workspace: {
        modelSource: aiRuntimeModelSource,
        templateLibrary: aiRuntimeTemplates,
        transport: aiRuntimeTransport,
    },
    events: typeof window === 'undefined' ? undefined : window,
    async readAccess(roomId, identity, signal) {
        const response = await apiService.getRoomMembers(roomId, { signal })
        if (signal.aborted) return { state: 'unknown' }
        if (!response.success) {
            const reason = response.errorCode
            return [
                'ROOM_ACCESS_DENIED',
                'ROOM_NOT_FOUND',
                'ROOM_DELETED',
                'ACCESS_DENIED',
            ].includes(String(reason))
                ? { state: 'removed' }
                : { state: 'unknown' }
        }
        const members = response.data?.members
        const capabilities = response.data?.capabilities
        if (
            !Array.isArray(members) ||
            typeof capabilities?.can_view !== 'boolean' ||
            typeof capabilities.can_edit !== 'boolean'
        )
            return { state: 'unknown' }
        const member = members.find(
            (item) => item?.user_id === identity.userId && typeof item.id === 'string',
        )
        if (!member?.id || !capabilities.can_view) return { state: 'removed' }
        return { state: capabilities.can_edit ? 'editable' : 'readonly', memberRecordId: member.id }
    },
})
watch(assistantEnabled, enabled => {
    if (!enabled) aiRoomTasks.stopAll()
}, { flush: 'sync' })
watch(
    [currentAiIdentity, aiIdentityStatus],
    ([identity, status]) => {
        aiRoomTasks.reconcile(identity, status === 'ready')
    },
    { immediate: true, flush: 'sync' },
)
