import { i18n } from '@/locales'
import { pluginRegistry, type NodePlugin } from './index'
import { moduleUrl, nodeMessage } from './viewProtocol'
import { assessPluginCompatibility } from './package'
import type {
    DevelopmentPluginRecord,
    InstalledPluginRecord,
    PluginPackageManifest,
    PluginPackageNodeManifest
} from './package'

function createPluginDiagnosticId(
    pluginId: string,
    stage: 'i18n' | 'module-load' | 'registration',
    filePath?: string,
    nodeKind?: string
): string {
    return `${pluginId}:${stage}:${filePath || ''}:${nodeKind || ''}`
}

function reportPluginDiagnostic(args: {
    source: 'installed' | 'development'
    severity?: 'error' | 'warning' | 'info'
    stage: 'i18n' | 'module-load' | 'registration'
    pluginId: string
    pluginName?: string
    sourcePath?: string
    filePath?: string
    nodeKind?: string
    message: string
    detail?: string
}) {
    pluginRegistry.reportPluginDiagnostic({
        id: createPluginDiagnosticId(args.pluginId, args.stage, args.filePath, args.nodeKind),
        source: args.source,
        severity: args.severity || 'error',
        scope: 'runtime',
        stage: args.stage,
        pluginId: args.pluginId,
        pluginName: args.pluginName,
        sourcePath: args.sourcePath,
        filePath: args.filePath,
        nodeKind: args.nodeKind,
        message: args.message,
        detail: args.detail,
        timestamp: new Date().toISOString()
    })
}

function canLoadExternalPlugin(args: {
    source: 'installed' | 'development'
    pluginId: string
    pluginName: string
    sourcePath: string
    manifest: PluginPackageManifest
}): boolean {
    const hostVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0'
    const compatibility = assessPluginCompatibility(args.manifest, hostVersion)
    if (compatibility.compatible) {
        if (compatibility.missingPluginApiDeclaration) {
            reportPluginDiagnostic({
                source: args.source,
                severity: 'warning',
                stage: 'registration',
                pluginId: args.pluginId,
                pluginName: args.pluginName,
                sourcePath: args.sourcePath,
                message: 'Loaded legacy plugin without an engine.pluginApi declaration; compatibility cannot be verified'
            })
        }
        return true
    }

    const requirements = [
        args.manifest.engine?.constella ? `Constella ${args.manifest.engine.constella}` : '',
        args.manifest.engine?.pluginApi !== undefined ? `plugin API ${args.manifest.engine.pluginApi}` : ''
    ].filter(Boolean).join(' and ') || 'a compatible plugin API'
    reportPluginDiagnostic({
        source: args.source,
        severity: 'warning',
        stage: 'registration',
        pluginId: args.pluginId,
        pluginName: args.pluginName,
        sourcePath: args.sourcePath,
        message: `Skipped plugin because it requires ${requirements}; this app is ${hostVersion} with plugin API 1`
    })
    return false
}

const resourceUrls = new Set<string>()

type RuntimePlugin = InstalledPluginRecord | DevelopmentPluginRecord
type Source = 'installed' | 'development'
type Resources = Awaited<ReturnType<NonNullable<Window['electron']>['openPluginResources']>>
type PluginInfo = { source: Source, pluginId: string, pluginName: string, sourcePath: string }

export async function releasePluginResources() {
    const urls = Array.from(resourceUrls)
    resourceUrls.clear()
    await Promise.allSettled(urls.map(url => window.electron?.closePluginResources(url)))
}

function buildRuntimePlugin(
    info: PluginInfo,
    node: PluginPackageNodeManifest,
    resources: Resources,
    externalView: typeof import('./externalView').externalView
): NodePlugin {
    const { kind } = node
    const messages = () => resources.locales[i18n.global.locale.value]
    function view(type: 'renderer' | 'editor', filePath: string) {
        return externalView(type, kind, moduleUrl(resources.baseUrl, filePath), () => {
            reportPluginDiagnostic({
                ...info, stage: 'module-load', nodeKind: kind, filePath,
                message: 'Unable to load or display the external plugin ' + type
            })
        })
    }
    return {
        meta: {
            kind,
            get label() { return nodeMessage(messages(), 'nodeTypes', kind) ?? node.label },
            get description() { return nodeMessage(messages(), 'nodeTypeDesc', kind) ?? node.description },
            icon: node.icon || (info.source === 'installed' ? 'P' : 'D'),
            editable: node.editable ?? Boolean(node.editor),
            supportsCardMode: node.supportsCardMode ?? false,
            supportsFontSizeControl: node.supportsFontSizeControl
        },
        renderer: view('renderer', node.renderer),
        editor: node.editor ? view('editor', node.editor) : undefined
    }
}

async function registerExternalPlugins(source: Source, plugins: RuntimePlugin[]) {
    const seen = new Set<string>()
    for (const plugin of plugins) {
        if (!plugin.enabled) continue
        const info = {
            source, pluginId: plugin.id, pluginName: plugin.name,
            sourcePath: 'installDir' in plugin ? plugin.installDir : plugin.sourcePath
        }
        if (seen.has(plugin.id)) {
            reportPluginDiagnostic({ ...info, stage: 'registration', severity: 'warning', message: 'Duplicate plugin ID' })
            continue
        }
        seen.add(plugin.id)
        if (!canLoadExternalPlugin({ ...info, manifest: plugin.manifest })) continue
        try {
            const { externalView } = await import('./externalView')
            const resources = await window.electron!.openPluginResources(source, plugin.id)
            resourceUrls.add(resources.baseUrl)
            for (const [locale, filePath] of Object.entries(plugin.manifest.i18n ?? {})) {
                if (!resources.locales[locale]) {
                    reportPluginDiagnostic({ ...info, stage: 'i18n', filePath, message: 'Failed to read locale ' + locale })
                }
            }
            for (const node of plugin.manifest.nodes) {
                if (pluginRegistry.has(node.kind)) {
                    reportPluginDiagnostic({
                        ...info, stage: 'registration', nodeKind: node.kind, severity: 'warning',
                        message: 'Skipped an already registered node kind: ' + node.kind
                    })
                    continue
                }
                try {
                    pluginRegistry.register(buildRuntimePlugin(info, node, resources, externalView))
                } catch {
                    reportPluginDiagnostic({ ...info, stage: 'registration', nodeKind: node.kind, message: 'Invalid plugin entry' })
                }
            }
        } catch {
            reportPluginDiagnostic({ ...info, stage: 'registration', message: 'Unable to open plugin resources' })
        }
    }
}

export function registerInstalledPluginsRuntime(plugins: InstalledPluginRecord[]) {
    return registerExternalPlugins('installed', plugins)
}

export function registerDevelopmentPluginsRuntime(plugins: DevelopmentPluginRecord[]) {
    return registerExternalPlugins('development', plugins)
}
