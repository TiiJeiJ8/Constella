export interface ElectronPdfExportPayload {
    html: string
    fileName: string
    orientation?: 'portrait' | 'landscape'
}

export type PdfOutputResult =
    | { status: 'canceled' }
    | { status: 'print-requested'; fileName: string; missingImages: boolean }
    | { status: 'saved'; filePath: string; missingImages: boolean }

export type ElectronPdfExportResult = Extract<PdfOutputResult, { status: 'canceled' | 'saved' }>

export interface PdfDocumentResourceResult {
    canceled: boolean
    missingImages: boolean
}
