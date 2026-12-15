import { createApp, h, nextTick, ref } from 'vue'
import TextEditor from '../src/components/canvas/TextNodeEditorModalNext.vue'
import MarkdownEditor from '../src/components/canvas/MarkdownNodeEditorModalNext.vue'
import ToastManager from '../src/components/base/ToastManager.vue'
import { setToastInstance } from '../src/utils/useToast'
import { i18n } from '../src/locales'
import { apiService } from '../src/services/api'
import { exportDocument } from '../src/utils/documentExport'
import { createDefaultMarkdownExportSettings, exportMarkdownDocument } from '../src/utils/markdownExport'
import { createPdfResourceWaitScript } from '../src/utils/pdfOutputLifecycle'
import type { ElectronPdfExportPayload, ElectronPdfExportResult } from '../src/types/pdfOutput'
import '../src/style.css'

type Mode = 'browser' | 'saved' | 'canceled' | 'error' | 'missing' | 'deferred'
type Kind = 'text' | 'markdown'
type NativeBridge = { exportDocumentPdf: (payload: ElectronPdfExportPayload, mode: Mode) => Promise<ElectronPdfExportResult> }
declare global {
    interface Window {
        pdfIntegrationNative: NativeBridge
        __pdfIntegration: typeof fixture
    }
}

apiService.setBaseUrl(location.origin)
const toastEvents: Array<{ type: string; message: string }> = []
const requests: ElectronPdfExportPayload[] = []
const bridgeResults: ElectronPdfExportResult[] = []
const popupRecords: Array<{ openWasActive: boolean; printed: number; html: string; popup: Window }> = []
const clickEvents: Array<{ trusted: boolean; active: boolean; text: string }> = []
let app: ReturnType<typeof createApp> | null = null
let host: HTMLElement | null = null
let mode: Mode = 'saved'
let editorKind: Kind = 'text'
let deferred: (() => void) | null = null
let bridgeError = ''
let currentContent = ref({ kind: 'text', data: '' })
const originalOpen = window.open.bind(window)
const settle = async () => {
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

document.addEventListener('click', event => {
    const target = (event.target as Element | null)?.closest('button')
    if (target) clickEvents.push({ trusted: event.isTrusted, active: navigator.userActivation.isActive, text: target.textContent || target.getAttribute('aria-label') || '' })
}, true)

function snapshot() {
    return {
        kind: editorKind,
        mode,
        toastEvents: [...toastEvents],
        toasts: [...document.querySelectorAll('.toast')].map(node => ({ text: node.textContent?.trim(), className: node.className })),
        requests: requests.map(request => ({ ...request })),
        bridgeResults: [...bridgeResults],
        bridgeError,
        clickEvents: [...clickEvents],
        popups: popupRecords.map(record => ({ openWasActive: record.openWasActive, printed: record.printed, html: record.html, closed: record.popup.closed })),
        editorVisible: !!document.querySelector('.text-next-layer,.md-next-layer'),
        editorError: document.querySelector('.md-next-error')?.textContent || ''
    }
}

async function mount(kind: Kind, nextMode: Mode, content?: string, locale: 'zh-CN' | 'en-US' = 'zh-CN') {
    unmount()
    for (const record of popupRecords) record.popup.close()
    toastEvents.length = 0
    requests.length = 0
    bridgeResults.length = 0
    popupRecords.length = 0
    clickEvents.length = 0
    bridgeError = ''
    mode = nextMode
    editorKind = kind
    i18n.global.locale.value = locale
    document.documentElement.dataset.theme = 'light'
    currentContent = ref({ kind, data: content ?? (kind === 'text' ? 'Synthetic Text PDF\nCaptured before export.' : '# Synthetic Markdown PDF\n\nA **formatted** paragraph with $x^2$.') })
    if (mode === 'browser') {
        window.electron = undefined
        window.open = ((...args: Parameters<typeof window.open>) => {
            const openWasActive = navigator.userActivation.isActive
            const popup = originalOpen(...args)
            if (!popup) return popup
            const record = { openWasActive, printed: 0, html: '', popup }
            popupRecords.push(record)
            popup.print = () => { record.printed++; record.html = popup.document.documentElement.outerHTML }
            return popup
        }) as typeof window.open
    } else {
        window.open = originalOpen
        window.electron = {
            exportDocumentPdf: async payload => {
                requests.push({ ...payload })
                try {
                    if (mode === 'deferred') await new Promise<void>(resolve => { deferred = resolve })
                    const result = await window.pdfIntegrationNative.exportDocumentPdf(payload, mode)
                    bridgeResults.push(result)
                    return result
                } catch (error) {
                    bridgeError = String(error)
                    throw error
                }
            }
        } as typeof window.electron
    }
    host = document.createElement('div')
    document.body.append(host)
    const manager = ref<InstanceType<typeof ToastManager> | null>(null)
    app = createApp({
        setup: () => () => [
            h(ToastManager, { ref: manager }),
            h(kind === 'text' ? TextEditor : MarkdownEditor, {
                nodeId: `synthetic-pdf-${kind}`,
                content: currentContent.value,
                onUpdate: (_nodeId: string, data: string) => { currentContent.value = { kind, data } }
            })
        ]
    })
    app.use(i18n)
    app.mount(host)
    await settle()
    const managerApi = manager.value!
    setToastInstance(Object.fromEntries(['success', 'error', 'warning', 'info'].map(type => [type, (message: string) => {
        toastEvents.push({ type, message })
        return managerApi[type as 'success' | 'error' | 'warning' | 'info'](message, 0)
    }])) as Parameters<typeof setToastInstance>[0])
    return snapshot()
}

function buttonBounds(stage: 'open' | 'confirm' | 'close') {
    let button: HTMLButtonElement | undefined | null
    if (stage === 'close') button = document.querySelector<HTMLButtonElement>(editorKind === 'text' ? '.text-next-close' : '.md-next-close')
    else if (stage === 'confirm') button = document.querySelector<HTMLButtonElement>(editorKind === 'text' ? '.text-next-export-menu button:last-child' : '.md-export-footer-actions .primary')
    else {
        const label = i18n.global.t(editorKind === 'text' ? 'canvas.textEditor.export' : 'canvas.markdownEditor.export')
        button = [...document.querySelectorAll<HTMLButtonElement>(editorKind === 'text' ? '.text-next-header button' : '.md-next-header button')].find(node => node.getAttribute('aria-label') === label)
    }
    if (!button) throw Error(`Missing ${stage} control for ${editorKind}`)
    const bounds = button.getBoundingClientRect()
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, width: bounds.width, height: bounds.height }
}

async function facadeSnapshots() {
    const previous = window.electron
    const captured: ElectronPdfExportPayload[] = []
    window.electron = { exportDocumentPdf: async payload => { captured.push(payload); return { status: 'saved', filePath: `C:/synthetic/${payload.fileName}`, missingImages: false } } } as typeof window.electron
    try {
        const settings = createDefaultMarkdownExportSettings('# First snapshot')
        settings.fileName = 'first-snapshot'
        settings.title = 'Original first title'
        settings.margins.top = 11
        const first = exportMarkdownDocument('# First snapshot\n\nFirst body.', settings)
        settings.fileName = 'second-snapshot'
        settings.title = 'Original second title'
        settings.margins.top = 23
        const second = exportMarkdownDocument('# Second snapshot\n\nSecond body.', settings)
        settings.title = 'Mutated late title'
        settings.margins.top = 49
        const textOptions = { kind: 'text' as const, content: 'Original text snapshot', title: 'Text captured title', fileName: 'text-snapshot', theme: 'light' as const }
        const text = exportDocument('pdf', textOptions)
        textOptions.content = 'Mutated late text'
        textOptions.title = 'Mutated late text title'
        const results = await Promise.all([first, second, text])
        return { captured, results }
    } finally { window.electron = previous }
}

async function mermaidConcurrencyProbe() {
    const previous = window.electron
    const captured: ElectronPdfExportPayload[] = []
    window.electron = { exportDocumentPdf: async payload => { captured.push(payload); return { status: 'saved', filePath: `C:/synthetic/${payload.fileName}`, missingImages: false } } } as typeof window.electron
    const source = (theme: string) => [
        `# ${theme} concurrent diagrams`,
        `~~~mermaid\nflowchart LR\n ${theme}_ALPHA[${theme} ALPHA] --> ${theme}_BETA[${theme} BETA]\n~~~`,
        `~~~mermaid\nflowchart TD\n ${theme}_GAMMA[${theme} GAMMA] --> ${theme}_DELTA[${theme} DELTA]\n~~~`
    ].join('\n\n')
    const run = (theme: 'light' | 'dark', phase: string) => {
        const text = source(theme.toUpperCase())
        return exportMarkdownDocument(text, { ...createDefaultMarkdownExportSettings(text), themeMode: theme, fileName: `${phase}-${theme}` })
    }
    const inspect = (payload: ElectronPdfExportPayload) => {
        const parsed = new DOMParser().parseFromString(payload.html, 'text/html')
        return {
            fileName: payload.fileName,
            fallback: parsed.querySelectorAll('.mermaid-fallback').length,
            diagrams: [...parsed.querySelectorAll<SVGElement>('.mermaid-wrapper svg')].map(svg => ({
                id: svg.id,
                fills: [...svg.querySelectorAll('style')].flatMap(style => style.textContent?.match(/fill:\s*[^;}]+/g) || []).map(fill => fill.replace(/url\(#[^)]+\)/g, 'url(#diagram-resource)')),
                text: svg.textContent || ''
            }))
        }
    }
    try {
        await run('light', 'serial')
        await run('dark', 'serial')
        await Promise.all([run('light', 'parallel'), run('dark', 'parallel')])
        return captured.map(inspect)
    } finally { window.electron = previous }
}

function unmount() {
    app?.unmount()
    host?.remove()
    app = null
    host = null
}

const fixture = {
    mount,
    snapshot,
    buttonBounds,
    facadeSnapshots,
    mermaidConcurrencyProbe,
    resourceWaitScript: createPdfResourceWaitScript,
    release: () => { deferred?.(); deferred = null },
    closePopups: () => { for (const record of popupRecords) record.popup.close() },
    unmount
}

window.__pdfIntegration = fixture
