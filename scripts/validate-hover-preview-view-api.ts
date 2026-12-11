// API responses are controlled fixtures. Unexpected writes fail explicitly.
export const fixtureAssets = new Map<string, any[]>()
export const fixtureApiCalls: Array<{ method: string; roomId?: string }> = []
const okay = (data: unknown) => Promise.resolve({ success: true, code: 200, data })
export const apiService = {
    getBaseUrl: () => location.origin,
    getAssets(roomId: string) {
        fixtureApiCalls.push({ method: 'getAssets', roomId })
        return okay((fixtureAssets.get(roomId) || []).map(asset => ({ ...asset })))
    },
    getRoomSnapshots: () => okay([]), getRoomMembers: () => okay([]),
    getRoomTodos: () => okay([]), getTodos: () => okay([]),
    getActiveInviteCode: () => okay(null),
    getRoomById: () => okay({ name: 'Fixture room', icon: '#', is_private: true }),
    fetchWithAuth: () => Promise.reject(new Error('Unexpected authenticated network request in hover fixture'))
}
