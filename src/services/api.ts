/**
 * API Service
 * 处理所有的 HTTP 请求
 */

export interface ApiResponse<T = any> {
    success: boolean
    code?: number
    message?: string
    data?: T
    errorCode?: string  // 错误码，用于前端多语言映射
}

export interface RoomSnapshotItem extends Record<string, unknown> {
    id: string
}

export interface RoomSnapshotState {
    nodes: RoomSnapshotItem[]
    edges: RoomSnapshotItem[]
}

export interface RoomSnapshotSummary {
    id: string
    name: string
    createdAt: string
    auto: boolean
}

export interface RoomSnapshot extends RoomSnapshotSummary {
    state: RoomSnapshotState
}

// HTTP response examples, inside the existing { code, message, data } envelope.
// List: { code: 200, message: 'Snapshots retrieved', data: { snapshots: [
//     { id: '<uuid>', name: 'Snapshot', createdAt: '<ISO date>', auto: false }
// ] } }
// Detail/create: { code: 200, message: 'Snapshot retrieved', data: { snapshot: {
//     id: '<uuid>', name: 'Snapshot', createdAt: '<ISO date>', auto: false,
//     state: { nodes: [{ id: 'node-1', x: 0, y: 0, width: 180, height: 120 }], edges: [] }
// } } }
export interface RoomSnapshotListData {
    snapshots: RoomSnapshotSummary[]
}

export interface RoomSnapshotDetailData {
    snapshot: RoomSnapshot
}

import { expireAuthStorage, getAccessToken, getAuthRevision, getRefreshToken, getUserId, setAuthTokens } from '@/utils/storage'

class ApiService {
    private baseUrl: string = ''
    private abortController: AbortController | null = null
    private isRefreshing: boolean = false
    private refreshPromise: Promise<ApiResponse> | null = null
    private refreshScope = ''
    private refreshEpoch = 0

    /**
     * 设置服务器基础 URL
     */
    setBaseUrl(url: string) {
        // 清理 URL，移除尾部斜杠
        const next = url.replace(/\/$/, '')
        if (next !== this.baseUrl && typeof window !== 'undefined') window.dispatchEvent(new Event('api-service-changed'))
        this.baseUrl = next
    }

    /**
     * 获取当前服务器 URL
     */
    getBaseUrl(): string {
        return this.baseUrl
    }

    /**
     * 取消当前请求
     */
    cancelRequest() {
        if (this.abortController) {
            this.abortController.abort()
            this.abortController = null
        }
    }

    /**
     * 自动刷新 Token（带防抖）
     */
    private async autoRefreshToken(): Promise<ApiResponse> {
        const refreshScope = JSON.stringify([this.baseUrl, getAuthRevision()])
        // 如果正在刷新，返回同一个 Promise
        if (this.isRefreshing && this.refreshPromise && this.refreshScope === refreshScope) {
            return this.refreshPromise
        }

        this.isRefreshing = true
        this.refreshScope = refreshScope
        const refreshEpoch = ++this.refreshEpoch
        const serverUrl = this.baseUrl
        const authRevision = getAuthRevision()

        this.refreshPromise = (async () => {
            try {
                const refreshToken = getRefreshToken()
                if (!refreshToken) {
                    return { success: false, code: 401 }
                }

                const result = await this.refreshToken(refreshToken)
                if (serverUrl !== this.baseUrl || authRevision !== getAuthRevision()) {
                    return { success: false, code: 409, message: 'Authentication changed' }
                }

                if (result.success && result.data) {
                    // 更新 token
                    if (result.data.access_token) {
                        setAuthTokens({ accessToken: result.data.access_token })
                    }
                    if (result.data.refresh_token) {
                        setAuthTokens({ refreshToken: result.data.refresh_token })
                    }
                    console.log('[Token] Auto refresh on 401 successful')
                }

                return result
            } finally {
                if (this.refreshEpoch === refreshEpoch) {
                    this.isRefreshing = false
                    this.refreshPromise = null
                }
            }
        })()

        return this.refreshPromise
    }

    /**
     * 带 Token 自动刷新的请求方法
     */
    private async fetchWithAuth(url: string, options: RequestInit, retryOnUnauth = true): Promise<Response> {
        const serverUrl = this.baseUrl
        const authRevision = getAuthRevision()
        const response = await fetch(url, options)
        if (serverUrl !== this.baseUrl || authRevision !== getAuthRevision()) throw new Error('Authentication changed')

        // 如果是 401 未授权，且允许重试，尝试刷新 Token
        if (response.status === 401 && retryOnUnauth) {
            console.log('[Token] Got 401, attempting auto refresh...')

            const refreshResult = await this.autoRefreshToken()
            if (serverUrl !== this.baseUrl || authRevision !== getAuthRevision()) throw new Error('Authentication changed')

            if (refreshResult.success) {
                // Token 刷新成功，重新发起请求（只重试一次）
                const newToken = getAccessToken()
                if (newToken && options.headers) {
                    (options.headers as Record<string, string>)['Authorization'] = `Bearer ${newToken}`
                }
                const retried = await fetch(url, options)
                if (serverUrl !== this.baseUrl || authRevision !== getAuthRevision()) throw new Error('Authentication changed')
                if (retried.status === 401) expireAuthStorage()
                return retried
            }
            if (refreshResult.code === 401 || refreshResult.code === 403) expireAuthStorage()
            else throw new Error('Authentication could not be checked')
        }

        return response
    }

    /** Fetches an asset through an authenticated room route; callers cannot supply arbitrary URLs. */
    async fetchAssetBlob(roomId: string, assetId: string, variant: 'original' | 'preview' = 'original'): Promise<Blob> {
        const endpoint = variant === 'preview' ? 'preview' : 'file'
        const url = `${this.baseUrl}/api/v1/rooms/${encodeURIComponent(roomId)}/assets/${encodeURIComponent(assetId)}/${endpoint}`
        const response = await this.fetchWithAuth(url, {
            method: 'GET',
            headers: this.getAuthHeaders()
        })
        if (!response.ok) throw new Error(`Unable to fetch asset (${response.status})`)
        return response.blob()
    }

    /**
     * 健康检查 - 验证服务器连接
     */
    async healthCheck(url?: string): Promise<ApiResponse> {
        const targetUrl = url || this.baseUrl

        if (!targetUrl) {
            return {
                success: false,
                message: 'No server URL provided'
            }
        }

        // 创建新的 AbortController
        this.abortController = new AbortController()

        try {
            const response = await fetch(`${targetUrl}/api/v1/health`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                },
                signal: this.abortController.signal
            })

            if (response.ok) {
                const result = await response.json()
                this.abortController = null
                return {
                    success: true,
                    code: result.code,
                    message: result.message || 'Server is healthy',
                    data: result.data
                }
            } else {
                this.abortController = null
                // 尝试解析错误响应
                try {
                    const errorData = await response.json()
                    return {
                        success: false,
                        code: errorData.code || response.status,
                        message: errorData.message || `Server returned status ${response.status}`,
                        errorCode: errorData.data
                    }
                } catch {
                    return {
                        success: false,
                        code: response.status,
                        message: `Server returned status ${response.status}`
                    }
                }
            }
        } catch (error: any) {
            this.abortController = null

            let errorMessage = 'Connection failed'

            if (error.name === 'AbortError') {
                errorMessage = 'Connection cancelled'
            } else if (error.name === 'TimeoutError') {
                errorMessage = 'Connection timeout'
            } else if (error.message?.includes('Failed to fetch') || error.message?.includes('NetworkError')) {
                errorMessage = 'Unable to reach server'
            } else {
                errorMessage = error.message || 'Unknown error'
            }

            return {
                success: false,
                message: errorMessage
            }
        }
    }

    /**
     * 用户注册
     */
    async register(username: string, email: string, password: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/auth/register`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ username, email, password })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Registration failed',
                    errorCode: result.data  // 错误码
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 用户登录
     */
    async login(username: string, password: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/auth/login`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ username, password })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Login failed',
                    errorCode: result.data  // 错误码
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 刷新 Token
     */
    async refreshToken(refreshToken: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/auth/refresh`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ refresh_token: refreshToken })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Token refresh failed',
                    errorCode: result.data  // 错误码
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 获取认证头
     */
    private getAuthHeaders(): HeadersInit {
        const accessToken = getAccessToken()
        return {
            'Content-Type': 'application/json',
            ...(accessToken && { 'Authorization': `Bearer ${accessToken}` })
        }
    }

    async getAuthenticatedIdentity(): Promise<ApiResponse<{ serviceId: string; userId: string }>> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/auth/identity`, {
                method: 'GET', headers: this.getAuthHeaders(), cache: 'no-store', redirect: 'error'
            })
            if (!response.ok) return { success: false, code: response.status, message: 'Unable to verify service identity' }
            const result = await response.json()
            return { success: true, code: response.status, data: result.data }
        } catch {
            return { success: false, message: 'Unable to verify service identity' }
        }
    }

    /**
     * 获取房间列表
     */
    async getRooms(params?: {
        page?: number
        limit?: number
        userId?: string  // 过滤特定用户的房间
    }): Promise<ApiResponse> {
        try {
            const queryParams = new URLSearchParams()
            if (params?.page) queryParams.append('page', params.page.toString())
            if (params?.limit) queryParams.append('limit', params.limit.toString())
            if (params?.userId) queryParams.append('user_id', params.userId)  // 服务器期望user_id参数

            const url = `${this.baseUrl}/api/v1/rooms${queryParams.toString() ? '?' + queryParams.toString() : ''}`

            const response = await this.fetchWithAuth(url, {
                method: 'GET',
                headers: this.getAuthHeaders()
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to fetch rooms',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 获取所有房间（公开+私密）
     */
    async getAllRooms(params?: {
        page?: number
        limit?: number
    }): Promise<ApiResponse> {
        try {
            const queryParams = new URLSearchParams()
            if (params?.page) queryParams.append('page', params.page.toString())
            if (params?.limit) queryParams.append('limit', params.limit.toString())
            queryParams.append('include_private', 'true')  // 包含私密房间

            const url = `${this.baseUrl}/api/v1/rooms/all${queryParams.toString() ? '?' + queryParams.toString() : ''}`

            const response = await this.fetchWithAuth(url, {
                method: 'GET',
                headers: this.getAuthHeaders()
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to fetch all rooms',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 创建房间
     */
    async createRoom(params: {
        name: string
        description?: string
        is_private?: boolean
        password?: string
        settings?: any
    }): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify(params)
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to create room',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 获取房间详情
     */
    async getRoomById(roomId: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}`, {
                method: 'GET',
                headers: this.getAuthHeaders()
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to get room',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 获取房间 Relay Token（用于 Yjs WebSocket 连接）
     */
    async getRoomRelayToken(roomId: string, options: { signal?: AbortSignal } = {}): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/relay-token`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                signal: options.signal
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to get relay token',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async getRoomCollaborationState(roomId: string, options: { signal?: AbortSignal } = {}): Promise<ApiResponse<{
        generation: number
        protocolVersion: number
        authorization: { can_view: boolean; can_edit: boolean; role: string | null }
    }>> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${encodeURIComponent(roomId)}/collaboration-state`, {
                method: 'GET',
                headers: { Authorization: `Bearer ${getAccessToken()}` },
                signal: options.signal
            })
            const result = await response.json()
            if (!response.ok) return { success: false, code: response.status, message: result.message || 'Failed to get collaboration state' }
            return { success: true, code: response.status, data: result.data }
        } catch (error) {
            return { success: false, message: error instanceof Error ? error.message : 'Failed to get collaboration state' }
        }
    }

    /**
     * 删除房间
     */
    async deleteRoom(roomId: string, password?: string): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${roomId}`, {
                method: 'DELETE',
                headers: this.getAuthHeaders(),
                body: password ? JSON.stringify({ password }) : undefined
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to delete room',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 加入房间
     */
    async joinRoom(roomId: string, password?: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/join`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify({ password })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to join room',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async inviteUser(roomId: string, email: string, role = 'editor'): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/invite`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify({ email, role })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to invite user',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async joinRoomByInviteCode(token: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/join-by-invite`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify({ token })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to join room by invite code',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async createInviteCode(roomId: string, role = 'editor'): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/invite-codes`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify({ role })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to create invite code',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async getActiveInviteCode(roomId: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/invite-codes/active`, {
                method: 'GET',
                headers: this.getAuthHeaders()
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to get active invite code',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async getRoomMembers(roomId: string, options: { signal?: AbortSignal } = {}): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${encodeURIComponent(roomId)}/members`, {
                method: 'GET',
                headers: this.getAuthHeaders(),
                signal: options.signal
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to fetch room members',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async updateRoomMemberRole(roomId: string, memberId: string, newRole: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/members/${memberId}/role`, {
                method: 'PATCH',
                headers: this.getAuthHeaders(),
                body: JSON.stringify({
                    role: newRole
                })
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to update room member role',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async removeRoomMember(roomId: string, memberId: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/members/${memberId}`, {
                method: 'DELETE',
                headers: this.getAuthHeaders()
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to remove room member',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async transferRoomOwnership(roomId: string, memberId: string): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/members/${memberId}/transfer-ownership`, {
                method: 'POST',
                headers: this.getAuthHeaders()
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to transfer ownership',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async updateRoomSettings(roomId: string, payload: {
        name?: string
        description?: string
        is_private?: boolean
        settings?: any
    }): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/settings`, {
                method: 'PATCH',
                headers: this.getAuthHeaders(),
                body: JSON.stringify(payload)
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to update room settings',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async updateRoomPassword(roomId: string, payload: {
        current_password?: string
        new_password?: string
        is_private?: boolean
    }): Promise<ApiResponse> {
        try {
            const response = await fetch(`${this.baseUrl}/api/v1/rooms/${roomId}/password`, {
                method: 'PATCH',
                headers: this.getAuthHeaders(),
                body: JSON.stringify(payload)
            })

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to update room password',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 获取用户加入的房间列表
     */
    async getMyRooms(): Promise<ApiResponse> {
        const userId = getUserId()
        if (!userId) {
            return {
                success: false,
                errorCode: 'USER_NOT_LOGGED_IN',
                message: 'User not logged in'
            }
        }
        return this.getRooms({ userId })
    }

    /**
     * 上传资源到房间
     */
    async uploadAsset(roomId: string, file: File): Promise<ApiResponse> {
        try {
            const formData = new FormData()
            formData.append('file', file)

            const accessToken = getAccessToken()
            const headers: HeadersInit = {}
            if (accessToken) {
                headers['Authorization'] = `Bearer ${accessToken}`
            }
            // 注意：不要设置 Content-Type，让浏览器自动设置 multipart/form-data 边界

            const response = await this.fetchWithAuth(
                `${this.baseUrl}/api/v1/rooms/${roomId}/assets`,
                {
                    method: 'POST',
                    headers,
                    body: formData
                }
            )

            const result = await response.json()

            if (response.ok) {
                // 如果返回有资源路径，则加 constella:// 协议头
                let patchedData = result.data;
                if (patchedData && typeof patchedData === 'string' && patchedData.startsWith('uploads/assets/')) {
                    patchedData = 'constella://' + patchedData;
                }
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: patchedData
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to upload asset',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 获取房间资源列表
     */
    async getAssets(roomId: string): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(
                `${this.baseUrl}/api/v1/rooms/${roomId}/assets`,
                {
                    method: 'GET',
                    headers: this.getAuthHeaders()
                }
            )

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to get assets',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    /**
     * 删除房间资源
     */
    async deleteAsset(roomId: string, assetId: string): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(
                `${this.baseUrl}/api/v1/rooms/${roomId}/assets/${assetId}`,
                {
                    method: 'DELETE',
                    headers: this.getAuthHeaders()
                }
            )

            const result = await response.json()

            if (response.ok) {
                return {
                    success: true,
                    code: result.code,
                    message: result.message,
                    data: result.data
                }
            } else {
                return {
                    success: false,
                    code: result.code || response.status,
                    message: result.message || 'Failed to delete asset',
                    errorCode: result.data
                }
            }
        } catch (error: any) {
            return {
                success: false,
                message: error.message || 'Network error'
            }
        }
    }

    async getRoomTodos(roomId: string): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${roomId}/todos`, {
                method: 'GET',
                headers: this.getAuthHeaders()
            })
            const result = await response.json()
            return response.ok
                ? { success: true, code: result.code, message: result.message, data: result.data }
                : { success: false, code: result.code || response.status, message: result.message || 'Failed to get todos', errorCode: result.data }
        } catch (error: any) {
            return { success: false, message: error.message || 'Network error' }
        }
    }

    async createRoomTodo(roomId: string, payload: Record<string, any>): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${roomId}/todos`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify(payload)
            })
            const result = await response.json()
            return response.ok
                ? { success: true, code: result.code, message: result.message, data: result.data }
                : { success: false, code: result.code || response.status, message: result.message || 'Failed to create todo', errorCode: result.data }
        } catch (error: any) {
            return { success: false, message: error.message || 'Network error' }
        }
    }

    async updateRoomTodo(roomId: string, todoId: string, payload: Record<string, any>): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${roomId}/todos/${todoId}`, {
                method: 'PATCH',
                headers: this.getAuthHeaders(),
                body: JSON.stringify(payload)
            })
            const result = await response.json()
            return response.ok
                ? { success: true, code: result.code, message: result.message, data: result.data }
                : { success: false, code: result.code || response.status, message: result.message || 'Failed to update todo', errorCode: result.data }
        } catch (error: any) {
            return { success: false, message: error.message || 'Network error' }
        }
    }

    async deleteRoomTodo(roomId: string, todoId: string): Promise<ApiResponse> {
        try {
            const response = await this.fetchWithAuth(`${this.baseUrl}/api/v1/rooms/${roomId}/todos/${todoId}`, {
                method: 'DELETE',
                headers: this.getAuthHeaders()
            })
            const result = await response.json()
            return response.ok
                ? { success: true, code: result.code, message: result.message, data: result.data }
                : { success: false, code: result.code || response.status, message: result.message || 'Failed to delete todo', errorCode: result.data }
        } catch (error: any) {
            return { success: false, message: error.message || 'Network error' }
        }
    }

    private async requestRoomSnapshot<T>(roomId: string, suffix: string, options: RequestInit): Promise<ApiResponse<T>> {
        try {
            const response = await this.fetchWithAuth(
                `${this.baseUrl}/api/v1/rooms/${encodeURIComponent(roomId)}/snapshots${suffix}`,
                { ...options, headers: this.getAuthHeaders() }
            )
            const result = await response.json()
            return response.ok
                ? { success: true, code: result.code, message: result.message, data: result.data }
                : { success: false, code: result.code || response.status, message: result.message, errorCode: result.data }
        } catch (error: unknown) {
            return { success: false, message: error instanceof Error ? error.message : 'Network error' }
        }
    }

    async getRoomSnapshots(roomId: string): Promise<ApiResponse<RoomSnapshotListData>> {
        return this.requestRoomSnapshot(roomId, '', { method: 'GET' })
    }

    async createRoomSnapshot(roomId: string, snapshot: Pick<RoomSnapshot, 'name' | 'auto' | 'state'>): Promise<ApiResponse<RoomSnapshotDetailData>> {
        return this.requestRoomSnapshot(roomId, '', {
            method: 'POST',
            body: JSON.stringify(snapshot)
        })
    }

    async getRoomSnapshot(roomId: string, snapshotId: string): Promise<ApiResponse<RoomSnapshotDetailData>> {
        return this.requestRoomSnapshot(roomId, `/${encodeURIComponent(snapshotId)}`, { method: 'GET' })
    }

    async deleteRoomSnapshot(roomId: string, snapshotId: string): Promise<ApiResponse<{ success: boolean }>> {
        return this.requestRoomSnapshot(roomId, `/${encodeURIComponent(snapshotId)}`, { method: 'DELETE' })
    }

    async restoreRoomSnapshot(roomId: string, snapshotId: string): Promise<ApiResponse<{ success: boolean; snapshotId: string }>> {
        return this.requestRoomSnapshot(roomId, `/${encodeURIComponent(snapshotId)}/restore`, { method: 'POST' })
    }
}

// 导出单例
export const apiService = new ApiService()
