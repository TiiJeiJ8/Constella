import type { DraftEndCause, DraftSnapshot, DraftStream } from './draftStream'

export async function consumeChatStream(
    source: AsyncIterable<Uint8Array>,
    draft: DraftStream,
    signal?: AbortSignal,
    onUpdate?: (snapshot: DraftSnapshot) => void
): Promise<DraftSnapshot> {
    const iterator = source[Symbol.asyncIterator]()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let buffer = ''
    let dataLines: string[] = []
    let settled = false
    let decoderError = false
    let requestId: string | null = null
    let streamErrorCode: string | null = null

    function update() {
        onUpdate?.(draft.snapshot())
    }

    function settle(cause: DraftEndCause) {
        if (!settled) {
            settled = true
            draft.settle(cause)
            update()
        }
        return draft.snapshot()
    }

    function unknownEvent() {
        draft.recordFinish('unknown')
        update()
    }

    function dispatch() {
        if (dataLines.length === 0 || settled) {
            dataLines = []
            return
        }
        const eventData = dataLines.join('\n')
        dataLines = []
        if (eventData === '[DONE]') {
            settle('done')
            return
        }
        let event: any
        try {
            event = JSON.parse(eventData)
        } catch {
            unknownEvent()
            return
        }
        if (event?.error) {
            streamErrorCode = typeof event.error.code === 'string' ? event.error.code : null
            const status = Number(event.error.status ?? event.error.status_code)
            settle(status >= 500 || status === 429 ? 'service-error' : 'request-error')
            return
        }
        if (event?.id !== undefined) {
            if (typeof event.id !== 'string' || (requestId !== null && requestId !== event.id)) {
                unknownEvent()
                return
            }
            requestId = event.id
        }
        if (!Array.isArray(event?.choices)) {
            unknownEvent()
            return
        }
        if (event.choices.length > 1) {
            unknownEvent()
            return
        }
        if (event.choices.length === 0) return
        const choice = event.choices[0]
        if (choice === null || typeof choice !== 'object' || Array.isArray(choice) || (choice.index !== undefined && choice.index !== 0)) {
            unknownEvent()
            return
        }
        const delta = choice.delta
        if (delta !== undefined && (delta === null || typeof delta !== 'object' || Array.isArray(delta))) {
            unknownEvent()
            return
        }
        if (typeof delta?.refusal === 'string' && delta.refusal.length > 0) {
            draft.refuse()
            update()
            settle('request-error')
            return
        }
        if (typeof delta?.content === 'string') {
            draft.pushContent(delta.content)
            update()
        } else if (delta?.content !== undefined && delta?.content !== null) {
            unknownEvent()
            return
        }
        if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) {
            draft.recordFinish(choice.finish_reason)
            update()
            if (draft.snapshot().status === 'refused') settle('done')
        } else if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
            unknownEvent()
        }
    }

    function processLine(line: string) {
        if (line === '') {
            dispatch()
            return
        }
        if (line.startsWith(':')) return
        const separator = line.indexOf(':')
        const field = separator < 0 ? line : line.slice(0, separator)
        if (field !== 'data') return
        const value = separator < 0 ? '' : line.slice(separator + 1).replace(/^ /, '')
        dataLines.push(value)
    }

    function processBuffer(atEnd: boolean) {
        while (!settled) {
            const newline = buffer.search(/[\r\n]/)
            if (newline < 0) break
            const character = buffer[newline]
            if (character === '\r' && newline === buffer.length - 1 && !atEnd) break
            const line = buffer.slice(0, newline)
            const width = character === '\r' && buffer[newline + 1] === '\n' ? 2 : 1
            buffer = buffer.slice(newline + width)
            processLine(line)
        }
        if (atEnd && !settled && buffer.length > 0) {
            processLine(buffer)
            buffer = ''
        }
        if (atEnd && !settled) dispatch()
    }

    async function next(signal?: AbortSignal): Promise<IteratorResult<Uint8Array>> {
        if (!signal) return iterator.next()
        if (signal.aborted) return { done: true, value: undefined }
        let onAbort: (() => void) | undefined
        const aborted = new Promise<IteratorResult<Uint8Array>>(resolve => {
            onAbort = () => resolve({ done: true, value: undefined })
            signal.addEventListener('abort', onAbort, { once: true })
        })
        try {
            return await Promise.race([iterator.next(), aborted])
        } finally {
            if (onAbort) signal.removeEventListener('abort', onAbort)
        }
    }

    try {
        while (!settled) {
            if (signal?.aborted) {
                return settle('stopped')
            }
            const item = await next(signal)
            if (signal?.aborted) {
                return settle('stopped')
            }
            if (item.done) break
            try {
                buffer += decoder.decode(item.value, { stream: true })
                processBuffer(false)
            } catch {
                decoderError = true
                unknownEvent()
                break
            }
        }
        if (!settled) {
            if (!decoderError) {
                try {
                    buffer += decoder.decode()
                    processBuffer(true)
                } catch {
                    unknownEvent()
                }
            }
            if (!settled) settle('disconnect')
        }
    } catch {
        if (!settled) settle(signal?.aborted ? 'stopped' : 'disconnect')
    } finally {
        try {
            void iterator.return?.().catch(() => undefined)
        } catch {}
    }
    const result = draft.snapshot()
    return streamErrorCode ? { ...result, errorCode: streamErrorCode } : result
}
