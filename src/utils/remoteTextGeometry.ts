import diff from 'fast-diff'

export interface TextGeometryRect {
    left: number
    top: number
    width: number
    height: number
}

export interface RemoteTextGeometry {
    caret: TextGeometryRect
    selection: TextGeometryRect[]
}

function rectangle(rect: DOMRect): TextGeometryRect {
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

/** Read a DOM range without replacing the browser's active local selection. */
export function measureTextRange(range: Range, headAtStart = false): RemoteTextGeometry | null {
    const caretRange = range.cloneRange()
    caretRange.collapse(headAtStart)
    let caret = caretRange.getClientRects()[0] || caretRange.getBoundingClientRect()
    if (!caret.height) {
        const node = caretRange.startContainer
        const offset = caretRange.startOffset
        if (node.nodeType === Node.TEXT_NODE && node.textContent?.length) {
            const nearby = document.createRange()
            const after = offset < node.textContent.length
            nearby.setStart(node, after ? offset : offset - 1)
            nearby.setEnd(node, after ? offset + 1 : offset)
            const rect = nearby.getBoundingClientRect()
            caret = new DOMRect(after ? rect.left : rect.right, rect.top, 0, rect.height)
        } else {
            const element = node instanceof Element ? node : node.parentElement
            if (!element) return null
            const rect = element.getBoundingClientRect()
            const style = getComputedStyle(element)
            const height = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4 || 20
            caret = new DOMRect(rect.left, rect.top, 0, Math.min(rect.height || height, height))
        }
    }
    if (!caret.height || !Number.isFinite(caret.left + caret.top)) return null
    return {
        caret: rectangle(caret),
        selection: range.collapsed ? [] : Array.from(range.getClientRects())
            .filter(rect => rect.width > 0 && rect.height > 0)
            .map(rectangle)
    }
}

const MIRROR_PROPERTIES = [
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
    'lineHeight', 'letterSpacing', 'textAlign', 'textIndent', 'textTransform',
    'wordSpacing', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'direction', 'writingMode', 'textRendering', 'fontKerning'
] as const

/** Mirror the textarea's exact content width; never call setSelectionRange. */
export function measureTextareaSelection(textarea: HTMLTextAreaElement, anchor: number, head: number): RemoteTextGeometry | null {
    const mirror = document.createElement('div')
    const style = getComputedStyle(textarea)
    for (const property of MIRROR_PROPERTIES) mirror.style[property] = style[property]
    Object.assign(mirror.style, {
        position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden',
        pointerEvents: 'none', boxSizing: 'border-box', border: '0',
        width: `${textarea.clientWidth}px`, height: 'auto', minHeight: '0',
        whiteSpace: textarea.wrap === 'off' ? 'pre' : 'pre-wrap', overflowWrap: 'break-word'
    })
    // The final zero-width character gives a trailing newline an actual line box.
    const text = document.createTextNode(textarea.value + '\u200b')
    mirror.append(text)
    document.body.append(mirror)
    try {
        const start = Math.max(0, Math.min(textarea.value.length, Math.min(anchor, head)))
        const end = Math.max(0, Math.min(textarea.value.length, Math.max(anchor, head)))
        const range = document.createRange()
        range.setStart(text, start)
        range.setEnd(text, end)
        const result = measureTextRange(range, head < anchor)
        if (!result) return null
        const origin = mirror.getBoundingClientRect()
        const viewport = textarea.getBoundingClientRect()
        const translate = (rect: TextGeometryRect): TextGeometryRect => ({
            ...rect,
            left: rect.left - origin.left + viewport.left + textarea.clientLeft - textarea.scrollLeft,
            top: rect.top - origin.top + viewport.top + textarea.clientTop - textarea.scrollTop
        })
        return { caret: translate(result.caret), selection: result.selection.map(translate) }
    } finally {
        mirror.remove()
    }
}

export function markdownIndexToOffset(markdown: string, position: { line: number; ch: number }): number {
    const lines = markdown.split('\n')
    const line = Math.max(0, Math.min(lines.length - 1, position.line))
    let offset = 0
    for (let index = 0; index < line; index++) offset += lines[index]!.length + 1
    return offset + Math.max(0, Math.min(lines[line]!.length, position.ch))
}

export function markdownOffsetToIndex(markdown: string, offset: number): { line: number; ch: number } {
    const before = markdown.slice(0, Math.max(0, Math.min(markdown.length, offset)))
    return { line: before.split('\n').length - 1, ch: before.length - before.lastIndexOf('\n') - 1 }
}

/** Keep a local endpoint attached to surviving text across an external edit. */
export function mapTextOffset(previous: string, next: string, offset: number): number {
    const position = Math.max(0, Math.min(previous.length, offset))
    let original = 0
    let mapped = position
    for (const [operation, text] of diff(previous, next)) {
        if (operation === diff.INSERT) {
            if (original <= position) mapped += text.length
        } else {
            if (operation === diff.DELETE && original < position) mapped -= Math.min(text.length, position - original)
            original += text.length
        }
    }
    return Math.max(0, Math.min(next.length, mapped))
}
