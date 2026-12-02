export const PLUGIN_ARCHIVE_EXTENSION = '.constella-plugin'
export const PLUGIN_MANIFEST_FILE = 'manifest.json'
export const PLUGIN_INSTALLATION_FILE = 'installation.json'
export const PLUGIN_DEVELOPMENT_FILE = 'development.json'

export const CONSTELLA_PLUGIN_API_VERSION = 1
export const PLUGIN_PERMISSION_CATALOG = [
    'clipboard.read',
    'clipboard.write',
    'network.fetch',
    'external.open'
] as const
export type PluginPermission = typeof PLUGIN_PERMISSION_CATALOG[number]

interface SemanticVersion {
    major: number
    minor: number
    patch: number
    prerelease: string | null
}

function parseSemanticVersion(value: string): SemanticVersion | null {
    const match = value.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/)
    if (!match) return null
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
        prerelease: match[4] || null
    }
}

function compareSemanticVersions(left: SemanticVersion, right: SemanticVersion): number {
    for (const key of ['major', 'minor', 'patch'] as const) {
        if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
    }
    if (left.prerelease === right.prerelease) return 0
    if (left.prerelease === null) return 1
    if (right.prerelease === null) return -1
    return left.prerelease.localeCompare(right.prerelease, undefined, { numeric: true })
}

function compareVersionToTuple(version: SemanticVersion, major: number, minor: number, patch: number): number {
    return compareSemanticVersions(version, { major, minor, patch, prerelease: null })
}

/** Supports exact, caret, tilde and comparator ranges joined with spaces or ||. */
export function isConstellaVersionCompatible(range: string | undefined, hostVersion: string): boolean {
    if (!range?.trim()) return true
    const current = parseSemanticVersion(hostVersion)
    if (!current) return false

    return range.split('||').some(alternative => {
        const terms = alternative.trim().split(/\s+/).filter(Boolean)
        if (terms.length === 0) return false

        return terms.every(term => {
            const match = term.match(/^(\^|~|>=|<=|>|<|=)?(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/)
            if (!match) return false
            const operator = match[1] || '='
            const target = parseSemanticVersion(match[2] || '')
            if (!target) return false
            const comparison = compareSemanticVersions(current, target)

            if (operator === '=') return comparison === 0
            if (operator === '>=') return comparison >= 0
            if (operator === '>') return comparison > 0
            if (operator === '<=') return comparison <= 0
            if (operator === '<') return comparison < 0

            if (operator === '~') {
                return comparison >= 0 && compareVersionToTuple(current, target.major, target.minor + 1, 0) < 0
            }

            const upperBound: [number, number, number] = target.major > 0
                ? [target.major + 1, 0, 0]
                : target.minor > 0
                    ? [0, target.minor + 1, 0]
                    : [0, 0, target.patch + 1]
            return comparison >= 0 && compareVersionToTuple(current, ...upperBound) < 0
        })
    })
}

export function isKnownPluginPermission(value: string): value is PluginPermission {
    return (PLUGIN_PERMISSION_CATALOG as readonly string[]).includes(value)
}

export function isPluginApiCompatible(pluginApi: number | undefined): boolean {
    return pluginApi === undefined || pluginApi === CONSTELLA_PLUGIN_API_VERSION
}

export interface PluginPackageNodeManifest {
    kind: string
    label: string
    description: string
    icon?: string
    renderer: string
    editor?: string
    editable?: boolean
    supportsCardMode?: boolean
    supportsFontSizeControl?: boolean
}

export interface PluginPackageManifest {
    id: string
    name: string
    version: string
    description?: string
    author?: string
    homepage?: string
    engine?: {
        constella?: string
        pluginApi?: number
    }
    nodes: PluginPackageNodeManifest[]
    i18n?: Record<string, string>
    permissions?: string[]
}

export function isPluginCompatibleWithHost(manifest: PluginPackageManifest, hostVersion: string): boolean {
    return isPluginApiCompatible(manifest.engine?.pluginApi) &&
        isConstellaVersionCompatible(manifest.engine?.constella, hostVersion)
}

export function assessPluginCompatibility(manifest: PluginPackageManifest, hostVersion: string): {
    compatible: boolean
    missingPluginApiDeclaration: boolean
} {
    return {
        compatible: isPluginCompatibleWithHost(manifest, hostVersion),
        missingPluginApiDeclaration: manifest.engine?.pluginApi === undefined
    }
}

export interface InstalledPluginRecord {
    id: string
    name: string
    version: string
    description?: string
    author?: string
    homepage?: string
    installedAt: string
    enabled: boolean
    source: 'directory' | 'archive'
    installDir: string
    archivePath?: string
    manifest: PluginPackageManifest
}

export interface DevelopmentPluginRecord {
    id: string
    name: string
    version: string
    description?: string
    author?: string
    homepage?: string
    enabled: boolean
    addedAt: string
    sourcePath: string
    manifest: PluginPackageManifest
}

export type PluginDiagnosticSeverity = 'error' | 'warning' | 'info'

export type PluginDiagnosticSource = 'builtin' | 'installed' | 'development'

export interface PluginDiagnosticRecord {
    id: string
    source: PluginDiagnosticSource
    severity: PluginDiagnosticSeverity
    scope: 'electron' | 'runtime'
    stage: 'watch' | 'manifest' | 'i18n' | 'module-load' | 'registration' | 'unknown'
    pluginId?: string
    pluginName?: string
    sourcePath?: string
    filePath?: string
    nodeKind?: string
    message: string
    detail?: string
    timestamp: string
}
