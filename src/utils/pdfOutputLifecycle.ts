import type {
    ElectronPdfExportPayload,
    ElectronPdfExportResult,
    PdfDocumentResourceResult,
    PdfOutputResult
} from '../types/pdfOutput'

export const PDF_RESOURCE_TIMEOUT_MS = 15_000

export interface PdfOutputRequest {
    fileName: string
    orientation?: 'portrait' | 'landscape'
    buildHtml: () => string | Promise<string>
}

export async function exportPdfOutput(request: PdfOutputRequest): Promise<PdfOutputResult> {
    const snapshot = { ...request }
    const electronExport = window.electron?.exportDocumentPdf
    const printWindow = electronExport ? null : window.open('', '_blank', 'width=1100,height=900')

    if (!electronExport && !printWindow) throw new Error('Unable to open print window')

    return executePdfOutput(snapshot, printWindow, electronExport)
}

async function executePdfOutput(
    request: PdfOutputRequest,
    printWindow: Window | null,
    electronExport: ((payload: ElectronPdfExportPayload) => Promise<ElectronPdfExportResult>) | undefined
): Promise<PdfOutputResult> {
    try {
        const prepared = await preparePdfHtml(request.buildHtml, printWindow)
        if (prepared.canceled) return { status: 'canceled' }
        const html = prepared.html

        if (electronExport) {
            const payload: ElectronPdfExportPayload = {
                html,
                fileName: request.fileName,
                orientation: request.orientation
            }
            return await electronExport(payload)
        }

        if (!printWindow || printWindow.closed) return { status: 'canceled' }

        printWindow.document.open()
        printWindow.document.write(html)
        printWindow.document.close()

        const resources = await waitForPdfDocumentResources(
            printWindow.document,
            PDF_RESOURCE_TIMEOUT_MS,
            () => printWindow.closed
        )

        if (resources.canceled || printWindow.closed) return { status: 'canceled' }

        printWindow.focus()
        printWindow.print()

        return {
            status: 'print-requested',
            fileName: request.fileName,
            missingImages: resources.missingImages
        }
    } catch (error) {
        printWindow?.close()
        throw error
    }
}

type PreparedPdfHtml = { canceled: true } | { canceled: false; html: string }

function preparePdfHtml(
    buildHtml: PdfOutputRequest['buildHtml'],
    printWindow: Window | null
): Promise<PreparedPdfHtml> {
    if (!printWindow) {
        return Promise.resolve(buildHtml()).then<PreparedPdfHtml>(html => ({ canceled: false, html }))
    }

    return new Promise<PreparedPdfHtml>((resolve, reject) => {
        let settled = false
        const settle = () => {
            if (settled) return false
            settled = true
            clearInterval(cancelPoll)
            return true
        }
        const checkForCancellation = () => {
            let closed = true
            try {
                closed = printWindow.closed
            } catch {
                // Losing access to the reserved window also ends this output.
            }
            if (closed && settle()) resolve({ canceled: true })
        }
        const cancelPoll = setInterval(checkForCancellation, 50)
        checkForCancellation()
        if (settled) return

        try {
            // Attach both handlers even if cancellation wins. A late rendering
            // rejection must not become an unhandled background failure.
            void Promise.resolve(buildHtml()).then(
                html => {
                    if (settle()) resolve({ canceled: false, html })
                },
                error => {
                    if (settle()) reject(error)
                }
            )
        } catch (error) {
            if (settle()) reject(error)
        }
    })
}

/**
 * Waits for document fonts and images. The function is self-contained so the
 * Electron adapter can execute its exact implementation in the isolated print
 * window and receive a serializable result.
 */
export function waitForPdfDocumentResources(
    document: Document,
    timeoutMs: number = 15_000,
    shouldCancel?: () => boolean
): Promise<PdfDocumentResourceResult> {
    return new Promise((resolve, reject) => {
        let settled = false
        let timeout: ReturnType<typeof setTimeout> | undefined
        let cancelPoll: ReturnType<typeof setInterval> | undefined
        const cleanups: Array<() => void> = []

        const settle = () => {
            if (settled) return false
            settled = true

            if (timeout !== undefined) clearTimeout(timeout)
            if (cancelPoll !== undefined) clearInterval(cancelPoll)
            for (const cleanup of cleanups.splice(0)) cleanup()

            return true
        }
        const fail = (error: unknown) => {
            if (settle()) reject(error)
        }
        const succeed = (result: PdfDocumentResourceResult) => {
            if (settle()) resolve(result)
        }

        const pendingImages = Array.from(document.images, image => new Promise<number>(resolveImage => {
            image.loading = 'eager'

            const hasSource = () => Boolean(
                image.currentSrc || image.getAttribute('src') || image.getAttribute('srcset')
            )
            const settleImage = (failed: boolean) => {
                image.removeEventListener('load', onLoad)
                image.removeEventListener('error', onError)
                resolveImage(failed ? 1 : 0)
            }
            const onLoad = () => settleImage(hasSource() && image.naturalWidth === 0)
            const onError = () => settleImage(hasSource())

            if (image.complete) {
                settleImage(hasSource() && image.naturalWidth === 0)
                return
            }

            image.addEventListener('load', onLoad)
            image.addEventListener('error', onError)
            cleanups.push(() => {
                image.removeEventListener('load', onLoad)
                image.removeEventListener('error', onError)
            })

            // The image can finish between the initial check and attaching the
            // handlers. Recheck its terminal state after both listeners exist.
            if (image.complete) onLoad()
        }))

        let fontReadiness: Promise<unknown>
        try {
            fontReadiness = Promise.resolve(document.fonts?.ready)
        } catch (error) {
            fail(error)
            return
        }

        void Promise.all([fontReadiness, ...pendingImages]).then(
            results => {
                const failedImages = results.slice(1).reduce<number>((total, count) => total + Number(count), 0)
                succeed({ canceled: false, missingImages: failedImages > 0 })
            },
            error => fail(error)
        )

        timeout = setTimeout(
            () => fail(new Error('Timed out loading PDF resources')),
            timeoutMs
        )

        if (shouldCancel) {
            const checkForCancellation = () => {
                try {
                    if (shouldCancel()) succeed({ canceled: true, missingImages: false })
                } catch {
                    succeed({ canceled: true, missingImages: false })
                }
            }
            cancelPoll = setInterval(checkForCancellation, 50)
            checkForCancellation()
        }
    })
}

export function createPdfResourceWaitScript(timeoutMs: number = PDF_RESOURCE_TIMEOUT_MS): string {
    return `(${waitForPdfDocumentResources.toString()})(document, ${Math.max(0, timeoutMs)})`
}
