import { checkMarkdownFormat } from './markdownFormat'

export type DraftFormat = 'text' | 'markdown'
export type DraftStatus = 'streaming' | 'complete' | 'incomplete' | 'format-error' | 'unsupported-markdown' | 'unknown' | 'failed' | 'refused'
export type DraftEndCause = 'done' | 'disconnect' | 'timeout' | 'service-error' | 'stopped' | 'request-error'
export const OUTPUT_LIMIT_REASON = '回复达到输出上限'

export interface DraftSnapshot {
    status: DraftStatus
    displayText: string
    rawText: string
    reason: string | null
    objectComplete: boolean
    formatIssue: string | null
    canCopyBody: boolean
    canCopyRaw: boolean
    canPreviewAsText: boolean
    eligibleForAdoption: boolean
    transportIncomplete: boolean
    errorCode?: string
}

export interface DraftStream {
    pushContent(fragment: string): void
    recordFinish(reason: string | null | undefined): void
    refuse(reason?: string): void
    settle(cause: DraftEndCause): DraftSnapshot
    snapshot(): DraftSnapshot
}

type DecodeState = 'object' | 'key-start' | 'key' | 'colon' | 'body-start' | 'body' | 'object-end' | 'complete' | 'invalid'

function createBodyDecoder() {
    let state: DecodeState = 'object'
    let body = ''
    let key = ''
    let escaped = false
    let unicode: string | null = null
    let pendingHighSurrogate: string | null = null

    function append(character: string) {
        if (pendingHighSurrogate && character.length > 1) {
            state = 'invalid'
            return
        }
        if (character.length === 1) {
            const codeUnit = character.charCodeAt(0)
            if (pendingHighSurrogate) {
                if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
                    character = pendingHighSurrogate + character
                    pendingHighSurrogate = null
                } else {
                    state = 'invalid'
                    return
                }
            } else if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
                pendingHighSurrogate = character
                return
            } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
                state = 'invalid'
                return
            }
        }
        if (state === 'key') {
            key += character
            if (!'body'.startsWith(key)) state = 'invalid'
        } else body += character
    }

    function push(fragment: string) {
        for (const character of fragment) {
            if (state === 'invalid') break
            if (state === 'key' || state === 'body') {
                if (unicode !== null) {
                    if (!/^[\da-f]$/i.test(character)) {
                        state = 'invalid'
                        break
                    }
                    unicode += character
                    if (unicode.length === 4) {
                        append(String.fromCharCode(parseInt(unicode, 16)))
                        unicode = null
                    }
                    continue
                }
                if (escaped) {
                    escaped = false
                    const replacements: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
                    if (character === 'u') unicode = ''
                    else if (replacements[character] !== undefined) append(replacements[character]!)
                    else state = 'invalid'
                    continue
                }
                if (character === '\\') escaped = true
                else if (character === '"') {
                    if (pendingHighSurrogate) {
                        state = 'invalid'
                        break
                    }
                    if (state === 'key') state = key === 'body' ? 'colon' : 'invalid'
                    else state = 'object-end'
                } else if (character.charCodeAt(0) < 32) state = 'invalid'
                else append(character)
                continue
            }
            if (/^[ \t\r\n]$/.test(character)) continue
            if (state === 'object') state = character === '{' ? 'key-start' : 'invalid'
            else if (state === 'key-start') state = character === '"' ? 'key' : 'invalid'
            else if (state === 'colon') state = character === ':' ? 'body-start' : 'invalid'
            else if (state === 'body-start') state = character === '"' ? 'body' : 'invalid'
            else if (state === 'object-end') state = character === '}' ? 'complete' : 'invalid'
            else state = 'invalid'
        }
    }

    return { push, snapshot: () => ({ body, complete: state === 'complete', invalid: state === 'invalid' }) }
}

export function createDraftStream(format: DraftFormat, { allowPlainText = false } = {}): DraftStream {
    const decoder = createBodyDecoder()
    let rawText = ''
    let finishReason: string | null = null
    let protocolUnknown = false
    let finalSnapshot: DraftSnapshot | null = null

    function readBody() {
        const decoded = decoder.snapshot()
        // Some chat models answer directly. Keep malformed or truncated envelopes on the strict path.
        const plain = allowPlainText && decoded.invalid && !/^\s*(?:[\[{]|```(?:json\b|\s*[{\[]))/i.test(rawText)
        return { ...decoded, plain, body: plain ? rawText : decoded.body }
    }

    function snapshot(): DraftSnapshot {
        if (finalSnapshot) return { ...finalSnapshot }
        const decoded = readBody()
        return {
            status: 'streaming', displayText: decoded.invalid && !decoded.plain ? '' : decoded.body, rawText, reason: null,
            objectComplete: decoded.complete, formatIssue: null, canCopyBody: false, canCopyRaw: false,
            canPreviewAsText: false, eligibleForAdoption: false, transportIncomplete: false
        }
    }

    return {
        pushContent(fragment) {
            if (finalSnapshot) return
            if (finishReason && fragment.length > 0) protocolUnknown = true
            rawText += fragment
            decoder.push(fragment)
        },
        recordFinish(reason) {
            if (finalSnapshot || !reason) return
            if (reason === 'content_filter') {
                finalSnapshot = { ...snapshot(), status: 'refused', displayText: '', reason: '回复被内容过滤器拦截' }
                return
            }
            if (finishReason && finishReason !== reason) protocolUnknown = true
            finishReason = reason
        },
        refuse(reason = '模型拒绝了本次请求') {
            if (finalSnapshot) return
            finalSnapshot = { ...snapshot(), status: 'refused', displayText: '', reason, canCopyBody: false,
                canCopyRaw: false, canPreviewAsText: false, eligibleForAdoption: false }
        },
        settle(cause) {
            if (finalSnapshot) return snapshot()
            if (protocolUnknown || (finishReason !== null && finishReason !== 'stop' && finishReason !== 'length' && finishReason !== 'content_filter') || (!finishReason && cause === 'done')) {
                finalSnapshot = { ...snapshot(), status: 'unknown', displayText: '', reason: '无法确认回复的结束状态' }
                return snapshot()
            }
            if (finishReason === 'content_filter') {
                finalSnapshot = { ...snapshot(), status: 'refused', displayText: '', reason: '回复被内容过滤器拦截' }
                return snapshot()
            }
            const decoded = readBody()
            const interrupted = finishReason === 'length' || (!finishReason && cause !== 'done')
            const hasBody = decoded.body.trim().length > 0
            const formatError = !decoded.plain && (decoded.invalid || (decoded.complete && !hasBody) || (!interrupted && !decoded.complete))
            const valid = !formatError && hasBody
            const formatIssue = valid && format === 'markdown' ? checkMarkdownFormat(decoded.body) : null
            const status = formatError ? 'format-error' : interrupted ? 'incomplete' : formatIssue ? 'unsupported-markdown' : 'complete'
            const error = cause === 'request-error' || (cause === 'service-error' && rawText.length === 0 && !finishReason)
            const interruptionReasons: Record<DraftEndCause, string> = {
                done: OUTPUT_LIMIT_REASON, disconnect: '连接中断', timeout: '请求超时',
                'service-error': '上游服务暂时不可用', stopped: '已停止生成', 'request-error': '请求失败'
            }
            finalSnapshot = {
                ...snapshot(), status: error ? 'failed' : status,
                displayText: valid && !error ? decoded.body : '',
                reason: error ? '请求失败' : finishReason === 'length' ? OUTPUT_LIMIT_REASON : formatError ? '回复格式不符，无法创建节点' : interrupted ? interruptionReasons[cause] : formatIssue,
                objectComplete: decoded.complete, formatIssue, canCopyBody: valid && !error, canCopyRaw: formatError && !error && rawText.trim().length > 0,
                canPreviewAsText: Boolean(formatIssue && (decoded.complete || (decoded.plain && !interrupted)) && !formatError && !error),
                eligibleForAdoption: valid && !formatIssue && !error,
                transportIncomplete: cause !== 'done' && (cause === 'disconnect' || cause === 'timeout' || cause === 'service-error' || cause === 'stopped' || finishReason === 'stop')
            }
            return snapshot()
        },
        snapshot
    }
}
