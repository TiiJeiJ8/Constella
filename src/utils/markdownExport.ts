import { deriveDocumentTitle, sanitizeFilename } from './documentText'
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

export interface MarkdownExportResult {
    canceled?: boolean
    fileName?: string
    filePath?: string
}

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

export async function exportMarkdownDocument(markdown: string, settings: MarkdownExportSettings): Promise<MarkdownExportResult> {
    const printWindow = settings.format === 'pdf' && !window.electron?.exportDocumentPdf ? window.open('', '_blank', 'width=1100,height=900') : null
    if (settings.format === 'pdf' && !window.electron?.exportDocumentPdf && !printWindow) throw new Error('Unable to open print window')
    try { return await (await import('./markdownExportImplementation')).exportMarkdownDocument(markdown, settings, printWindow) }
    catch (error) { printWindow?.close(); throw error }
}
