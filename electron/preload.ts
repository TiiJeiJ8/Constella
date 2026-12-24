import { contextBridge, ipcRenderer } from 'electron'
import type { DevelopmentPluginRecord, InstalledPluginRecord, PluginDiagnosticRecord } from '../src/plugins/package'
import type { ReleaseLocale, UpdateCheckResult } from '../src/utils/releaseUpdates'
import type { BackendStatus, StartupMilestone } from '../src/types/startup'
import type { ElectronPdfExportPayload, ElectronPdfExportResult } from '../src/types/pdfOutput'
import type { AiDesktopBridge } from '../src/types/aiDesktop'

interface LanServerDescriptor {
    id: string
    name: string
    url: string
    host: string
    port: number
    apiPrefix: string
    websocketPath: string
    instanceId: string
    version: string
    addresses: string[]
    discoveredAt: string
}

interface CopyImagePayload {
    bytes: Uint8Array
    mimeType: 'image/png'
}

interface DevelopmentPluginWatchEventPayload {
    pluginId: string
    sourcePath: string
    eventType: string
    changedPath?: string
    timestamp: string
}

const desktopBridge = {
    aiClient: {
        openSession: context => ipcRenderer.invoke('ai-open-session', context),
        closeSession: context => ipcRenderer.invoke('ai-close-session', context),
        configureConnection: input => ipcRenderer.invoke('ai-configure-connection', input),
        removeConnection: input => ipcRenderer.invoke('ai-remove-connection', input),
        listModels: input => ipcRenderer.invoke('ai-list-models', input),
        startChat: input => ipcRenderer.invoke('ai-start-chat', input),
        readChat: input => ipcRenderer.invoke('ai-read-chat', input),
        stopRequest: input => ipcRenderer.invoke('ai-stop-request', input)
    } satisfies AiDesktopBridge,
    retryMainDocument: () => ipcRenderer.invoke('startup-retry-document'),
    startupShellReady: (): Promise<{ playIntro: boolean }> => ipcRenderer.invoke('startup-shell-ready'),
    reportStartupMilestone: (name: StartupMilestone, rendererMs: number) => ipcRenderer.send('startup-milestone', { name, rendererMs }),
    getBackendStatus: (): Promise<BackendStatus> => ipcRenderer.invoke('backend-status'),
    retryBackend: (): Promise<BackendStatus> => ipcRenderer.invoke('backend-retry'),
    resetBackendSecret: (locale: 'zh-CN' | 'en-US'): Promise<BackendStatus> => ipcRenderer.invoke('backend-reset-secret', locale),
    onBackendStatus: (listener: (status: BackendStatus) => void) => {
        const wrapped = (_event: Electron.IpcRendererEvent, status: BackendStatus) => listener(status)
        ipcRenderer.on('backend-status-changed', wrapped)
        return () => ipcRenderer.removeListener('backend-status-changed', wrapped)
    },
    minimize: () => ipcRenderer.send('window-minimize'),
    toggleMaximize: () => ipcRenderer.send('window-maximize'),
    close: () => ipcRenderer.send('window-close'),
    openExternal: (url: string) => ipcRenderer.send('open-external', url),
    getWindowState: (): Promise<{
        width: number
        height: number
        zoomFactor: number
        isMaximized: boolean
        display: {
            width: number
            height: number
            workAreaWidth: number
            workAreaHeight: number
            nativeWidth: number
            nativeHeight: number
            scaleFactor: number
        }
    }> => ipcRenderer.invoke('window-get-state'),
    setWindowZoomFactor: (factor: number): Promise<{ zoomFactor: number }> =>
        ipcRenderer.invoke('window-set-zoom-factor', factor),
    setWindowSize: (width: number, height: number): Promise<{
        width: number
        height: number
        isMaximized: boolean
    }> => ipcRenderer.invoke('window-set-size', { width, height }),
    discoverLanServers: (timeoutMs?: number): Promise<LanServerDescriptor[]> =>
        ipcRenderer.invoke('discover-lan-servers', timeoutMs),
    checkForUpdates: (locale: ReleaseLocale): Promise<UpdateCheckResult> =>
        ipcRenderer.invoke('updates-check', locale),
    openRelease: (releaseTag: string): Promise<void> =>
        ipcRenderer.invoke('updates-open-release', releaseTag),
    copyImage: (payload: CopyImagePayload): Promise<boolean> =>
        ipcRenderer.invoke('clipboard-copy-image', payload),
    exportDocumentPdf: (payload: ElectronPdfExportPayload): Promise<ElectronPdfExportResult> =>
        ipcRenderer.invoke('export-document-pdf', payload),
    openPluginResources: (source: 'installed' | 'development', pluginId: string): Promise<{ baseUrl: string, locales: Record<string, unknown> }> =>
        ipcRenderer.invoke('open-plugin-resources', source, pluginId),
    closePluginResources: (baseUrl: string): Promise<void> => ipcRenderer.invoke('close-plugin-resources', baseUrl),
    installPluginPackage: (sourcePath?: string): Promise<InstalledPluginRecord> =>
        ipcRenderer.invoke('install-plugin-package', sourcePath),
    addDevelopmentPlugin: (sourcePath?: string): Promise<DevelopmentPluginRecord> =>
        ipcRenderer.invoke('add-development-plugin', sourcePath),
    listInstalledPlugins: (): Promise<InstalledPluginRecord[]> =>
        ipcRenderer.invoke('list-installed-plugins'),
    listDevelopmentPlugins: (): Promise<DevelopmentPluginRecord[]> =>
        ipcRenderer.invoke('list-development-plugins'),
    listDevelopmentPluginDiagnostics: (): Promise<PluginDiagnosticRecord[]> =>
        ipcRenderer.invoke('list-development-plugin-diagnostics'),
    setInstalledPluginEnabled: (pluginId: string, enabled: boolean): Promise<InstalledPluginRecord> =>
        ipcRenderer.invoke('set-installed-plugin-enabled', pluginId, enabled),
    setDevelopmentPluginEnabled: (pluginId: string, enabled: boolean): Promise<DevelopmentPluginRecord> =>
        ipcRenderer.invoke('set-development-plugin-enabled', pluginId, enabled),
    removeInstalledPlugin: (pluginId: string): Promise<void> =>
        ipcRenderer.invoke('remove-installed-plugin', pluginId),
    removeDevelopmentPlugin: (pluginId: string): Promise<void> =>
        ipcRenderer.invoke('remove-development-plugin', pluginId),
    onDevelopmentPluginChanged: (listener: (payload: DevelopmentPluginWatchEventPayload) => void) => {
        const channel = 'development-plugin-changed'
        const wrapped = (_event: Electron.IpcRendererEvent, payload: DevelopmentPluginWatchEventPayload) => listener(payload)
        ipcRenderer.on(channel, wrapped)
        return () => ipcRenderer.removeListener(channel, wrapped)
    }
}

if (process.isMainFrame) contextBridge.exposeInMainWorld('electron', desktopBridge)

declare global {
    interface Window {
        electron: {
            aiClient: AiDesktopBridge
            minimize: () => void
            toggleMaximize: () => void
            close: () => void
            openExternal: (url: string) => void
            getWindowState: () => Promise<{
                width: number
                height: number
                zoomFactor: number
                isMaximized: boolean
                display: {
                    width: number
                    height: number
                    workAreaWidth: number
                    workAreaHeight: number
                    nativeWidth: number
                    nativeHeight: number
                    scaleFactor: number
                }
            }>
            setWindowZoomFactor: (factor: number) => Promise<{ zoomFactor: number }>
            setWindowSize: (width: number, height: number) => Promise<{
                width: number
                height: number
                isMaximized: boolean
            }>
            discoverLanServers: (timeoutMs?: number) => Promise<LanServerDescriptor[]>
            checkForUpdates: (locale: ReleaseLocale) => Promise<UpdateCheckResult>
            openRelease: (releaseTag: string) => Promise<void>
            copyImage: (payload: CopyImagePayload) => Promise<boolean>
            exportDocumentPdf: (payload: ElectronPdfExportPayload) => Promise<ElectronPdfExportResult>
            openPluginResources: typeof desktopBridge.openPluginResources
            closePluginResources: typeof desktopBridge.closePluginResources
            installPluginPackage: (sourcePath?: string) => Promise<InstalledPluginRecord>
            addDevelopmentPlugin: (sourcePath?: string) => Promise<DevelopmentPluginRecord>
            listInstalledPlugins: () => Promise<InstalledPluginRecord[]>
            listDevelopmentPlugins: () => Promise<DevelopmentPluginRecord[]>
            listDevelopmentPluginDiagnostics: () => Promise<PluginDiagnosticRecord[]>
            setInstalledPluginEnabled: (pluginId: string, enabled: boolean) => Promise<InstalledPluginRecord>
            setDevelopmentPluginEnabled: (pluginId: string, enabled: boolean) => Promise<DevelopmentPluginRecord>
            removeInstalledPlugin: (pluginId: string) => Promise<void>
            removeDevelopmentPlugin: (pluginId: string) => Promise<void>
            onDevelopmentPluginChanged: (listener: (payload: DevelopmentPluginWatchEventPayload) => void) => () => void
        }
    }
}
