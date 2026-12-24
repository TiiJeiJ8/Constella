import { onMounted, onUnmounted, ref, type Ref } from 'vue'
import { apiService } from '@/services/api'
import { imageCacheService } from '@/services/imageCache'
import { getUserId } from '@/utils/storage'

interface AssetLike {
    id: string
    name: string
    type: string
    size?: number
    url: string
    uploadedAt?: string
    originalUrl?: string
    originalHash?: string
    originalWidth?: number
    originalHeight?: number
    previewUrl?: string
    previewWidth?: number
    previewHeight?: number
    previewReady?: boolean
    [key: string]: unknown
}

/** Overlay-only catalogue metadata; never write polling results into Yjs. */
export function withCurrentImageAsset<T extends { content?: { kind?: string; data?: string; metadata?: Record<string, unknown> } }>(
    node: T,
    assets: ReadonlyArray<AssetLike>
): T {
    if (node.content?.kind !== 'image') return node
    const metadata = node.content.metadata || {}
    const storedPath = String(node.content.data || '')
    const legacyMatch = storedPath.match(/\/(?:uploads\/assets|rooms\/[^/]+\/assets)\/([^/?#]+)/)
    const legacyUploadMatch = storedPath.match(/\/uploads\/assets\/[^/]+\/([^/?#]+)/)
    const assetId = String(metadata.assetId || legacyUploadMatch?.[1] || legacyMatch?.[1] || '').replace(/\.[a-z0-9]+$/i, '')
    const asset = assets.find(item => item.id === assetId)
    if (!asset) return node
    return {
        ...node,
        content: {
            ...node.content,
            metadata: {
                ...metadata,
                assetId: asset.id,
                name: asset.name,
                type: asset.type,
                originalHash: asset.originalHash,
                originalWidth: asset.originalWidth,
                originalHeight: asset.originalHeight,
                previewUrl: asset.previewUrl,
                previewWidth: asset.previewWidth,
                previewHeight: asset.previewHeight,
                uploadedAt: asset.uploadedAt,
                size: asset.size,
                version: asset.originalHash || asset.uploadedAt || metadata.version
            }
        }
    }
}

interface PointLike {
    x: number
    y: number
}

interface UseCanvasAssetsOptions {
    roomId: string
    t: (key: string) => string
    toast: { success: (message: string) => void; error: (message: string) => void }
    canUploadAssets?: Ref<boolean>
    canEditCanvas?: Ref<boolean>
    yjsNodes: any
    canvasAreaRef: Ref<HTMLElement | null>
    stagePosition: Ref<PointLike>
    stageScale: Ref<number>
}

export function useCanvasAssets(options: UseCanvasAssetsOptions) {
    const { roomId, t, toast, canUploadAssets, canEditCanvas, yjsNodes, canvasAreaRef, stagePosition, stageScale } = options

    const roomAssets = ref<AssetLike[]>([])
    let assetsRefreshInterval: ReturnType<typeof setInterval> | null = null

    function getMimeTypeFromUrl(url: string) {
        const extension = url.split('.').pop()?.toLowerCase()
        switch (extension) {
            case 'png':
            case 'jpg':
            case 'jpeg':
            case 'gif':
            case 'bmp':
            case 'webp':
                return 'image'
            case 'mp4':
            case 'webm':
            case 'ogg':
                return 'video'
            case 'mp3':
            case 'wav':
                return 'audio'
            case 'pdf':
                return 'pdf'
            default:
                return 'file'
        }
    }

    function toAbsoluteAssetUrl(url: string) {
        const baseUrl = apiService.getBaseUrl()
        if (url.startsWith('http') || url.startsWith('blob:') || url.startsWith('data:')) return url
        if (url.startsWith('constella://')) return `${baseUrl}/${url.replace(/^constella:\/\//, '')}`
        if (url.startsWith('/')) return `${baseUrl}${url}`
        return `${baseUrl}/${url}`
    }

    async function loadRoomAssets() {
        try {
            console.log('[Canvas] Loading assets for room:', roomId)
            const response = await apiService.getAssets(roomId)

            if (response.success && Array.isArray(response.data)) {
                const nextAssets = response.data.map((asset: AssetLike) => ({
                    ...asset,
                    url: toAbsoluteAssetUrl(asset.url),
                    type: asset.type || getMimeTypeFromUrl(asset.url)
                }))
                await imageCacheService.retainRoomAssets({
                    serverUrl: apiService.getBaseUrl(), userId: getUserId() || 'anonymous', roomId
                }, nextAssets.map(asset => asset.id)).catch(() => undefined)
                roomAssets.value = nextAssets
                console.log('[Canvas] Loaded', roomAssets.value.length, 'assets')
            } else if (response.code === 403 || response.code === 404) {
                await imageCacheService.clear({
                    serverUrl: apiService.getBaseUrl(), userId: getUserId() || undefined, roomId
                }).catch(() => undefined)
                roomAssets.value = []
            }
        } catch (error) {
            console.error('[Canvas] Failed to load assets:', error)
        }
    }

    async function handleAssetUpload(uploadData: any) {
        if (canUploadAssets && !canUploadAssets.value) {
            toast.error(t('canvas.permissionDenied'))
            return
        }
        console.log('[Canvas] Asset upload:', uploadData)

        if (uploadData && uploadData.success === true && uploadData.asset) {
            const serverAsset = uploadData.asset
            const fullUrl = toAbsoluteAssetUrl(String(serverAsset.url || ''))

            roomAssets.value.push({
                id: serverAsset.id,
                name: serverAsset.name,
                type: serverAsset.type,
                size: serverAsset.size,
                url: fullUrl,
                uploadedAt: serverAsset.uploadedAt,
                originalUrl: serverAsset.originalUrl,
                originalHash: serverAsset.originalHash,
                originalWidth: serverAsset.originalWidth,
                originalHeight: serverAsset.originalHeight,
                previewUrl: serverAsset.previewUrl,
                previewWidth: serverAsset.previewWidth,
                previewHeight: serverAsset.previewHeight,
                previewReady: serverAsset.previewReady
            })

            await loadRoomAssets()
            toast.success(t('canvas.toast.uploadSuccess'))
            return
        }

        const asset = await uploadRoomAsset(uploadData.file)
        if (asset) {
            toast.success(t('canvas.toast.uploadSuccess'))
        }
    }

    async function uploadRoomAsset(file: File): Promise<AssetLike | null> {
        if (canUploadAssets && !canUploadAssets.value) {
            toast.error(t('canvas.permissionDenied'))
            return null
        }

        const response = await apiService.uploadAsset(roomId, file)
        if (!response.success) {
            console.error('[Canvas] Asset upload failed:', response.message)
            toast.error(t('canvas.toast.uploadFailed'))
            return null
        }

        const data = response.data
        const serverAsset = typeof data === 'string'
            ? {
                id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: file.name,
                type: file.type || getMimeTypeFromUrl(data),
                size: file.size,
                url: data
            }
            : data as AssetLike

        const assetUrl = toAbsoluteAssetUrl(String(serverAsset.url || ''))

        const asset = {
            ...serverAsset,
            name: serverAsset.name || file.name,
            type: serverAsset.type || file.type || getMimeTypeFromUrl(assetUrl),
            size: serverAsset.size || file.size,
            url: assetUrl
        }

        roomAssets.value.push(asset)
        await loadRoomAssets()
        return asset
    }

    async function handleAssetDelete(assetId: string) {
        if (canUploadAssets && !canUploadAssets.value) {
            toast.error(t('canvas.permissionDenied'))
            return
        }
        const index = roomAssets.value.findIndex(asset => asset.id === assetId)
        if (index === -1) return

        const asset = roomAssets.value[index]
        if (!asset) return

        if (!asset.url.startsWith('blob:')) {
            const response = await apiService.deleteAsset(roomId, assetId)
            if (!response.success) {
                console.error('[Canvas] Asset delete failed:', response.message)
                toast.error(t('canvas.toast.deleteFailed'))
                return
            }
        } else {
            URL.revokeObjectURL(asset.url)
        }

        await imageCacheService.clear({
            serverUrl: apiService.getBaseUrl(),
            userId: getUserId() || undefined,
            roomId,
            assetId
        }).catch(() => undefined)
        roomAssets.value.splice(index, 1)
        console.log('[Canvas] Asset deleted:', assetId)
        await loadRoomAssets()
    }

    function getCanvasPointFromClient(clientX: number, clientY: number): PointLike {
        const canvasArea = canvasAreaRef.value
        if (!canvasArea) {
            return { x: 0, y: 0 }
        }

        const rect = canvasArea.getBoundingClientRect()
        return {
            x: (clientX - rect.left - stagePosition.value.x) / stageScale.value,
            y: (clientY - rect.top - stagePosition.value.y) / stageScale.value
        }
    }

    function getViewportCenterCanvasPoint(): PointLike {
        const canvasArea = canvasAreaRef.value
        if (!canvasArea) {
            return { x: 0, y: 0 }
        }

        const rect = canvasArea.getBoundingClientRect()
        return getCanvasPointFromClient(rect.left + rect.width / 2, rect.top + rect.height / 2)
    }

    function createAssetNode(asset: AssetLike, position?: PointLike) {
        if (canEditCanvas && !canEditCanvas.value) {
            toast.error(t('canvas.permissionDenied'))
            return
        }
        const baseUrl = apiService.getBaseUrl()
        let nodeUrl = asset.url
        if (nodeUrl.startsWith(baseUrl + '/')) {
            nodeUrl = 'constella:/' + nodeUrl.slice(baseUrl.length)
        }

        const nodeId = `node-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        const width = 200
        const height = 150
        const targetPosition = position || getViewportCenterCanvasPoint()

        yjsNodes.createNode({
            id: nodeId,
            x: targetPosition.x - width / 2,
            y: targetPosition.y - height / 2,
            width,
            height,
            fill: '#ffffff',
            stroke: '#e0e0e0',
            content: {
                kind: 'image',
                data: nodeUrl,
                metadata: {
                    assetId: asset.id,
                    name: asset.name,
                    type: asset.type,
                    roomId,
                    originalHash: asset.originalHash,
                    originalWidth: asset.originalWidth,
                    originalHeight: asset.originalHeight,
                    previewUrl: asset.previewUrl,
                    previewWidth: asset.previewWidth,
                    previewHeight: asset.previewHeight,
                    version: asset.originalHash,
                    uploadedAt: asset.uploadedAt,
                    size: asset.size
                }
            }
        })

        console.log('[Canvas] Image node created:', nodeId, targetPosition)
        return nodeId
    }

    function handleAssetInsert(asset: AssetLike, position?: PointLike) {
        console.log('[Canvas] Insert asset:', asset)
        return createAssetNode(asset, position)
    }

    function handleCanvasDragOver(event: DragEvent) {
        if (canEditCanvas && !canEditCanvas.value) return
        const hasAsset = Array.from(event.dataTransfer?.types || []).includes('application/x-constella-asset')
        if (!hasAsset || !event.dataTransfer) return
        event.dataTransfer.dropEffect = 'copy'
    }

    function handleCanvasDrop(event: DragEvent) {
        if (canEditCanvas && !canEditCanvas.value) {
            return
        }
        const rawAsset = event.dataTransfer?.getData('application/x-constella-asset')
        if (!rawAsset) return

        try {
            const asset = JSON.parse(rawAsset) as AssetLike
            handleAssetInsert(asset, getCanvasPointFromClient(event.clientX, event.clientY))
        } catch (error) {
            console.error('[Canvas] Failed to parse dropped asset:', error)
        }
    }

    onMounted(() => {
        if (!roomId) return
        loadRoomAssets()
        assetsRefreshInterval = setInterval(() => {
            loadRoomAssets()
        }, 4000)
    })

    onUnmounted(() => {
        if (assetsRefreshInterval) {
            clearInterval(assetsRefreshInterval)
            assetsRefreshInterval = null
        }
    })

    return {
        roomAssets,
        loadRoomAssets,
        handleAssetUpload,
        uploadRoomAsset,
        handleAssetDelete,
        handleAssetInsert,
        handleCanvasDragOver,
        handleCanvasDrop,
        getCanvasPointFromClient,
        getViewportCenterCanvasPoint
    }
}
