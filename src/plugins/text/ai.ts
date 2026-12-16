import { validateAiRange, type NodeAiAdapter } from '../aiRegistry'

const adapter: NodeAiAdapter = {
    kind: 'text',
    formats: ['text'],
    actions: ['whole', 'selection'],
    createBody: body => ({ kind: 'text', data: body }),
    extract(document, range) {
        const reason = validateAiRange(document, range)
        if (reason) return { reason }
        return { text: range ? document.slice(range.start, range.end) : document }
    }
}

export default adapter
