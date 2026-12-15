import { deriveDocumentTitle, sanitizeFilename } from './documentText'
import { apiService } from '@/services/api'
import { exportPdfOutput } from './pdfOutputLifecycle'
import type { PdfOutputResult } from '../types/pdfOutput'
export type MarkdownExportFormat = 'pdf' | 'md'
export type MarkdownExportThemeMode = 'current' | 'light' | 'dark'
export type MarkdownExportPageSize = 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Tabloid'
export type MarkdownExportOrientation = 'portrait' | 'landscape'
export type MarkdownExportStyle = 'clean' | 'academic' | 'compact'
export type MarkdownExportMermaidOversize = 'scale' | 'page-break'
export type MarkdownExportMermaidScaleMode = 'fit-page' | 'fit-width'
export type MarkdownExportMermaidDensity = 'standard' | 'compact'

export interface MarkdownExportMargins {
    top: number
    right: number
    bottom: number
    left: number
}

export interface MarkdownExportSettings {
    format: MarkdownExportFormat
    fileName: string
    title: string
    includeTitle: boolean
    includeToc: boolean
    numberHeadings: boolean
    themeMode: MarkdownExportThemeMode
    pageSize: MarkdownExportPageSize
    orientation: MarkdownExportOrientation
    margins: MarkdownExportMargins
    style: MarkdownExportStyle
    fontFamily: string
    fontSize: number
    lineHeight: number
    mermaidOversize: MarkdownExportMermaidOversize
    mermaidScaleMode: MarkdownExportMermaidScaleMode
    mermaidScalePercent: number
    mermaidDensity: MarkdownExportMermaidDensity
}

export interface MarkdownFileExportResult {
    canceled?: boolean
    fileName?: string
    filePath?: string
}

export type MarkdownExportResult = PdfOutputResult | MarkdownFileExportResult

export function createDefaultMarkdownExportSettings(markdown: string): MarkdownExportSettings {
    const title = deriveDocumentTitle(markdown, 'markdown')
    return {
        format: 'pdf',
        fileName: sanitizeFilename(title, 'markdown'),
        title,
        includeTitle: true,
        includeToc: false,
        numberHeadings: false,
        themeMode: 'light',
        pageSize: 'A4',
        orientation: 'portrait',
        margins: {
            top: 16,
            right: 16,
            bottom: 16,
            left: 16
        },
        style: 'clean',
        fontFamily: '',
        fontSize: 16,
        lineHeight: 1.7,
        mermaidOversize: 'scale',
        mermaidScaleMode: 'fit-page',
        mermaidScalePercent: 100,
        mermaidDensity: 'compact'
    }
}

function buildFilename(fileName: string, format: MarkdownExportFormat) {
    const base = sanitizeFilename(fileName || 'markdown').replace(/\.(?:md|pdf)$/i, '')
    return `${base || 'markdown'}.${format}`
}

export async function exportMarkdownDocument(markdown: string, settings: MarkdownExportSettings): Promise<MarkdownExportResult> {
    const snapshot: MarkdownExportSettings = {
        ...settings,
        margins: { ...settings.margins },
        themeMode: settings.themeMode === 'current'
            ? (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')
            : settings.themeMode
    }

    if (snapshot.format === 'pdf') {
        const imageBaseUrl = apiService.getBaseUrl()
        return exportPdfOutput({
            fileName: buildFilename(snapshot.fileName, 'pdf'),
            orientation: snapshot.orientation,
            buildHtml: async () => (await import('./markdownExportImplementation')).buildMarkdownPdfHtml(markdown, snapshot, imageBaseUrl)
        })
    }

    return (await import('./markdownExportImplementation')).exportMarkdownDocument(markdown, snapshot)
}
