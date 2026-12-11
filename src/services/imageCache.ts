import { getUserId } from '@/utils/storage'

const DB_NAME = 'constella-image-cache'
const STORE_NAME = 'images'
const DB_VERSION = 1
export const IMAGE_CACHE_LIMIT_BYTES = 500 * 1024 * 1024
export const IMAGE_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export interface ImageCacheScope {
    serverUrl: string
    userId: string
    roomId: string
    assetId: string
}

export type ImageCacheVariant = 'original' | 'preview'

export interface ImageCacheStats {
    entries: number
    totalBytes: number
    maxBytes: number
}

interface ImageCacheEntry extends ImageCacheScope {
    key: string
    version: string
    variant?: ImageCacheVariant
    blob: Blob
    size: number
    lastAccess: number
    createdAt: number
}

export interface ImageCacheServiceOptions {
    /** Configurable mainly so the real IndexedDB behavior can be tested with small entries. */
    limitBytes?: number
    maxAgeMs?: number
}

function normalizedServer(serverUrl: string): string {
    return serverUrl.replace(/\/+$/, '').toLowerCase()
}

function makeKey(scope: ImageCacheScope, version: string, variant: ImageCacheVariant): string {
    return [normalizedServer(scope.serverUrl), scope.userId, scope.roomId, scope.assetId, variant === 'original' ? version : `preview:${version}`]
        .map((part) => encodeURIComponent(part))
        .join('|')
}

function roomScopeKey(scope: Pick<ImageCacheScope, 'serverUrl' | 'userId' | 'roomId'>): string {
    return [normalizedServer(scope.serverUrl), scope.userId, scope.roomId].map(encodeURIComponent).join('|')
}

function openDb(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable'))
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION)
        request.onupgradeneeded = () => {
            const db = request.result
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' })
                store.createIndex('lastAccess', 'lastAccess')
                store.createIndex('scope', ['serverUrl', 'userId', 'roomId'])
            }
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error || new Error('Unable to open image cache'))
    })
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error || new Error('Image cache request failed'))
    })
}

async function allEntries(db: IDBDatabase): Promise<ImageCacheEntry[]> {
    const transaction = db.transaction(STORE_NAME, 'readonly')
    return requestValue(transaction.objectStore(STORE_NAME).getAll()) as Promise<ImageCacheEntry[]>
}

async function pruneExpired(db: IDBDatabase, maxAgeMs = IMAGE_CACHE_MAX_AGE_MS): Promise<void> {
    const entries = await allEntries(db)
    const cutoff = Date.now() - maxAgeMs
    const keys = entries.filter((entry) => entry.lastAccess < cutoff).map((entry) => entry.key)
    if (keys.length) await runWrite(db, (store) => keys.forEach((key) => store.delete(key)))
}

async function runWrite(db: IDBDatabase, action: (store: IDBObjectStore) => void): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite')
        action(transaction.objectStore(STORE_NAME))
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error || new Error('Image cache update failed'))
        transaction.onabort = () => reject(transaction.error || new Error('Image cache update was aborted'))
    })
}

function isInScope(entry: ImageCacheEntry, scope: Partial<ImageCacheScope>): boolean {
    return (!scope.serverUrl || normalizedServer(entry.serverUrl) === normalizedServer(scope.serverUrl))
        && (!scope.userId || entry.userId === scope.userId)
        && (!scope.roomId || entry.roomId === scope.roomId)
        && (!scope.assetId || entry.assetId === scope.assetId)
}

export class ImageCacheService {
    private openPromise: Promise<IDBDatabase> | null = null
    private mutationQueue: Promise<void> = Promise.resolve()
    private cacheGeneration = 0
    private roomAssetCatalogs = new Map<string, { assetIds: ReadonlySet<string>; reconciled: boolean }>()

    private readonly limitBytes: number
    private readonly maxAgeMs: number

    constructor(options: ImageCacheServiceOptions = {}) {
        this.limitBytes = options.limitBytes ?? IMAGE_CACHE_LIMIT_BYTES
        this.maxAgeMs = options.maxAgeMs ?? IMAGE_CACHE_MAX_AGE_MS
    }

    private db(): Promise<IDBDatabase> {
        if (!this.openPromise) {
            this.openPromise = openDb().catch((error) => {
                this.openPromise = null
                throw error
            })
        }
        return this.openPromise
    }

    private mutate<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.mutationQueue.catch(() => undefined).then(operation)
        this.mutationQueue = result.then(() => undefined, () => undefined)
        return result
    }

    private isListedAsset(scope: ImageCacheScope): boolean {
        return this.roomAssetCatalogs.get(roomScopeKey(scope))?.assetIds.has(scope.assetId) ?? true
    }

    /** Cache-only lookup for passive previews. A miss never starts a download. */
    async getCached(options: ImageCacheScope & {
        version: string
        variant?: ImageCacheVariant
    }): Promise<Blob | null> {
        const { version, variant = 'original', ...scope } = options
        const generation = this.cacheGeneration
        if (!this.isListedAsset(scope)) return null
        try {
            // Do not race queued clears or catalogue reconciliation from this session.
            await this.mutationQueue
            if (generation !== this.cacheGeneration || !this.isListedAsset(scope)) return null
            const db = await this.db()
            const transaction = db.transaction(STORE_NAME, 'readonly')
            const cached = await requestValue(transaction.objectStore(STORE_NAME).get(makeKey(scope, version, variant))) as ImageCacheEntry | undefined
            if (generation !== this.cacheGeneration || !this.isListedAsset(scope)
                || !cached || !(cached.blob instanceof Blob) || !Number.isFinite(cached.lastAccess)
                || cached.version !== version || (cached.variant ?? 'original') !== variant
                || normalizedServer(cached.serverUrl) !== normalizedServer(scope.serverUrl)
                || cached.userId !== scope.userId || cached.roomId !== scope.roomId || cached.assetId !== scope.assetId
                || Date.now() - cached.lastAccess >= this.maxAgeMs) return null
            return cached.blob
        } catch {
            // IndexedDB disabled, closed or unavailable is a normal placeholder state.
            return null
        }
    }

    async getOrFetch(options: ImageCacheScope & {
        version: string
        variant?: ImageCacheVariant
        fetchBlob: () => Promise<Blob>
    }): Promise<Blob> {
        const { version, variant = 'original', fetchBlob, ...scope } = options
        const key = makeKey(scope, version, variant)
        const generation = this.cacheGeneration
        if (!this.isListedAsset(scope)) return fetchBlob()
        let db: IDBDatabase | undefined
        try {
            db = await this.db()
            const transaction = db.transaction(STORE_NAME, 'readonly')
            const cached = await requestValue(transaction.objectStore(STORE_NAME).get(key)) as ImageCacheEntry | undefined
            if (cached && this.isListedAsset(scope) && Date.now() - cached.lastAccess < this.maxAgeMs) {
                // Cache hits remain usable even when IndexedDB has become
                // read-only or quota-limited and cannot update the LRU stamp.
                const cacheDb = db
                void this.mutate(async () => {
                    if (generation !== this.cacheGeneration || !this.isListedAsset(scope)) return
                    await runWrite(cacheDb, (store) => store.put({ ...cached, lastAccess: Date.now() }))
                }).catch(() => undefined)
                return cached.blob
            }
            if (cached) await runWrite(db, (store) => store.delete(key))
        } catch {
            // Cache failures never prevent viewing the downloaded original.
            db = undefined
        }

        const blob = await fetchBlob()
        // A caller may provide a lower limit for constrained environments (and
        // for deterministic validation). Respect the configured service limit
        // instead of the process-wide default here.
        if (!db || blob.size > this.limitBytes || generation !== this.cacheGeneration || !this.isListedAsset(scope)) return blob
        try {
            const cacheDb = db
            await this.mutate(async () => {
                // A logout, revocation or explicit clear while the image was being
                // downloaded must not repopulate the just-cleared cache.
                if (generation !== this.cacheGeneration || !this.isListedAsset(scope)) return
                const entries = await allEntries(cacheDb)
                const now = Date.now()
                const stale = entries.filter((entry) => now - entry.lastAccess >= this.maxAgeMs
                    || (isInScope(entry, scope) && entry.assetId === scope.assetId && entry.version !== version))
                const retained = entries.filter((entry) => !stale.includes(entry) && entry.key !== key)
                const projectedSize = retained.reduce((sum, entry) => sum + entry.size, 0) + blob.size
                const lru = retained.sort((left, right) => left.lastAccess - right.lastAccess)
                let total = projectedSize
                const evict = new Set(stale.map((entry) => entry.key))
                for (const entry of lru) {
                    if (total <= this.limitBytes) break
                    evict.add(entry.key)
                    total -= entry.size
                }
                await runWrite(cacheDb, (store) => {
                    for (const oldKey of evict) store.delete(oldKey)
                    store.put({
                        key, ...scope, serverUrl: normalizedServer(scope.serverUrl), version, variant,
                        blob, size: blob.size, lastAccess: now, createdAt: now
                    } satisfies ImageCacheEntry)
                })
            })
        } catch {
            // Quota errors and browser privacy modes are intentionally non-fatal.
        }
        return blob
    }

    async getStats(scope: Partial<ImageCacheScope> = {}): Promise<ImageCacheStats> {
        try {
            const db = await this.db()
            await this.mutate(() => pruneExpired(db, this.maxAgeMs))
            const entries = (await allEntries(db)).filter((entry) => isInScope(entry, scope))
            return {
                entries: entries.length,
                totalBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
                maxBytes: this.limitBytes
            }
        } catch {
            return { entries: 0, totalBytes: 0, maxBytes: this.limitBytes }
        }
    }

    /** Reconcile even the first catalogue load with assets cached in earlier sessions. */
    async retainRoomAssets(
        scope: Pick<ImageCacheScope, 'serverUrl' | 'userId' | 'roomId'>,
        assetIds: ReadonlyArray<string>
    ): Promise<void> {
        const roomScope = { serverUrl: scope.serverUrl, userId: scope.userId, roomId: scope.roomId }
        const key = roomScopeKey(roomScope)
        const retained = new Set(assetIds)
        const previous = this.roomAssetCatalogs.get(key)
        if (previous?.reconciled && previous.assetIds.size === retained.size && [...retained].every(id => previous.assetIds.has(id))) return
        // Publish before waiting for IndexedDB so an in-flight deleted asset
        // cannot refill the cache once this catalogue has become authoritative.
        const catalog = { assetIds: retained, reconciled: false }
        this.roomAssetCatalogs.set(key, catalog)
        await this.mutate(async () => {
            const db = await this.db()
            const entries = await allEntries(db)
            const keys = entries.filter(entry => isInScope(entry, roomScope) && !retained.has(entry.assetId)).map(entry => entry.key)
            if (keys.length) await runWrite(db, store => keys.forEach(oldKey => store.delete(oldKey)))
        })
        catalog.reconciled = true
    }

    async clear(scope: Partial<ImageCacheScope> = {}): Promise<void> {
        this.cacheGeneration += 1
        await this.mutate(async () => {
            const db = await this.db()
            const entries = await allEntries(db)
            const keys = entries.filter((entry) => isInScope(entry, scope)).map((entry) => entry.key)
            await runWrite(db, (store) => keys.forEach((key) => store.delete(key)))
        })
    }

    async clearCurrentUser(): Promise<void> {
        const userId = getUserId()
        if (!userId) return
        const scope: Partial<ImageCacheScope> = { userId }
        await this.clear(scope)
    }
}

export const imageCacheService = new ImageCacheService()

