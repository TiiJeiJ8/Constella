import { effectScope, ref, readonly, shallowReactive, watch } from 'vue'
import {
    createAiWorkspace,
    type AiGraphSnapshot,
    type AiWorkspaceOptions,
    type AiWorkspaceAdoption,
} from './workspace'

export interface AiRoomTaskIdentity {
    scope: string
    sessionId: string
    userId: string
}
export type AiRoomAccess =
    | { state: 'editable' | 'readonly'; memberRecordId: string }
    | { state: 'removed' | 'unknown' }
export interface AiRoomBinding {
    readGraph: () => AiGraphSnapshot
    canGenerate: () => boolean
    checkAccess: () => Promise<boolean>
    adoption: AiWorkspaceAdoption
}
interface AiRoomTasksOptions {
    workspace: Pick<
        AiWorkspaceOptions,
        'transport' | 'templateLibrary' | 'modelSource' | 'loadAdapter'
    >
    readAccess: (
        roomId: string,
        identity: AiRoomTaskIdentity,
        signal: AbortSignal,
    ) => Promise<AiRoomAccess>
    events?: EventTarget
    enabled?: () => boolean
    intervals?: { generating: number; idle: number; timeout: number }
}
export function createAiRoomTasks(options: AiRoomTasksOptions) {
    type Workspace = ReturnType<typeof createAiWorkspace>
    type Entry = {
        roomId: string
        scope: string
        sessionId: string
        memberRecordId: string
        binding: AiRoomBinding | null
        graph: AiGraphSnapshot
        workspace: Workspace
        access: 'unknown' | 'editable' | 'readonly' | 'removed'
        timer: ReturnType<typeof setTimeout> | null
        controller: AbortController | null
        pending: Promise<boolean> | null
        stopWatch: () => void
        notified: Map<string, number>
    }
    const entries = shallowReactive(new Map<string, Entry>())
    const notices = ref<
        { roomId: string; taskId: string; state: 'complete' | 'stopped' | 'failed' }[]
    >([])
    const requestedRoom = ref('')
    const scope = effectScope(true)
    const intervals = options.intervals || { generating: 5000, idle: 30000, timeout: 3000 }
    let identity: AiRoomTaskIdentity | null = null
    let identityReady = false
    let lastScope = ''
    const allowed = (entry: Entry) =>
        options.enabled?.() !== false &&
        identityReady &&
        identity?.scope === entry.scope &&
        identity?.sessionId === entry.sessionId &&
        entry.access === 'editable'
    function active(entry: Entry): boolean {
        return entry.workspace.tasks.value.length > 0
    }
    function clearEntry(entry: Entry): void {
        entry.controller?.abort()
        if (entry.timer) clearTimeout(entry.timer)
        entry.timer = null
        entry.workspace.dispose()
        entry.access = 'removed'
        entry.notified.clear()
        notices.value = notices.value.filter((notice) => notice.roomId !== entry.roomId)
    }
    function clear(): void {
        for (const entry of entries.values()) {
            clearEntry(entry)
            entry.stopWatch()
        }
        entries.clear()
        notices.value = []
        requestedRoom.value = ''
    }
    function notifyCompleted(entry: Entry): void {
        if (entry.binding || !allowed(entry)) return
        for (const task of entry.workspace.tasks.value) {
            if (
                !['complete', 'stopped', 'failed'].includes(task.phase) ||
                !task.draft ||
                entry.notified.get(task.id) === task.generatedCount
            )
                continue
            entry.notified.set(task.id, task.generatedCount)
            notices.value = [
                ...notices.value.filter((notice) => notice.taskId !== task.id),
                {
                    roomId: entry.roomId,
                    taskId: task.id,
                    state: task.phase as 'complete' | 'stopped' | 'failed',
                },
            ]
        }
    }
    function schedule(entry: Entry): void {
        if (entry.timer) clearTimeout(entry.timer)
        entry.timer = null
        if (!identityReady || !active(entry)) return
        const generating = entry.workspace.tasks.value.some(
            (task) => task.phase === 'running' || task.confirmationPending,
        )
        entry.timer = setTimeout(
            () => {
                entry.timer = null
                void verify(entry.roomId)
            },
            generating ? intervals.generating : intervals.idle,
        )
    }
    async function verifyEntry(entry: Entry): Promise<boolean> {
        const origin = identity
        if (!origin || !identityReady || entries.get(entry.roomId) !== entry) return false
        const controller = new AbortController()
        entry.controller = controller
        const timeout = setTimeout(() => controller.abort(), intervals.timeout)
        let stopWaiting: (() => void) | undefined
        try {
            const access = await Promise.race([
                options.readAccess(entry.roomId, origin, controller.signal),
                new Promise<never>((_resolve, reject) => {
                    stopWaiting = () => reject(Error('permission-timeout'))
                    controller.signal.addEventListener('abort', stopWaiting, { once: true })
                }),
            ])
            if (
                identity !== origin ||
                !identityReady ||
                entries.get(entry.roomId) !== entry ||
                entry.controller !== controller
            )
                return false
            if (controller.signal.aborted) throw Error('permission-timeout')
            if (
                access.state === 'removed' ||
                ('memberRecordId' in access &&
                    entry.memberRecordId &&
                    access.memberRecordId !== entry.memberRecordId)
            ) {
                clearEntry(entry)
                entry.memberRecordId = 'memberRecordId' in access ? access.memberRecordId : ''
                entry.access = access.state
                return allowed(entry)
            }
            entry.access = access.state
            if (access.state !== 'editable')
                notices.value = notices.value.filter((notice) => notice.roomId !== entry.roomId)
            if ('memberRecordId' in access) entry.memberRecordId = access.memberRecordId
            if (access.state === 'readonly') entry.workspace.stopAndLock()
            else if (access.state === 'unknown') entry.workspace.suspendAccess()
            else if (entry.binding?.canGenerate()) entry.workspace.unlock()
            notifyCompleted(entry)
            return allowed(entry)
        } catch {
            if (
                identity === origin &&
                identityReady &&
                entries.get(entry.roomId) === entry &&
                entry.controller === controller
            ) {
                entry.access = 'unknown'
                entry.workspace.suspendAccess()
                notices.value = notices.value.filter((notice) => notice.roomId !== entry.roomId)
            }
            return false
        } finally {
            clearTimeout(timeout)
            if (stopWaiting) controller.signal.removeEventListener('abort', stopWaiting)
            if (entry.controller === controller) {
                entry.controller = null
                schedule(entry)
            }
        }
    }
    function verify(roomId: string): Promise<boolean> {
        const entry = entries.get(roomId)
        if (!entry) return Promise.resolve(false)
        if (entry.pending) return entry.pending
        const pending = verifyEntry(entry).finally(() => {
            if (entry.pending === pending) entry.pending = null
        })
        entry.pending = pending
        return pending
    }
    function attach(roomId: string, binding: AiRoomBinding): Workspace {
        let entry = entries.get(roomId)
        if (!entry) {
            const created = shallowReactive({
                roomId,
                scope: identity?.scope || '',
                sessionId: identity?.sessionId || '',
                memberRecordId: '',
                binding,
                graph: { nodes: [], edges: [] },
                access: 'unknown',
                timer: null,
                controller: null,
                pending: null,
                stopWatch: () => {},
                notified: new Map<string, number>(),
            } as Omit<Entry, 'workspace'>)
            const workspace = createAiWorkspace({
                roomId,
                ...options.workspace,
                readGraph: () => created.binding?.readGraph() || created.graph,
                canGenerate: () =>
                    allowed(created as Entry) && created.binding?.canGenerate() === true,
                checkAccess: async () =>
                    (await verify(roomId)) && (await created.binding?.checkAccess()) === true,
                adoption: {
                    prepare: (input) => {
                        if (!created.binding || !allowed(created as Entry))
                            throw Error('permission-unavailable')
                        return created.binding.adoption.prepare(input)
                    },
                    commit: (operation) => {
                        if (!created.binding || !allowed(created as Entry)) return Promise.resolve()
                        return created.binding.adoption.commit(operation)
                    },
                    cancel: () => created.binding?.adoption.cancel(),
                },
            })
            entry = Object.assign(created, { workspace }) as Entry
            entries.set(roomId, entry)
            const observed = entry
            scope.run(() => {
                observed.stopWatch = watch(
                    () =>
                        workspace.tasks.value
                            .map((task) => `${task.id}/${task.phase}/${task.confirmationPending}`)
                            .join(','),
                    () => {
                        schedule(observed)
                        notices.value = notices.value.filter(
                            (notice) =>
                                notice.roomId !== roomId ||
                                workspace.tasks.value.some(
                                    (task) =>
                                        task.id === notice.taskId &&
                                        task.draft &&
                                        ['complete', 'stopped', 'failed'].includes(task.phase),
                                ),
                        )
                        for (const taskId of observed.notified.keys())
                            if (!workspace.getTask(taskId)) observed.notified.delete(taskId)
                        for (const task of workspace.tasks.value) {
                            if (
                                observed.binding ||
                                !['complete', 'stopped', 'failed'].includes(task.phase) ||
                                !task.draft ||
                                observed.notified.get(task.id) === task.generatedCount
                            )
                                continue
                            void verify(roomId)
                        }
                    },
                    { flush: 'sync' },
                )
            })
        }
        entry.binding = binding
        entry.access = 'unknown'
        entry.workspace.suspendAccess()
        entry.workspace.checkSources()
        void verify(roomId)
        return entry.workspace
    }
    function detach(roomId: string): void {
        const entry = entries.get(roomId)
        if (!entry) return
        if (entry.binding) entry.graph = entry.binding.readGraph()
        entry.binding?.adoption.cancel()
        entry.binding = null
        if (!active(entry)) {
            clearEntry(entry)
            entry.stopWatch()
            entries.delete(roomId)
        } else void verify(roomId)
    }
    function reconcile(nextIdentity: AiRoomTaskIdentity | null, ready: boolean): void {
        if (nextIdentity && lastScope && nextIdentity.scope !== lastScope) clear()
        identity = nextIdentity
        identityReady = Boolean(nextIdentity && ready)
        if (nextIdentity) lastScope = nextIdentity.scope
        for (const entry of entries.values()) {
            entry.controller?.abort()
            entry.pending = null
            if (entry.timer) clearTimeout(entry.timer)
            entry.timer = null
            if (!identityReady || !nextIdentity) {
                entry.access = 'unknown'
                entry.workspace.stopAndLock()
                continue
            }
            entry.scope = nextIdentity.scope
            entry.sessionId = nextIdentity.sessionId
            entry.access = 'unknown'
            entry.workspace.suspendAccess()
            void verify(entry.roomId)
        }
    }
    const recheckAll = () => {
        for (const entry of entries.values())
            if (active(entry)) {
                entry.access = 'unknown'
                entry.workspace.suspendAccess()
                void verify(entry.roomId)
            }
    }
    const handleRoomEvent = (event: Event) => {
        const roomId = (event as CustomEvent).detail?.roomId
        if (roomId && entries.has(roomId)) void verify(roomId)
    }
    for (const name of ['online', 'focus', 'visibilitychange'])
        options.events?.addEventListener(name, recheckAll)
    for (const name of ['room-members-updated', 'room-settings-updated'])
        options.events?.addEventListener(name, handleRoomEvent)
    for (const name of ['auth-cleared', 'api-service-changed'])
        options.events?.addEventListener(name, clear)
    return {
        attach,
        detach,
        verify,
        reconcile,
        clear,
        stopAll() {
            for (const entry of entries.values())
                for (const task of entry.workspace.tasks.value) entry.workspace.stop(task.id)
        },
        notices: readonly(notices),
        requestedRoom: readonly(requestedRoom),
        requestOpen(roomId: string, taskId: string) {
            entries.get(roomId)?.workspace.selectTask(taskId)
            requestedRoom.value = roomId
        },
        acknowledgeOpen() {
            requestedRoom.value = ''
        },
        canUse: (roomId: string) => {
            const entry = entries.get(roomId)
            return !!entry && allowed(entry)
        },
        workspace: (roomId: string) => entries.get(roomId)?.workspace || null,
        dismiss(taskId: string) {
            notices.value = notices.value.filter((notice) => notice.taskId !== taskId)
        },
        dispose() {
            clear()
            scope.stop()
            for (const name of ['online', 'focus', 'visibilitychange'])
                options.events?.removeEventListener(name, recheckAll)
            for (const name of ['room-members-updated', 'room-settings-updated'])
                options.events?.removeEventListener(name, handleRoomEvent)
            for (const name of ['auth-cleared', 'api-service-changed'])
                options.events?.removeEventListener(name, clear)
        },
    }
}
