import { readonly, ref } from 'vue'

export interface PersonalAiTemplate {
    name: string
    task: string
}
export const builtinAiTemplates = Object.freeze([
    {
        name: '提炼要点',
        en: 'Extract key points',
        task: '概括核心结论，把尚未验证的事项单独列出。',
        taskEn: 'Summarize the main conclusions and list unverified items separately.'
    },
    {
        name: '整理提纲',
        en: 'Organize an outline',
        task: '按主题整理层级提纲，保留各分支的关键条件。',
        taskEn: 'Organize a hierarchical outline by topic and preserve key conditions in each branch.'
    },
    {
        name: '对比材料',
        en: 'Compare materials',
        task: '按相同维度列出共识、差异和缺失的证据，不把未提及当作否定。',
        taskEn: 'Compare by common dimensions. List agreements, differences and missing evidence; do not treat omission as negation.'
    },
    {
        name: '提取待办',
        en: 'Extract action items',
        task: '列出未完成事项、负责人和期限。材料未说明的字段标注「未指定」。',
        taskEn: 'List incomplete items, owners and deadlines. Mark fields absent from the materials as “unspecified”.'
    }
])

export interface AiTemplatePersistence {
    scope: string
    storage: Pick<Storage, 'getItem' | 'setItem'>
}
export function createAiTemplateLibrary(enabled = true, persistence?: AiTemplatePersistence) {
    const templates = ref<PersonalAiTemplate[]>([])
    const storageKey = persistence ? 'constella.ai.templates.v1:' + persistence.scope : ''
    if (enabled && persistence) {
        try {
            const saved: unknown = JSON.parse(persistence.storage.getItem(storageKey) || '[]')
            if (Array.isArray(saved)) templates.value = saved.slice(0, 100).flatMap(item =>
                item && typeof item.name === 'string' && item.name.trim() && typeof item.task === 'string' && item.task.trim()
                    ? [{ name: item.name.trim().slice(0, 120), task: item.task.slice(0, 20000) }] : []
            )
        } catch {}
    }
    function replace(next: PersonalAiTemplate[]): boolean {
        try {
            persistence?.storage.setItem(storageKey, JSON.stringify(next.map(({ name, task }) => ({ name, task }))))
            templates.value = next
            return true
        } catch { return false }
    }
    return {
        enabled,
        templates: readonly(templates),
        save(name: string, task: string): boolean {
            if (!enabled || !name.trim() || !task.trim() || name.trim().length > 120 || task.length > 20000 || templates.value.length >= 100) return false
            return replace([...templates.value, { name: name.trim(), task }])
        },
        remove(index: number): boolean {
            if (!enabled) return false
            return replace(templates.value.filter((_, position) => position !== index))
        },
        clear(): void {
            templates.value = []
        }
    }
}
export type AiTemplateLibrary = ReturnType<typeof createAiTemplateLibrary>
const sessionLibraries = new Map<string, AiTemplateLibrary>()
export function getAiSessionTemplates(scope: string | null): AiTemplateLibrary {
    if (!scope) return createAiTemplateLibrary(false)
    let library = sessionLibraries.get(scope)
    if (!library) {
        library = createAiTemplateLibrary()
        sessionLibraries.set(scope, library)
    }
    return library
}
export function getAiPersistentTemplates(scope: string, storage: AiTemplatePersistence['storage']): AiTemplateLibrary {
    const key = 'persistent:' + scope
    let library = sessionLibraries.get(key)
    if (!library) {
        library = createAiTemplateLibrary(true, { scope, storage })
        sessionLibraries.set(key, library)
    }
    return library
}
export function clearAiSessionTemplates(): void {
    for (const library of sessionLibraries.values()) library.clear()
    sessionLibraries.clear()
}
if (typeof window !== 'undefined') window.addEventListener('auth-cleared', clearAiSessionTemplates)
