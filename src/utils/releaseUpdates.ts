export type ReleaseLocale = 'zh-CN' | 'en-US'

export interface ReleaseUpdateInfo {
    currentVersion: string
    latestVersion: string
    publishedAt: string | null
    summary: string[]
    releaseTag: string
    releaseUrl: string
}

export interface UpdateCheckResult {
    status: 'update-available' | 'up-to-date' | 'unavailable'
    currentVersion: string
    update: ReleaseUpdateInfo | null
}

export interface UpdateReminderPreferences {
    remindAfterDate: string | null
    ignoredVersion: string | null
}

export interface GithubReleaseResponse {
    tag_name?: string
    draft?: boolean
    prerelease?: boolean
    published_at?: string | null
    body?: string | null
}

export interface CachedGithubRelease {
    etag: string | null
    release: GithubReleaseResponse
}

export interface LatestReleaseLookup {
    result: UpdateCheckResult
    cache: CachedGithubRelease | null
    cacheUpdated: boolean
}

export type ReleaseFetch = (url: string, init?: RequestInit) => Promise<Response>

export const UPDATE_REMINDER_STORAGE_KEY = 'constella.update-reminders.v1'

function parseVersion(value: string): { major: number; minor: number; patch: number; prerelease: string | null } | null {
    const match = value.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/)
    if (!match) return null
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
        prerelease: match[4] || null
    }
}

export function compareVersions(left: string, right: string): number {
    const a = parseVersion(left)
    const b = parseVersion(right)
    if (!a || !b) return 0

    for (const key of ['major', 'minor', 'patch'] as const) {
        if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1
    }
    if (a.prerelease === b.prerelease) return 0
    if (a.prerelease === null) return 1
    if (b.prerelease === null) return -1
    return a.prerelease.localeCompare(b.prerelease, undefined, { numeric: true })
}

function cleanMarkdownLine(line: string): string {
    return line
        .replace(/<[^>]*>/g, '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .replace(/^\s*[-*+]\s+/, '• ')
        .trim()
}

export function extractReleaseSummary(body: string, locale: ReleaseLocale): string[] {
    const heading = locale === 'zh-CN' ? '咱更新了啥？' : "What's changed"
    const lines = body.replace(/\r\n?/g, '\n').split('\n')
    const headingIndex = lines.findIndex(line => line.trim().replace(/\s+#+$/, '') === `## ${heading}`)
    if (headingIndex < 0) return []

    const sectionLines: string[] = []
    for (let index = headingIndex + 1; index < lines.length; index += 1) {
        const line = lines[index]
        if (typeof line !== 'string' || /^##\s+/.test(line.trim())) break
        sectionLines.push(line)
    }

    return sectionLines
        .map(cleanMarkdownLine)
        .filter(Boolean)
        .slice(0, 12)
}

export function evaluateLatestRelease(
    release: GithubReleaseResponse,
    currentVersion: string,
    locale: ReleaseLocale
): UpdateCheckResult {
    const tag = typeof release.tag_name === 'string' ? release.tag_name.trim() : ''
    const latestVersion = tag.replace(/^v/i, '')

    if (!tag || !parseVersion(latestVersion) || !createReleaseUrl(tag)) {
        return { status: 'unavailable', currentVersion, update: null }
    }

    const updateAvailable = release.draft !== true && release.prerelease !== true &&
        compareVersions(latestVersion, currentVersion) > 0

    return {
        status: updateAvailable ? 'update-available' : 'up-to-date',
        currentVersion,
        update: updateAvailable ? {
            currentVersion,
            latestVersion,
            publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
            summary: extractReleaseSummary(typeof release.body === 'string' ? release.body : '', locale),
            releaseTag: tag,
            releaseUrl: createReleaseUrl(tag)!
        } : null
    }
}

/**
 * Query GitHub's latest-release endpoint with injectable transport so response handling
 * can be verified without a live network connection. The caller owns durable caching.
 */
export async function lookupLatestRelease(options: {
    url: string
    currentVersion: string
    locale: ReleaseLocale
    fetcher: ReleaseFetch
    cached?: CachedGithubRelease | null
    signal?: AbortSignal
}): Promise<LatestReleaseLookup> {
    const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Constella-Update-Check'
    }
    if (options.cached?.etag) headers['If-None-Match'] = options.cached.etag

    const cachedResult = () => options.cached
        ? evaluateLatestRelease(options.cached.release, options.currentVersion, options.locale)
        : { status: 'unavailable', currentVersion: options.currentVersion, update: null } as UpdateCheckResult

    try {
        const response = await options.fetcher(options.url, {
            headers,
            signal: options.signal
        })

        if (response.status === 304) {
            return { result: cachedResult(), cache: options.cached || null, cacheUpdated: false }
        }
        if (!response.ok) {
            return {
                result: { status: 'unavailable', currentVersion: options.currentVersion, update: null },
                cache: options.cached || null,
                cacheUpdated: false
            }
        }

        const release = await response.json() as GithubReleaseResponse
        const result = evaluateLatestRelease(release, options.currentVersion, options.locale)
        if (result.status === 'unavailable') {
            return { result, cache: options.cached || null, cacheUpdated: false }
        }

        return {
            result,
            cache: {
                etag: response.headers.get('etag'),
                release
            },
            cacheUpdated: true
        }
    } catch {
        return {
            result: { status: 'unavailable', currentVersion: options.currentVersion, update: null },
            cache: options.cached || null,
            cacheUpdated: false
        }
    }
}

export function createReleaseUrl(tag: string): string | null {
    if (!/^[0-9A-Za-z][0-9A-Za-z._+-]{0,100}$/.test(tag)) return null
    return `https://github.com/TiiJeiJ8/Constella/releases/tag/${encodeURIComponent(tag)}`
}

export function getLocalCalendarDate(date = new Date()): string {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

export function readUpdateReminderPreferences(): UpdateReminderPreferences {
    try {
        const value = JSON.parse(localStorage.getItem(UPDATE_REMINDER_STORAGE_KEY) || '{}') as Partial<UpdateReminderPreferences>
        return {
            remindAfterDate: typeof value.remindAfterDate === 'string' ? value.remindAfterDate : null,
            ignoredVersion: typeof value.ignoredVersion === 'string' ? value.ignoredVersion : null
        }
    } catch {
        return { remindAfterDate: null, ignoredVersion: null }
    }
}

export function shouldShowAutomaticUpdateNotice(
    preferences: UpdateReminderPreferences,
    latestVersion: string,
    now = new Date()
): boolean {
    if (preferences.ignoredVersion && compareVersions(latestVersion, preferences.ignoredVersion) === 0) return false
    return preferences.remindAfterDate !== getLocalCalendarDate(now)
}

export function saveUpdateReminderPreferences(preferences: UpdateReminderPreferences): void {
    try {
        localStorage.setItem(UPDATE_REMINDER_STORAGE_KEY, JSON.stringify(preferences))
    } catch {
        // The dialog remains dismissible when browser storage is unavailable.
    }
}
