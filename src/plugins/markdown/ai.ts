import { Lexer } from 'marked'
import { validateAiRange, type AiTextRange, type NodeAiAdapter } from '../aiRegistry'

type MarkdownToken = {
    type: string
    raw?: string
    text?: string
    tokens?: MarkdownToken[]
    items?: MarkdownToken[]
    header?: { tokens: MarkdownToken[] }[]
    rows?: { tokens: MarkdownToken[] }[][]
    codeBlockStyle?: string
}

type VisibleSpan = { start: number; end: number }
type SourceScope = { text: string; starts: number[]; ends: number[] }
const tick = String.fromCharCode(96)
const unsupported = 'This Markdown range cannot be located safely. Select the text again.'

function normalizeSource(document: string): SourceScope {
    let text = ''
    const starts: number[] = []
    const ends: number[] = []
    for (let index = 0; index < document.length; index += 1) {
        const start = index
        const character = document[index]!
        if (character === '\r' && document[index + 1] === '\n') index += 1
        text += character === '\r' ? '\n' : character
        starts.push(start)
        ends.push(index + 1)
    }
    return { text, starts, ends }
}

function sliceScope(source: SourceScope, start: number, end: number): SourceScope {
    return { text: source.text.slice(start, end), starts: source.starts.slice(start, end), ends: source.ends.slice(start, end) }
}

function projectLines(source: SourceScope, prefixLength: (line: string, lineIndex: number) => number): SourceScope {
    let text = ''
    const starts: number[] = []
    const ends: number[] = []
    let offset = 0
    for (const [lineIndex, line] of source.text.split('\n').entries()) {
        const prefix = prefixLength(line, lineIndex)
        const lineEnd = Math.min(source.text.length, offset + line.length + 1)
        const section = sliceScope(source, offset + prefix, lineEnd)
        text += section.text
        for (const start of section.starts) starts.push(start)
        for (const end of section.ends) ends.push(end)
        offset += line.length + 1
    }
    return { text, starts, ends }
}

function spansForMarkdown(document: string): VisibleSpan[] | undefined {
    const spans: VisibleSpan[] = []
    function visible(source: SourceScope, start: number, end: number) {
        for (let index = start; index < end; index += 1) {
            const originalStart = source.starts[index]
            const originalEnd = source.ends[index]
            if (originalStart !== undefined && originalEnd !== undefined) spans.push({ start: originalStart, end: originalEnd })
        }
    }
    function walk(tokens: MarkdownToken[], source: SourceScope): boolean {
        let cursor = 0
        let afterDefinition = false
        for (const token of tokens) {
            const raw = token.raw ?? ''
            const start = source.text.indexOf(raw, cursor)
            if (start < 0) return false
            const end = start + raw.length
            const scope = sliceScope(source, start, end)
            cursor = end
            if (token.type === 'def') {
                afterDefinition = true
                continue
            }
            if (token.type === 'space' && afterDefinition) continue
            afterDefinition = false
            if (token.type === 'html') return false
            if (token.type === 'link' || token.type === 'image') {
                if (token.type === 'image' || raw.startsWith('[')) {
                    const prefixLength = token.type === 'image' ? 2 : 1
                    const children = token.tokens ?? []
                    const labelRaw = children.map(child => child.raw ?? '').join('')
                    if (!children.length && raw[prefixLength] === ']') continue
                    if (!children.length || raw.slice(prefixLength, prefixLength + labelRaw.length) !== labelRaw) return false
                    if (!walk(children, sliceScope(scope, prefixLength, prefixLength + labelRaw.length))) return false
                } else {
                    const text = token.text ?? raw
                    const offset = raw.indexOf(text)
                    if (offset < 0) return false
                    visible(scope, offset, offset + text.length)
                }
                continue
            }
            if (token.type === 'codespan') {
                const delimiter = raw.match(new RegExp('^' + tick + '+'))?.[0]
                if (!delimiter || !raw.endsWith(delimiter)) return false
                visible(scope, delimiter.length, raw.length - delimiter.length)
                continue
            }
            if (token.type === 'code') {
                if (token.codeBlockStyle === 'indented') {
                    let lineStart = 0
                    for (const line of raw.split('\n')) {
                        if (line.length > 0) {
                            const prefix = line.startsWith('\t') ? 1 : line.startsWith('    ') ? 4 : 0
                            if (!prefix) return false
                            visible(scope, lineStart + prefix, lineStart + line.length)
                        }
                        if (lineStart + line.length < raw.length) visible(scope, lineStart + line.length, lineStart + line.length + 1)
                        lineStart += line.length + 1
                    }
                } else {
                    const opening = raw.match(new RegExp('^ {0,3}(' + tick + '{3,}|~{3,})[^\\n]*\\n'))
                    if (!opening) return false
                    const marker = opening[1]!
                    const closing = raw.match(new RegExp('(?:^|\\n) {0,3}' + marker[0] + '{' + marker.length + ',}[ \\t]*(?:\\n)?$'))
                    if (!closing || closing.index === undefined) return false
                    visible(scope, opening[0].length, Math.max(opening[0].length, closing.index))
                }
                continue
            }
            if (token.type === 'escape') {
                visible(scope, 1, raw.length)
                continue
            }
            if (token.type === 'br') {
                if (raw.endsWith('\n')) visible(scope, raw.length - 1, raw.length)
                continue
            }
            if (token.type === 'table') return false
            if (token.type === 'blockquote' && token.tokens) {
                const projected = projectLines(scope, line => line.match(/^ {0,3}> ?/)?.[0].length ?? 0)
                if (!walk(token.tokens, projected)) return false
                continue
            }
            if (token.type === 'list_item' && token.tokens) {
                const marker = raw.match(/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/)?.[0]
                if (!marker) return false
                const projected = projectLines(scope, (line, lineIndex) => lineIndex === 0
                    ? marker.length
                    : Math.min(line.match(/^ */)?.[0].length ?? 0, marker.length))
                if (!walk(token.tokens, projected)) return false
                const trailing = raw.match(/\n+$/)?.[0]
                if (trailing) visible(scope, raw.length - trailing.length, raw.length)
                continue
            }
            if (token.items) {
                if (!walk(token.items, scope)) return false
                continue
            }
            if (token.type === 'heading' && token.tokens) {
                const opening = raw.match(/^ {0,3}#{1,6}(?:[ \t]+|$)/)?.[0]
                const headingText = token.text ?? ''
                const offset = raw.indexOf(headingText, opening?.length ?? 0)
                if (offset < 0 || !walk(token.tokens, sliceScope(scope, offset, offset + headingText.length))) return false
                const trailing = raw.match(/\n+$/)?.[0]
                if (trailing) visible(scope, raw.length - trailing.length, raw.length)
                continue
            }
            if (token.tokens) {
                if (!walk(token.tokens, scope)) return false
                if (['paragraph', 'heading', 'text', 'list_item', 'blockquote'].includes(token.type)) {
                    const trailing = raw.match(/\n+$/)?.[0]
                    if (trailing) visible(scope, raw.length - trailing.length, raw.length)
                }
                continue
            }
            if (token.type === 'text' || token.type === 'space') {
                if (token.type === 'text' && /!?\[[^\n]*\]\s*[([]/.test(raw)) return false
                visible(scope, 0, raw.length)
                continue
            }
            if (token.type !== 'hr') return false
        }
        return true
    }
    try {
        const normalized = normalizeSource(document)
        if (!walk(Lexer.lex(normalized.text) as unknown as MarkdownToken[], normalized)) return undefined
        return spans.sort((left, right) => left.start - right.start || left.end - right.end)
    } catch {
        return undefined
    }
}

function extract(document: string, range?: AiTextRange): { text: string } | { reason: string } {
    const invalid = validateAiRange(document, range)
    if (invalid) return { reason: invalid }
    const spans = spansForMarkdown(document)
    if (!spans) return { reason: unsupported }
    const selectionStart = range?.start ?? 0
    const selectionEnd = range?.end ?? document.length
    let previousEnd = 0
    let text = ''
    for (const span of spans) {
        const start = Math.max(span.start, previousEnd, selectionStart)
        const end = Math.min(span.end, selectionEnd)
        if (start < end) text += document.slice(start, end)
        previousEnd = Math.max(previousEnd, span.end)
    }
    if (range && text.length === 0) return { reason: unsupported }
    return { text }
}

const adapter: NodeAiAdapter = {
    kind: 'markdown',
    formats: ['markdown'],
    actions: ['whole', 'selection'],
    createBody: body => ({ kind: 'markdown', data: body }),
    extract
}

export default adapter
