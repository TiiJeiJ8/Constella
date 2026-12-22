import { readonly, ref } from 'vue'

const storageKey = 'constella.ai.assistant.enabled.v1'
function readPreference(): boolean {
    try { return localStorage.getItem(storageKey) !== 'false' }
    catch { return true }
}
const enabled = ref(readPreference())
export const assistantEnabled = readonly(enabled)
export function setAssistantEnabled(value: boolean): void {
    enabled.value = value
    try { localStorage.setItem(storageKey, String(value)) } catch { /* Keep the in-memory choice. */ }
}
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) enabled.value = readPreference()
})
