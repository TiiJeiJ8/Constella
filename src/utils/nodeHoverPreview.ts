/** Read-only, bounded data for the hover card. Nothing returned here is HTML or a URL to load. */
export type NodeHoverPreviewKind = 'text' | 'markdown' | 'quote-card' | 'hyperlink' | 'image' | 'blank' | 'unknown'
export type NodeHoverPreviewInline = { type: 'text' | 'strong' | 'code'; text: string }

export interface NodeHoverPreviewBlock {
    type: 'paragraph' | 'heading' | 'list-item' | 'code' | 'quote'
    text: string
    inlines: NodeHoverPreviewInline[]
    level?: number
    checked?: boolean
    ordered?: boolean
}

export interface NodeHoverPreviewImage {
    name: string
    type: string
    assetId?: string
    roomId?: string
    version: string
    width?: number
    height?: number
    size?: number
    /** A cache lookup is possible. This does not grant room access or permit a download. */
    cacheable: boolean
}

export interface NodeHoverPreview {
    kind: NodeHoverPreviewKind
    sourceKind: string
    title: string
    text: string
    blocks: NodeHoverPreviewBlock[]
    empty: boolean
    truncated: boolean
    author?: string
    domain?: string
    /** A display value only; the hover card must not navigate to or load it. */
    url?: string
    image?: NodeHoverPreviewImage
}

export interface NodeHoverPreviewOptions {
    pluginLabel?: string
    /** Current authorized room, used to reject cross-room image references. */
    roomId?: string
    maxInputLength?: number
    maxTextLength?: number
    maxBlocks?: number
    maxTitleLength?: number
}

function record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {}
}

function text(value: unknown, limit: number): string {
    return typeof value === 'string' ? value.slice(0, limit).replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim() : ''
}

function limit(value: unknown, fallback: number, maximum: number): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.max(1, Math.min(maximum, Math.floor(value)))
        : fallback
}

function positiveNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function identifier(value: unknown): string {
    const candidate = text(value, 201)
    return candidate.length <= 200 && /^[a-z\d_-]+$/i.test(candidate) ? candidate : ''
}

function decodeIdentifier(value: string | undefined): string {
    if (!value) return ''
    try { return identifier(decodeURIComponent(value)) } catch { return '' }
}

/** Markdown destinations are never media or links in a hover preview. */
function withoutDestinations(value: string): string {
    const parts: string[] = []
    let index = 0
    let noClosingParenthesis = false
    let noClosingReference = false
    while (index < value.length) {
        const image = value.startsWith('![', index)
        const labelStart = image ? index + 2 : value[index] === '[' ? index + 1 : -1
        if (labelStart < 0) { parts.push(value[index] || ''); index += 1; continue }
        const labelEnd = value.indexOf(']', labelStart)
        if (labelEnd < 0) { parts.push(value.slice(index)); break }
        const destinationStart = value[labelEnd + 1]
        const destinationEnd = destinationStart === '(' && !noClosingParenthesis ? value.indexOf(')', labelEnd + 2)
            : destinationStart === '[' && !noClosingReference ? value.indexOf(']', labelEnd + 2) : -1
        if (destinationEnd < 0 && destinationStart === '(') noClosingParenthesis = true
        if (destinationEnd < 0 && destinationStart === '[') noClosingReference = true
        if (destinationEnd >= 0) {
            parts.push(value.slice(labelStart, labelEnd) || (image ? '[image]' : ''))
            index = destinationEnd + 1
        } else {
            // Consume the entire literal label at once, including unmatched
            // nested '['. Repeated unclosed brackets must not cause backtracking.
            parts.push(value.slice(index, labelEnd + 1))
            index = labelEnd + 1
        }
    }
    return parts.join('')
}

/** Only these three inline token types can be rendered by the card. */
function markdownInlines(value: string): NodeHoverPreviewInline[] {
    const source = withoutDestinations(value)
    const result: NodeHoverPreviewInline[] = []
    let pending = ''
    let index = 0
    const flush = () => {
        if (pending) result.push({ type: 'text', text: pending })
        pending = ''
    }
    while (index < source.length) {
        const marker = source.startsWith('**', index) ? '**' : source.startsWith('__', index) ? '__' : source[index] === '`' ? '`' : ''
        const end = marker ? source.indexOf(marker, index + marker.length) : -1
        if (marker && end > index + marker.length) {
            flush()
            result.push({ type: marker === '`' ? 'code' : 'strong', text: source.slice(index + marker.length, end) })
            index = end + marker.length
        } else {
            pending += source[index]
            index += 1
        }
    }
    flush()
    return result
}

function imageMetadata(metadata: Record<string, unknown>, data: string, currentRoomId?: string): NodeHoverPreviewImage {
    const path = data.replace(/^constella:\/\//i, '/').replace(/^https?:\/\/[^/]+/i, '')
    const upload = path.match(/^\/uploads\/assets\/([^/?#]+)\/([^/.?#]+)(?:\.[^/?#]+)?(?:[?#].*)?$/)
    const route = path.match(/^\/(?:api\/v1\/)?rooms\/([^/?#]+)\/assets\/([^/?#]+)(?:\/(?:file|preview))?(?:[?#].*)?$/)
    const assetId = identifier(metadata.assetId) || decodeIdentifier(upload?.[2] || route?.[2])
    const storedRoomId = identifier(metadata.roomId) || decodeIdentifier(upload?.[1] || route?.[1])
    const authorizedRoomId = identifier(currentRoomId)
    const roomId = storedRoomId || authorizedRoomId
    return {
        name: text(metadata.name, 160),
        type: text(metadata.type, 100).toLowerCase(),
        ...(assetId ? { assetId } : {}),
        ...(roomId ? { roomId } : {}),
        version: text(metadata.originalHash, 200) || text(metadata.version, 200) || text(metadata.uploadedAt, 100) || 'current',
        width: positiveNumber(metadata.originalWidth),
        height: positiveNumber(metadata.originalHeight),
        size: positiveNumber(metadata.size),
        // Without the active room context, a pure adapter cannot authorize cache reuse.
        cacheable: Boolean(assetId && roomId && authorizedRoomId && roomId === authorizedRoomId)
    }
}

/**
 * Adapt exactly one existing NodeContent projection. It never accesses Yjs,
 * plugins, DOM, storage, fetch, image URLs, or a Markdown/third-party renderer.
 * Labels and placeholders are supplied by the localized Vue card.
 */
export function buildNodeHoverPreview(content: unknown, options: NodeHoverPreviewOptions = {}): NodeHoverPreview {
    const input = record(content)
    const metadata = record(input.metadata)
    const inputLimit = limit(options.maxInputLength, 12000, 32000)
    const textLimit = limit(options.maxTextLength, 1800, 4000)
    const blockLimit = limit(options.maxBlocks, 6, 12)
    const titleLimit = limit(options.maxTitleLength, 120, 180)
    const sourceKind = text(input.kind, 80) || 'blank'
    const kind: NodeHoverPreviewKind = ['text', 'markdown', 'quote-card', 'hyperlink', 'image', 'blank'].includes(sourceKind)
        ? sourceKind as NodeHoverPreviewKind : 'unknown'
    // Unknown plugin payloads and blank nodes are deliberately not interpreted.
    const raw = kind !== 'unknown' && kind !== 'blank' && typeof input.data === 'string' ? input.data : ''
    const data = text(raw, inputLimit)
    const result: NodeHoverPreview = {
        kind, sourceKind, title: '', text: '', blocks: [], empty: true,
        truncated: raw.length > inputLimit
    }
    let remaining = textLimit
    const addBlock = (type: NodeHoverPreviewBlock['type'], value: string, extra: Partial<NodeHoverPreviewBlock> = {}) => {
        const source = value.trim()
        if (!source) return
        if (result.blocks.length >= blockLimit || remaining <= 0) { result.truncated = true; return }
        const inlines = kind === 'markdown' && type !== 'code' ? markdownInlines(source) : [{ type: 'text' as const, text: source }]
        const fullText = inlines.map(inline => inline.text).join('')
        const budget = Math.max(0, remaining - (result.blocks.length ? 1 : 0))
        const output = fullText.slice(0, budget)
        if (!output) { result.truncated = true; return }
        let inlineBudget = output.length
        const boundedInlines: NodeHoverPreviewInline[] = []
        for (const inline of inlines) {
            if (inlineBudget <= 0) break
            const part = inline.text.slice(0, inlineBudget)
            if (part) boundedInlines.push({ type: inline.type, text: part })
            inlineBudget -= part.length
        }
        result.blocks.push({ type, text: output, inlines: boundedInlines, ...extra })
        remaining -= output.length + (result.blocks.length > 1 ? 1 : 0)
        if (output.length < fullText.length) result.truncated = true
    }

    if (kind === 'image') {
        result.image = imageMetadata(metadata, data, options.roomId)
        result.title = result.image.name.slice(0, titleLimit)
        result.empty = false
        return result
    }
    if (kind === 'unknown') {
        result.title = text(metadata.title, titleLimit) || text(options.pluginLabel, titleLimit) || sourceKind.slice(0, titleLimit)
        return result
    }
    if (kind === 'blank') return result
    if (kind === 'hyperlink') {
        result.url = data.slice(0, 512)
        try {
            const candidate = /^[\w.-]+\.[a-z]{2,}([/:?#].*)?$/i.test(data) ? `https://${data}` : data
            const parsed = new URL(candidate)
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') result.domain = parsed.hostname.replace(/^www\./i, '').slice(0, 240)
        } catch { /* Invalid URLs remain bounded display text. */ }
        result.title = text(metadata.title, titleLimit) || result.domain?.slice(0, titleLimit) || data.slice(0, titleLimit)
        result.empty = !data
        return result
    }
    if (kind === 'quote-card') result.author = text(metadata.author, 120)
    if (kind !== 'markdown') {
        for (const paragraph of data.split(/\n\s*\n/)) addBlock('paragraph', paragraph)
    } else {
        let paragraph: string[] = []
        let code: string[] = []
        let fence = ''
        const flushParagraph = () => { addBlock('paragraph', paragraph.join('\n')); paragraph = [] }
        const flushCode = () => { addBlock('code', code.join('\n')); code = [] }
        for (const rawLine of data.split('\n')) {
            const line = rawLine.trim()
            const fenceMatch = line.match(/^(`{3,}|~{3,})/)
            if (fenceMatch && (!fence || fenceMatch[1]?.[0] === fence[0])) {
                flushParagraph()
                if (fence) { flushCode(); fence = '' } else fence = fenceMatch[1] || ''
                continue
            }
            if (fence) { code.push(rawLine); continue }
            if (!line) { flushParagraph(); continue }
            const heading = line.match(/^(#{1,6})\s+(.+)$/)
            const list = line.match(/^(?:([-+*])|\d+[.)])\s+(?:\[([ xX])\]\s*)?(.+)$/)
            if (heading) {
                flushParagraph()
                addBlock('heading', heading[2] || '', { level: heading[1]?.length || 1 })
            } else if (list) {
                flushParagraph()
                addBlock('list-item', list[3] || '', { ordered: !list[1], ...(list[2] !== undefined ? { checked: list[2].toLowerCase() === 'x' } : {}) })
            } else if (line.startsWith('>')) {
                flushParagraph()
                addBlock('quote', line.replace(/^>\s?/, ''))
            } else if (!/^\s*\[[^\]]+\]:\s*\S/.test(line)) {
                paragraph.push(rawLine)
            }
        }
        flushParagraph()
        if (fence) flushCode()
    }
    result.text = result.blocks.map(block => block.text).join('\n')
    result.title = (result.blocks.find(block => block.type === 'heading')?.text || result.blocks[0]?.text || '').split('\n')[0]?.slice(0, titleLimit) || ''
    result.empty = !result.text
    return result
}
