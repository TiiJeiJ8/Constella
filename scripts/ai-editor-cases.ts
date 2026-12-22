import { createApp, h, nextTick, ref } from 'vue'
import TextEditor from '../src/components/canvas/TextNodeEditorModalNext.vue'
import MarkdownEditor from '../src/components/canvas/MarkdownNodeEditorModalNext.vue'
import { i18n } from '../src/locales'
import '../src/style.css'

interface AiRequest {
    nodeId: string
    kind: 'text' | 'markdown'
    scope: 'document' | 'selection'
    document: string
    start: number
    end: number
}

export const scenarios = ['text-capture', 'text-suspend', 'text-source-change', 'text-source-change-immediate', 'markdown-capture', 'markdown-suspend', 'markdown-source-change', 'markdown-source-change-immediate', 'text-ai-focus', 'markdown-ai-focus', 'text-ai-overlay', 'markdown-ai-overlay', 'text-ai-activation', 'markdown-ai-activation', 'text-ai-pointer', 'markdown-ai-pointer', 'text-ai-scope', 'markdown-ai-scope']

const settle = async () => {
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw Error(message)
}

async function waitFor(check: () => unknown, label: string) {
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
        if (check()) return
        await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw Error('AI editor timeout: ' + label)
}

async function selectMarkdownText(text: string, start: number, end: number) {
    const editor = document.querySelector<HTMLElement>('.md-next-editor')!
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
        if (node.textContent === text) {
            editor.focus()
            window.getSelection()!.setBaseAndExtent(node, start, node, end)
            document.dispatchEvent(new Event('selectionchange'))
            await settle()
            return
        }
    }
    throw Error('Visible source text not found: ' + text)
}

async function mount(kind: 'text' | 'markdown', initial: string) {
    const content = ref({ kind, data: initial })
    const suspended = ref(false)
    const showAi = ref(true)
    const requests: AiRequest[] = []
    const updates: string[] = []
    const closed: boolean[] = []
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp({ setup() {
        return () => {
            return h(kind === 'text' ? TextEditor : MarkdownEditor, {
                nodeId: 'source-node', content: content.value, suspended: suspended.value, aiEnabled: true,
                onUpdate: (_nodeId: string, value: string) => { updates.push(value); content.value = { kind, data: value } },
                onClose: () => closed.push(true),
                'onAi-request': (request: AiRequest) => requests.push(request)
            }, { ai: () => showAi.value ? h('div', { class: 'ai-test-workspace', style: { height: '360px' } }, [h('textarea', { class: 'ai-test-instruction', 'aria-label': 'AI instruction' })]) : null })
        }
    } })
    app.use(i18n)
    app.mount(host)
    await settle()
    if (kind === 'markdown') {
        await waitFor(() => document.querySelector('.md-next-editor .mu-content') && !document.querySelector('.md-next-loading'), 'real Muya editor')
        await settle()
    }
    return { content, suspended, showAi, requests, updates, closed, close: async () => { app.unmount(); host.remove(); await settle() } }
}

let pointerSession: Awaited<ReturnType<typeof mount>> | null = null

export async function preparePointerCase(kind: 'text' | 'markdown') {
    pointerSession = await mount(kind, 'Alpha beta gamma\n')
    pointerSession.showAi.value = false
    if (kind === 'text') {
        const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
        textarea.focus()
        textarea.setSelectionRange(6, 10)
        textarea.dispatchEvent(new Event('select', { bubbles: true }))
        await settle()
    } else {
        await selectMarkdownText('Alpha beta gamma', 6, 10)
    }
}

export function pointerSnapshot() {
    return pointerSession?.requests || []
}

export async function clearPointerSelection(kind: 'text' | 'markdown') {
    if (kind === 'text') {
        const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
        textarea.focus()
        textarea.setSelectionRange(0, 0)
        textarea.dispatchEvent(new Event('select', { bubbles: true }))
        await settle()
    } else {
        await selectMarkdownText('Alpha beta gamma', 0, 0)
    }
}

export async function closePointerCase() {
    await pointerSession?.close()
    pointerSession = null
}

export async function run(scenario: string) {
    if (scenario === 'text-capture') {
        const session = await mount('text', 'Alpha beta gamma')
        try {
            const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
            textarea.focus()
            textarea.value = 'Alpha beta updated'
            textarea.dispatchEvent(new Event('input', { bubbles: true }))
            textarea.setSelectionRange(6, 10, 'backward')
            textarea.dispatchEvent(new Event('select', { bubbles: true }))
            await settle()
            const button = document.querySelector<HTMLButtonElement>('.text-next-ai-ask')
            assert(button && !button.disabled, 'Selected Text must offer AI for this selection')
            button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            assert(session.requests.length === 1, 'A selection gesture must open one AI task')
            const request = session.requests[0]!
            assert(request.nodeId === 'source-node' && request.kind === 'text', 'AI request must identify its source')
            assert(request.scope === 'selection', 'A Text selection request must explicitly retain its scope')
            assert(request.document === 'Alpha beta updated', 'AI must capture live text before delayed save')
            assert(request.start === 6 && request.end === 10 && request.document.slice(request.start, request.end) === 'beta', 'AI must capture the selected source range')
            assert(session.updates[0] === 'Alpha beta updated', 'AI opening must flush the edited source')
            return { scenario, passed: true, sourceRange: [6, 10], flushed: true }
        } finally { await session.close() }
    }
    if (scenario === 'text-suspend') {
        const session = await mount('text', 'Alpha beta gamma\n' + 'More source text for scrolling.\n'.repeat(100))
        try {
            const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
            const overlay = document.querySelector<HTMLElement>('.text-next-layer')!
            textarea.focus()
            textarea.setSelectionRange(6, 10, 'backward')
            textarea.scrollTop = 180
            const scrollTop = textarea.scrollTop
            assert(scrollTop > 0, 'The source must scroll before expansion')
            session.suspended.value = true
            await settle()
            assert(getComputedStyle(overlay).display === 'none', 'Workspace expansion must hide the centered editor')
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            await new Promise(resolve => setTimeout(resolve, 250))
            assert(session.closed.length === 0, 'A suspended editor must ignore global Escape')
            session.suspended.value = false
            await settle()
            assert(document.querySelector('.text-next-textarea') === textarea, 'Expansion must retain the actual editor instance')
            assert(getComputedStyle(overlay).display !== 'none', 'Returning must show the same editor')
            assert(textarea.selectionStart === 6 && textarea.selectionEnd === 10 && textarea.selectionDirection === 'backward', 'Returning must restore the original directed selection')
            assert(textarea.scrollTop === scrollTop, 'Returning must restore source scroll position')
            assert(session.requests.length === 0, 'Expansion and return must not request generation')
            return { scenario, passed: true, sameEditor: true, backwardsSelection: true, scrollRestored: true }
        } finally { await session.close() }
    }
    if (scenario === 'text-source-change' || scenario === 'text-source-change-immediate') {
        const session = await mount('text', 'Alpha beta gamma')
        try {
            const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
            textarea.focus()
            textarea.setSelectionRange(6, 10)
            textarea.dispatchEvent(new Event('select', { bubbles: true }))
            session.suspended.value = true
            await settle()
            session.content.value = { kind: 'text', data: 'Alpha beta changed remotely' }
            if (scenario === 'text-source-change') await settle()
            session.suspended.value = false
            await settle()
            const selectionButton = document.querySelector<HTMLButtonElement>('.text-next-ai-ask')!
            assert(selectionButton.disabled, 'A changed source selection must require explicit reselection')
            textarea.setSelectionRange(6, 10)
            textarea.dispatchEvent(new Event('select', { bubbles: true }))
            await settle()
            await clearPointerSelection('text')
            assert(!selectionButton.disabled, 'Clearing the stale selection must explicitly offer the full document')
            selectionButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
            assert(session.requests.length === 1 && session.requests[0]!.scope === 'document', 'A cleared selection must capture full text only after explicit activation')
            return { scenario, passed: true, selectionRequiresReselection: true, fullTextRemainsExplicit: true }
        } finally { await session.close() }
    }
    if (scenario === 'markdown-capture') {
        const session = await mount('markdown', '# Header\n\nAlpha beta gamma\n')
        try {
            await selectMarkdownText('Alpha beta gamma', 6, 10)
            const button = document.querySelector<HTMLButtonElement>('.md-next-ai-ask')
            assert(button && !button.disabled, 'Selected Markdown must offer AI for this selection')
            button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
            assert(session.requests.length === 1, 'A Markdown selection gesture must open one AI task')
            const request = session.requests[0]!
            assert(request.nodeId === 'source-node' && request.kind === 'markdown', 'Markdown request must identify its source')
            assert(request.scope === 'selection', 'A Markdown selection request must explicitly retain its scope')
            assert(request.document === '# Header\n\nAlpha beta gamma\n', 'AI must capture the canonical live Markdown source')
            assert(request.start === 16 && request.end === 20 && request.document.slice(request.start, request.end) === 'beta', 'Markdown AI range must use source offsets')
            return { scenario, passed: true, actualMuya: true, sourceRange: [16, 20], sameVersion: true }
        } finally { await session.close() }
    }
    if (scenario === 'markdown-suspend') {
        const session = await mount('markdown', '# Header\n\nAlpha beta gamma\n\n' + 'Source paragraph for scrolling.\n\n'.repeat(70))
        try {
            const editor = document.querySelector<HTMLElement>('.md-next-editor')!
            const overlay = document.querySelector<HTMLElement>('.md-next-layer')!
            editor.style.scrollBehavior = 'auto'
            await selectMarkdownText('Alpha beta gamma', 10, 6)
            const selectedText = window.getSelection()!.toString()
            assert(selectedText === 'beta', 'The initial Markdown selection must be backwards over beta')
            editor.scrollTop = 220
            const scrollTop = editor.scrollTop
            assert(scrollTop > 0, 'The Markdown source must scroll before expansion')
            document.querySelector<HTMLButtonElement>('.md-next-ai-ask')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            const instruction = document.querySelector<HTMLTextAreaElement>('.ai-test-instruction')
            assert(instruction, 'Markdown must render the AI workspace slot')
            instruction.focus()
            session.suspended.value = true
            await settle()
            assert(getComputedStyle(overlay).display === 'none', 'Markdown expansion must hide the centered editor')
            const hiddenShortcut = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })
            window.dispatchEvent(hiddenShortcut)
            assert(!hiddenShortcut.defaultPrevented && !document.querySelector('.md-next-search'), 'Hidden Markdown must leave global shortcuts alone')
            session.suspended.value = false
            await settle()
            assert(document.querySelector('.md-next-editor') === editor, 'Markdown expansion must retain the real Muya instance')
            assert(getComputedStyle(overlay).display !== 'none', 'Returning must show the same Markdown editor')
            const selection = window.getSelection()!
            assert(selection.toString() === 'beta' && selection.anchorOffset > selection.focusOffset, 'Returning must restore the backwards Markdown selection')
            assert(editor.scrollTop === scrollTop, 'Returning must restore Markdown scroll')
            assert(session.requests.length === 1, 'Expansion and return must retain the one AI task')
            return { scenario, passed: true, sameMuya: true, backwardsSelection: true, scrollRestored: true }
        } finally { await session.close() }
    }
    if (scenario === 'markdown-source-change' || scenario === 'markdown-source-change-immediate') {
        const session = await mount('markdown', '# Header\n\nAlpha beta gamma\n')
        try {
            await selectMarkdownText('Alpha beta gamma', 6, 10)
            document.querySelector<HTMLButtonElement>('.md-next-ai-ask')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            document.querySelector<HTMLTextAreaElement>('.ai-test-instruction')!.focus()
            session.suspended.value = true
            await settle()
            session.content.value = { kind: 'markdown', data: '# Header\n\nSource replaced remotely.\n' }
            if (scenario === 'markdown-source-change') await settle()
            session.suspended.value = false
            await settle()
            const selectionButton = document.querySelector<HTMLButtonElement>('.md-next-ai-ask')!
            assert(selectionButton.disabled, 'Changed Markdown source must require explicit reselection')
            assert(document.querySelector('.md-next-ai-status')?.textContent?.includes('重新选择'), 'Changed Markdown must explain that the user must reselect')
            assert(session.requests.length === 1, 'A source change must not silently request full text')
            await selectMarkdownText('Source replaced remotely.', 0, 6)
            assert(!selectionButton.disabled, 'Explicit reselection must enable the new source selection')
            selectionButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            assert(Number(session.requests.length) === 2 && session.requests[1]!.document.slice(session.requests[1]!.start, session.requests[1]!.end) === 'Source', 'Reselection must capture the current source')
            return { scenario, passed: true, selectionRequiresReselection: true, noFullTextFallback: true }
        } finally { await session.close() }
    }
    if (scenario === 'text-ai-focus' || scenario === 'markdown-ai-focus') {
        const kind = scenario === 'text-ai-focus' ? 'text' : 'markdown'
        const session = await mount(kind, 'Alpha beta gamma\n')
        try {
            const instruction = document.querySelector<HTMLTextAreaElement>('.ai-test-instruction')!
            assert(instruction, 'Editors must render the AI slot')
            instruction.focus()
            for (const key of ['f', 'h', 's', 'z', 'y', 'Escape']) {
                const event = new KeyboardEvent('keydown', { key, ctrlKey: key !== 'Escape', bubbles: true, cancelable: true })
                instruction.dispatchEvent(event)
                assert(!event.defaultPrevented, 'The AI instruction must own its ' + key + ' shortcut')
            }
            await new Promise(resolve => setTimeout(resolve, 250))
            assert(session.closed.length === 0 && !document.querySelector('.md-next-search'), 'AI controls must not close or search the source editor')
            assert(session.requests.length === 0 && session.updates.length === 0, 'AI input focus must not request generation or change source')
            return { scenario, passed: true, shortcutsOwnedByAi: true }
        } finally { await session.close() }
    }
    if (scenario === 'text-ai-activation' || scenario === 'markdown-ai-activation') {
        const kind = scenario === 'text-ai-activation' ? 'text' : 'markdown'
        const session = await mount(kind, 'Alpha beta gamma\n')
        try {
            const prefix = kind === 'text' ? '.text-next' : '.md-next'
            const selectionButton = document.querySelector<HTMLButtonElement>(prefix + '-ai-ask')!
            assert(!selectionButton.disabled && session.requests.length === 0, 'An empty selection must offer the whole document without starting a task')
            if (kind === 'text') {
                const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
                textarea.focus()
                textarea.setSelectionRange(6, 10)
                textarea.dispatchEvent(new Event('select', { bubbles: true }))
                await settle()
            } else {
                await selectMarkdownText('Alpha beta gamma', 6, 10)
            }
            assert(!selectionButton.disabled, 'A nonempty source selection must enable AI')
            selectionButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 }))
            assert(session.requests.length === 0, 'A context-menu gesture must not open an AI task')
            selectionButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
            assert(session.requests.length === 1 && session.requests[0]!.scope === 'selection' && session.requests[0]!.document.slice(session.requests[0]!.start, session.requests[0]!.end) === 'beta', 'Keyboard activation must preserve the selected source once')
            await clearPointerSelection(kind)
            selectionButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
            const fullText = session.requests[1]!
            assert(Number(session.requests.length) === 2 && fullText.scope === 'document' && fullText.start === 0 && fullText.end === fullText.document.length, 'Explicit activation after clearing a selection must capture the full document once')
            return { scenario, passed: true, scopeFollowsSelection: true, rightClickIgnored: true, keyboardActivation: true }
        } finally { await session.close() }
    }
    if (scenario === 'text-ai-scope' || scenario === 'markdown-ai-scope') {
        const kind = scenario === 'text-ai-scope' ? 'text' : 'markdown'
        const source = 'Alpha beta gamma'
        const session = await mount(kind, source)
        try {
            const prefix = kind === 'text' ? '.text-next' : '.md-next'
            if (kind === 'text') {
                const textarea = document.querySelector<HTMLTextAreaElement>('.text-next-textarea')!
                textarea.focus()
                textarea.setSelectionRange(0, textarea.value.length)
                textarea.dispatchEvent(new Event('select', { bubbles: true }))
                await settle()
            } else {
                await selectMarkdownText(source, 0, source.length)
            }
            document.querySelector<HTMLButtonElement>(prefix + '-ai-ask')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            await clearPointerSelection(kind)
            document.querySelector<HTMLButtonElement>(prefix + '-ai-ask')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
            assert(session.requests.length === 2, 'Both explicit source choices must open their own AI context')
            const [selection, fullText] = session.requests as [AiRequest, AiRequest]
            assert(selection.document.slice(selection.start, selection.end) === source, 'The selected range must cover all visible source text')
            assert(selection.scope === 'selection' && fullText.scope === 'document', 'Selecting all source text must remain distinct from choosing the full document entry')
            if (kind === 'text') assert(selection.start === fullText.start && selection.end === fullText.end, 'Identical Text offsets must still preserve the two source scopes')
            return { scenario, passed: true, allSourceSelected: true, explicitScopePreserved: true }
        } finally { await session.close() }
    }
    if (scenario === 'text-ai-overlay' || scenario === 'markdown-ai-overlay') {
        const kind = scenario === 'text-ai-overlay' ? 'text' : 'markdown'
        const session = await mount(kind, 'Alpha beta gamma\n\n' + 'More source text.\n\n'.repeat(80))
        try {
            const editor = document.querySelector<HTMLElement>(kind === 'text' ? '.text-next-textarea' : '.md-next-editor')!
            session.showAi.value = false
            await settle()
            const height = editor.clientHeight
            session.showAi.value = true
            await settle()
            assert(editor.clientHeight === height && height > 0, 'Opening the AI overlay must preserve the source editor viewport')
            assert(document.querySelector('.ai-test-instruction')!.getBoundingClientRect().height > 0, 'The AI overlay must be visible inside the centered editor')
            assert(session.requests.length === 0 && session.updates.length === 0, 'Opening the AI overlay must not generate or modify source')
            return { scenario, passed: true, sourceViewportPreserved: true }
        } finally { await session.close() }
    }
    throw Error('Unknown AI editor scenario: ' + scenario)
}
