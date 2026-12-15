import * as io from './markdown-import-export-cases'
import { nextTick } from 'vue'

export { io }
const opened: string[] = []
const originalOpen = window.open
window.open = ((url: string | URL) => { opened.push(String(url)); return null }) as typeof window.open
window.electron = { ...window.electron, openExternal: (url: string) => { opened.push(url) } } as typeof window.electron
const pause = async () => { await nextTick(); await new Promise(resolve => setTimeout(resolve, 550)) }
const linkSelector = '.md-next-editor .mu-link, .md-next-editor .mu-no-text-link, .md-next-editor .mu-auto-link, .md-next-editor .mu-auto-link-extension'
export async function linkStyles(theme: 'light' | 'dark') {
    document.documentElement.dataset.theme = theme
    await pause()
    const style = (node: Element) => {
        const computed = getComputedStyle(node)
        return { color: computed.color, decoration: computed.textDecorationLine }
    }
    const editor = document.querySelector('.md-next-editor .mu-container')!
    const body = editor.querySelector('.mu-paragraph-content')!
    return {
        body: style(body), background: getComputedStyle(editor).backgroundColor,
        links: [...document.querySelectorAll(`${linkSelector}, .md-next-editor a.mu-reference-link`)].map(style),
    }
}
function editor() {
    const block = document.querySelector('.md-next-editor [contenteditable]') as HTMLElement & { __MUYA_BLOCK__: { muya: any } }
    return block.__MUYA_BLOCK__.muya
}
export function inspect() {
    const muya = editor()
    return { ...io.snapshot(), markdown: muya.getMarkdown(), states: muya.getState(), opened: [...opened],
        links: [...document.querySelectorAll<HTMLElement>(linkSelector)].map(e => ({ text: e.textContent, href: e.getAttribute('href') || (e as any).href, raw: e.dataset.raw })),
        tools: [...document.querySelectorAll<HTMLElement>('.mu-float-wrapper')].map(e => ({ text: e.innerText, z: getComputedStyle(e).zIndex, opacity: getComputedStyle(e).opacity, top: e.getBoundingClientRect().top, display: getComputedStyle(e).display })) }
}
export async function linkClick(modifier = false) {
    await pause()
    opened.length = 0
    const link = document.querySelector<HTMLElement>(linkSelector)
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: modifier }))
    await pause()
    return inspect()
}
export async function imageClick() {
    await pause()
    const image = document.querySelector<HTMLElement>('.md-next-editor .mu-inline-image img')
        || document.querySelector<HTMLElement>('.md-next-editor .mu-inline-image')
    image?.click()
    await pause()
    const visible = (selector: string) => {
        const node = document.querySelector<HTMLElement>(selector)
        return !!node && getComputedStyle(node).opacity === '1' && node.getBoundingClientRect().top >= 0
    }
    return { ...inspect(), toolbar: visible('.mu-image-toolbar-container'), selector: visible('.mu-image-selector-wrapper') }
}
export async function openImageForm() {
    document.querySelector<HTMLElement>('.mu-image-toolbar .item.edit')?.click()
    return imageFormLayout()
}
export async function toggleImageForm() {
    document.querySelector<HTMLElement>('.mu-image-selector .description a')?.click()
    return imageFormLayout()
}
export async function imageFormLayout(scrollToEnd = false) {
    await pause()
    const popup = document.querySelector<HTMLElement>('.mu-image-selector-wrapper')!
    const body = popup.querySelector<HTMLElement>('.image-select-body')!
    if (scrollToEnd) body.scrollTop = body.scrollHeight
    const bounds = (node: Element) => node.getBoundingClientRect().toJSON()
    const hittable = (node: Element) => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    }
    return {
        viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
        popup: bounds(popup), opacity: getComputedStyle(popup).opacity,
        body: { ...bounds(body), clientWidth: body.clientWidth, scrollWidth: body.scrollWidth, clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop },
        inputs: [...body.querySelectorAll('input')].map(input => ({
            key: input.className, value: input.value, placeholder: input.placeholder, ...bounds(input), hittable: hittable(input),
        })),
        confirm: hittable(body.querySelector('button.link')!),
        toggle: hittable(body.querySelector('.description a')!),
    }
}
export async function imageEdit() {
    document.querySelector<HTMLElement>('.mu-image-toolbar .item.edit')?.click()
    await pause()
    const src = document.querySelector<HTMLInputElement>('.mu-image-selector input.src')
    if (!document.querySelector('.mu-image-selector input.alt'))
        document.querySelector<HTMLElement>('.mu-image-selector .description a')?.click()
    await pause()
    const inputs = ['src', 'alt', 'title'].map(key => document.querySelector<HTMLInputElement>(`.mu-image-selector input.${key}`))
    const values = ['https://example.test/updated.png', 'updated-alt', 'updated-title']
    inputs.forEach((input, index) => {
        if (!input) return
        input.value = values[index]!
        input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    document.querySelector<HTMLElement>('.mu-image-selector button.link')?.click()
    await pause()
    return { ...inspect(), foundSource: !!src, fullInputs: inputs.every(Boolean) }
}
export async function imageEscape() {
    await imageClick()
    document.querySelector<HTMLElement>('.mu-image-toolbar .item.edit')?.click()
    await pause()
    const src = document.querySelector<HTMLInputElement>('.mu-image-selector input.src')
    if (src) {
        src.value = 'https://example.test/cancelled.png'
        src.dispatchEvent(new Event('input', { bubbles: true }))
        src.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }))
    }
    await pause()
    return { ...inspect(), editorOpen: !!document.querySelector('.md-next-layer'), foundSource: !!src,
        visibleSource: !!src && src.closest<HTMLElement>('.mu-float-wrapper')?.style.opacity === '1' }
}
export async function linkOpenButton() {
    opened.length = 0
    document.querySelector<HTMLElement>('.mu-link-tools .jump')?.click()
    await pause()
    return inspect()
}
export async function linkEditButton() {
    document.querySelector<HTMLElement>('.mu-link-tools .edit')?.click()
    await pause()
    return { ...inspect(), selection: document.getSelection()?.toString() }
}
export async function pasteUrl(url: string) {
    await io.mount('')
    await pause()
    editor().focus()
    editor().editor.scrollPage.firstContentInDescendant().setCursor(0, 0, true)
    const transfer = new DataTransfer()
    transfer.setData('text/plain', url)
    const target = document.querySelector('.md-next-editor .mu-content')!
    target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }))
    for (let attempt = 0; attempt < 30 && !editor().getMarkdown().includes(url); attempt++) await pause()
    return inspect()
}
export async function addBlankParagraph() {
    const muya = editor()
    const state = muya.getState()
    state.splice(1, 0, { name: 'paragraph', text: '' })
    muya.replaceContent(state)
    await pause()
    return inspect()
}
export async function dropPng(readOnly = false) {
    await io.mount('drop target', readOnly)
    await pause()
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVQ4jWNIq3v1nxLMMGrA/9EweDUaBnXDIgwApdHNH2l9XtsAAAAASUVORK5CYII='), c => c.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }))
    const target = document.querySelector<HTMLElement>('.md-next-editor .mu-content')!
    const rect = target.getBoundingClientRect()
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.x + 10, clientY: rect.y + 5 }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.x + 10, clientY: rect.y + 5 }))
    await pause()
    return inspect()
}
export function restoreOpen() { window.open = originalOpen }
