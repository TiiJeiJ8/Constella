import { createApp, h } from 'vue'
import LazyEditor from '../src/components/canvas/LazyNodeEditor.vue'
import { i18n } from '../src/locales'
import '../src/style.css'

const fence = (kind: string, content: string) => `~~~${kind}\n${content}\n~~~`
const markdown = [
    '# Synthetic diagram regression',
    '$x^2 + y^2$ and $\\ce{H2O}$',
    fence('javascript', 'const syntheticValue = 42'),
    fence('mermaid', 'flowchart LR\n A[Alpha] --> B[Beta]'),
    fence('vega-lite', JSON.stringify({ data: { values: [{ a: 'A', b: 1 }, { a: 'B', b: 2 }] }, mark: 'bar', encoding: { x: { field: 'a', type: 'nominal' }, y: { field: 'b', type: 'quantitative' } } })),
    fence('flowchart', 'st=>start: Start\ne=>end: End\nst->e'),
    fence('sequence', 'Alice->Bob: synthetic message\nBob-->Alice: ready'),
    fence('plantuml', '@startuml\nAlice -> Bob: synthetic\n@enduml')
].join('\n\n')

async function run() {
    const app = createApp({ render: () => h(LazyEditor, { kind: 'markdown', nodeId: 'synthetic-rich', content: { kind: 'markdown', data: markdown } }) })
    app.use(i18n)
    app.mount(document.body.appendChild(document.createElement('div')))
    const started = performance.now()
    const sample = () => {
        const previews = [...document.querySelectorAll('.mu-diagram-preview')]
        const image = document.querySelector<HTMLImageElement>('.mu-diagram-preview img')
        return {
            readyMs: performance.now() - started,
            diagrams: previews.map(node => ({ svg: !!node.querySelector('svg'), image: !!node.querySelector('img'), error: node.querySelector('.mu-diagram-error')?.textContent || '' })),
            plantumlUrl: image?.getAttribute('src'),
            plantumlImageLoaded: !!image?.complete && (image?.naturalWidth || 0) > 0,
            math: document.querySelectorAll('.katex').length,
            mathFormulaSources: [...document.querySelectorAll('.katex annotation')].map(node => node.textContent),
            mathPreviewText: [...document.querySelectorAll('.mu-math-render, .mu-math-preview')].map(node => node.textContent),
            mathErrors: document.querySelectorAll('.katex-error, .mu-math-error').length,
            highlightedTokens: document.querySelectorAll('.token').length
        }
    }
    while (performance.now() - started < 20000) {
        const current = sample()
        if (current.diagrams.length === 5 && current.diagrams.filter(item => item.svg).length === 4 && current.plantumlImageLoaded && current.math >= 2 && !current.mathErrors && current.highlightedTokens > 0) {
            app.unmount()
            return { ...current, passed: true }
        }
        await new Promise(resolve => setTimeout(resolve, 50))
    }
    const current = sample()
    app.unmount()
    return { ...current, passed: false }
}

Object.assign(window, { runRichEditorProbe: run, richFixtureReady: true })
