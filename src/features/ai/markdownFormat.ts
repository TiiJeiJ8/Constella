import MarkdownIt from 'markdown-it'

const parser = new MarkdownIt({ html: true })
const unsupportedFenceLanguages = new Set(['mermaid', 'math', 'vega', 'vega-lite', 'plantuml', 'flowchart', 'sequence', 'dot', 'graphviz'])

parser.inline.ruler.before('escape', 'ai_math', (state, silent) => {
    const start = state.pos
    if (state.src[start] !== '$') return false
    const delimiter = state.src[start + 1] === '$' ? '$$' : '$'
    let end = start + delimiter.length
    while ((end = state.src.indexOf(delimiter, end)) >= 0 && end < state.posMax) {
        let backslashes = 0
        for (let position = end - 1; position >= 0 && state.src[position] === '\\'; position--) backslashes++
        if (backslashes % 2 === 0 && state.src.slice(start + delimiter.length, end).trim().length > 0) {
            if (!silent) state.push('ai_math', 'math', 0)
            state.pos = end + delimiter.length
            return true
        }
        end += delimiter.length
    }
    return false
})

export function checkMarkdownFormat(body: string): string | null {
    const pending = parser.parse(body, {}).slice()
    while (pending.length > 0) {
        const token = pending.pop()!
        if (token.children) pending.push(...token.children)
        if (token.type === 'image') return '正文包含图片语法'
        if (token.type === 'ai_math') return '正文包含数学公式语法'
        if (token.type === 'link_open') return '正文包含链接语法'
        if (token.type === 'table_open') return '正文包含表格语法'
        if (token.type === 's_open' || token.type === 's_close') return '正文包含删除线语法'
        if (token.type === 'html_block' || token.type === 'html_inline') return '正文包含 HTML'
        if (token.type === 'fence' && unsupportedFenceLanguages.has(token.info.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? '')) {
            return '正文包含不支持的图表或扩展代码块'
        }
    }
    return null
}
