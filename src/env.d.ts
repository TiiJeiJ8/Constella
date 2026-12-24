/// <reference types="vite/web" />
import type { DevelopmentPluginRecord, InstalledPluginRecord, PluginDiagnosticRecord } from './plugins/package'
import type { BackendStatus, StartupMilestone, StartupController } from './types/startup'
import type { ElectronPdfExportPayload, ElectronPdfExportResult } from './types/pdfOutput'

declare global {
    const __APP_VERSION__: string
}

interface ElectronLanServer {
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

interface ElectronBridgeApi {
    aiClient?: import('./types/aiDesktop').AiDesktopBridge
    startupShellReady: () => Promise<{ playIntro: boolean }>
    reportStartupMilestone: (name: StartupMilestone, rendererMs: number) => void
    getBackendStatus: () => Promise<BackendStatus>
    onBackendStatus: (listener: (status: BackendStatus) => void) => () => void
    retryBackend: () => Promise<BackendStatus>
    resetBackendSecret: (locale: 'zh-CN' | 'en-US') => Promise<BackendStatus>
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
    setWindowZoomFactor: (factor: number) => Promise<{
        zoomFactor: number
    }>
    setWindowSize: (width: number, height: number) => Promise<{
        width: number
        height: number
        isMaximized: boolean
    }>
    discoverLanServers: (timeoutMs?: number) => Promise<ElectronLanServer[]>
    checkForUpdates: (locale: 'zh-CN' | 'en-US') => Promise<{
        status: 'update-available' | 'up-to-date' | 'unavailable'
        currentVersion: string
        update: {
            currentVersion: string
            latestVersion: string
            publishedAt: string | null
            summary: string[]
            releaseTag: string
            releaseUrl: string
        } | null
    }>
    openRelease: (releaseTag: string) => Promise<void>
    copyImage: (payload: { bytes: Uint8Array; mimeType: 'image/png' }) => Promise<boolean>
    exportDocumentPdf: (payload: ElectronPdfExportPayload) => Promise<ElectronPdfExportResult>
    installPluginPackage: (sourcePath?: string) => Promise<InstalledPluginRecord>
    addDevelopmentPlugin: (sourcePath?: string) => Promise<DevelopmentPluginRecord>
    listInstalledPlugins: () => Promise<InstalledPluginRecord[]>
    openPluginResources: (source: 'installed' | 'development', pluginId: string) => Promise<{
        baseUrl: string
        locales: Record<string, unknown>
    }>
    closePluginResources: (baseUrl: string) => Promise<void>
    listDevelopmentPlugins: () => Promise<DevelopmentPluginRecord[]>
    listDevelopmentPluginDiagnostics: () => Promise<PluginDiagnosticRecord[]>
    setInstalledPluginEnabled: (pluginId: string, enabled: boolean) => Promise<InstalledPluginRecord>
    setDevelopmentPluginEnabled: (pluginId: string, enabled: boolean) => Promise<DevelopmentPluginRecord>
    removeInstalledPlugin: (pluginId: string) => Promise<void>
    removeDevelopmentPlugin: (pluginId: string) => Promise<void>
    onDevelopmentPluginChanged: (listener: (payload: {
        pluginId: string
        sourcePath: string
        eventType: string
        changedPath?: string
        timestamp: string
    }) => void) => () => void
}

declare global {
    interface Window {
        electron?: ElectronBridgeApi
        __CONSTELLA_WINDOW_CHROME__?: {
            setLabels: (labels: { minimize: string; maximize: string; restore: string; close: string }) => void
            refresh: () => void
        }
        __CONSTELLA_STARTUP__?: StartupController
    }
}

export {}
