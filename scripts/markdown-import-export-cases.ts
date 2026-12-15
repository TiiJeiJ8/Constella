import { createApp, h, nextTick, ref } from 'vue'
import MarkdownEditor from '../src/components/canvas/MarkdownNodeEditorModalNext.vue'
import { createDefaultMarkdownExportSettings, exportMarkdownDocument } from '../src/utils/markdownExport'
import { i18n } from '../src/locales'
import { apiService } from '../src/services/api'
import '../src/style.css'

// The standalone editor harness has no application bootstrap/server selection.
apiService.setBaseUrl(location.origin)

const settle = async () => {
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}
async function until(check: () => boolean, label: string) {
    const end = performance.now() + 10000
    while (performance.now() < end) {
        if (check()) return
        await new Promise(resolve => setTimeout(resolve, 30))
    }
    throw Error(`Timed out: ${label}`)
}

let app: ReturnType<typeof createApp> | null = null
let host: HTMLElement | null = null
let content = ref({ kind: 'markdown', data: '' })
let updates: string[] = []
const downloads: Array<{ fileName: string; blob: Blob }> = []
const pdfRequests: Array<{ html: string; fileName: string; orientation?: string }> = []
const blobUrls = new Map<string, Blob>()
const originalCreateObjectURL = URL.createObjectURL.bind(URL)
const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL)
const originalAnchorClick = HTMLAnchorElement.prototype.click
URL.createObjectURL = blob => {
    const url = originalCreateObjectURL(blob)
    if (blob instanceof Blob) blobUrls.set(url, blob)
    return url
}
URL.revokeObjectURL = url => { blobUrls.delete(url); originalRevokeObjectURL(url) }
HTMLAnchorElement.prototype.click = function () {
    const blob = blobUrls.get(this.href)
    if (this.download && blob) downloads.push({ fileName: this.download, blob })
    else originalAnchorClick.call(this)
}
window.electron = {
    exportDocumentPdf: async (request: { html: string; fileName: string; orientation?: string }) => {
        pdfRequests.push(request)
        return { status: 'saved', filePath: `C:/synthetic-exports/${request.fileName}`, missingImages: false }
    }
} as typeof window.electron

export const fixture = [
    '# 中文导入', '',
    '正文包含 **加粗**、*斜体*、[链接](https://example.com) 和 `price = $5`。', '',
    '## 二级标题', '',
    '> 引用正文', '>', '> - 引用中的列表', '',
    '3. 第三项', '4. 第四项', '',
    '- 顶层项目', '  - 嵌套项目', '    - 第三层项目', '',
    '- [x] 已完成', '- [ ] 未完成', '',
    '| 名称 | 数量 |', '| :--- | ---: |', '| 苹果 | 2 |', '',
    '```javascript', 'const price = "$5"', '```', '',
    '~~~text', '$should_stay_literal$', '~~~', '',
    '$$x^2 + y^2 = z^2$$', ''
].join('\n')

export async function mount(initial = '原始内容', readOnly = false) {
    unmount()
    document.documentElement.dataset.theme = 'light'
    content = ref({ kind: 'markdown', data: initial })
    updates = []
    downloads.length = 0
    pdfRequests.length = 0
    host = document.createElement('div')
    document.body.append(host)
    app = createApp({
        setup: () => () => h(MarkdownEditor, {
            nodeId: 'markdown-io-test', content: content.value, readOnly,
            onUpdate: (_id: string, text: string) => {
                updates.push(text)
                content.value = { kind: 'markdown', data: text }
            }
        })
    })
    app.use(i18n)
    app.mount(host)
    await settle()
    await until(() => !!document.querySelector('.md-next-editor .mu-container') || !!document.querySelector('.md-next-error'), 'editor initialization')
    if (document.querySelector('.md-next-error')) throw Error(document.querySelector('.md-next-error')!.textContent || 'editor error')
    return snapshot()
}

export function snapshot() {
    const editor = document.querySelector<HTMLElement>('.md-next-editor')!
    return {
        data: content.value.data, updates: [...updates], visible: editor.innerText,
        headingCount: editor.querySelectorAll('h1,h2,h3,h4,h5,h6').length,
        tableCount: editor.querySelectorAll('table').length,
        tableCells: editor.querySelectorAll('th,td').length,
        orderedLists: editor.querySelectorAll('ol').length,
        unorderedLists: editor.querySelectorAll('ul').length,
        nestedLists: editor.querySelectorAll('li ul, li ol').length,
        blockquotes: editor.querySelectorAll('blockquote').length,
        codeBlocks: editor.querySelectorAll('.mu-code-block').length,
        frontmatterBlocks: editor.querySelectorAll('.mu-frontmatter').length,
        error: document.querySelector('.md-next-error')?.textContent || '',
        importDisabled: headerButton('import')?.disabled ?? false
    }
}

function headerButton(action: 'import' | 'export' | 'undo' | 'redo') {
    const label = i18n.global.t(`canvas.markdownEditor.${action}`)
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.md-next-header button'))
        .find(button => button.getAttribute('aria-label') === label)
}

export async function importFile(text = fixture, name = 'fixture.md', encoding: 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be' | 'invalid' = 'utf8') {
    const input = document.querySelector<HTMLInputElement>('.md-next-file-input')!
    let parts: BlobPart[] = [text]
    if (encoding === 'utf16le' || encoding === 'utf16be') {
        const bytes = new Uint8Array(2 + text.length * 2)
        const little = encoding === 'utf16le'
        bytes[0] = little ? 0xff : 0xfe; bytes[1] = little ? 0xfe : 0xff
        for (let index = 0; index < text.length; index++) {
            const value = text.charCodeAt(index)
            bytes[index * 2 + (little ? 2 : 3)] = value & 0xff
            bytes[index * 2 + (little ? 3 : 2)] = value >> 8
        }
        parts = [bytes]
    } else if (encoding === 'utf8bom') {
        parts = [new Uint8Array([0xef, 0xbb, 0xbf]), text]
    } else if (encoding === 'invalid') {
        parts = [new Uint8Array([0xc3, 0x28])]
    }
    const transfer = new DataTransfer()
    transfer.items.add(new File(parts, name, { type: 'text/markdown' }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await until(() => input.files?.length === 0, 'file import completion')
    await settle()
    return snapshot()
}

export async function clickHistory(action: 'undo' | 'redo') {
    const before = content.value.data
    headerButton(action)!.click()
    await until(() => content.value.data !== before, `${action} document update`)
    await settle()
    return snapshot()
}

export async function exportThroughPanel(format: 'md' | 'pdf', fileName?: string) {
    const before = format === 'md' ? downloads.length : pdfRequests.length
    headerButton('export')!.click()
    await settle()
    const formatButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.md-export-format'))
        .find(button => format === 'md' ? button.textContent?.includes('Markdown') : button.textContent?.includes('PDF'))!
    formatButton.click()
    await settle()
    if (fileName) {
        const input = document.querySelector<HTMLInputElement>('.md-export-content input[type="text"]')!
        input.value = fileName
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await nextTick()
    }
    document.querySelector<HTMLButtonElement>('.md-export-footer-actions .primary')!.click()
    await until(() => (format === 'md' ? downloads.length : pdfRequests.length) > before, `${format} export`)
    await settle()
    if (format === 'pdf') return inspectPdf(pdfRequests[pdfRequests.length - 1]!)
    const record = downloads[downloads.length - 1]!
    return { fileName: record.fileName, text: await record.blob.text(), type: record.blob.type }
}

function inspectPdf(request: { html: string; fileName: string }) {
    const document = new DOMParser().parseFromString(request.html, 'text/html')
    const body = document.querySelector('.markdown-export-body')!
    return {
        fileName: request.fileName, html: body.innerHTML,
        headings: Array.from(body.querySelectorAll('h1,h2,h3')).map(node => node.textContent),
        orderedStarts: Array.from(body.querySelectorAll('ol')).map(node => node.getAttribute('start')),
        checkboxes: Array.from(body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).map(node => ({ checked: node.checked, disabled: node.disabled })),
        code: Array.from(body.querySelectorAll('pre code')).map(node => node.textContent),
        imageSources: Array.from(body.querySelectorAll('img')).map(node => node.getAttribute('src')),
        imageLoading: Array.from(body.querySelectorAll('img')).map(node => node.getAttribute('loading')),
        katex: body.querySelectorAll('.katex').length,
        visible: body.textContent,
        titleCount: document.querySelectorAll('.markdown-export-title').length
    }
}

export async function exportPdfSource(source: string) {
    await exportMarkdownDocument(source, { ...createDefaultMarkdownExportSettings(source), includeTitle: false })
    return inspectPdf(pdfRequests[pdfRequests.length - 1]!)
}

export function getPdfHtml() { return pdfRequests[pdfRequests.length - 1]!.html }

export async function exportMdSource(source: string, fileName: string) {
    await exportMarkdownDocument(source, { ...createDefaultMarkdownExportSettings(source), format: 'md', fileName })
    const record = downloads[downloads.length - 1]!
    return { fileName: record.fileName, text: await record.blob.text() }
}

export async function browserPrintResourceWait() {
    const originalElectron = window.electron
    const originalOpen = window.open
    let openCalled = false, printed = false, focused = false
    let releaseFonts!: () => void
    const image = new EventTarget()
    Object.assign(image, { complete: false, naturalWidth: 1, getAttribute: (name: string) => name === 'src' ? 'synthetic.png' : null })
    const printWindow = {
        closed: false,
        document: {
            open() {}, write(_html: string) {}, close() {},
            images: [image],
            fonts: { ready: new Promise<void>(resolve => { releaseFonts = resolve }) }
        },
        focus() { focused = true }, print() { printed = true }, close() { this.closed = true }
    }
    window.electron = undefined
    window.open = (() => { openCalled = true; return printWindow }) as typeof window.open
    try {
        const operation = exportMarkdownDocument('# Browser export', createDefaultMarkdownExportSettings('# Browser export'))
        const openedSynchronously = openCalled
        await settle()
        const beforeResources = printed
        releaseFonts()
        await settle()
        const afterFontsOnly = printed
        image.dispatchEvent(new Event('load'))
        const result = await operation
        return { openedSynchronously, beforeResources, afterFontsOnly, printed, focused, status: 'status' in result ? result.status : undefined }
    } finally {
        window.electron = originalElectron
        window.open = originalOpen
    }
}

export function unmount() {
    app?.unmount()
    host?.remove()
    app = null
    host = null
}
