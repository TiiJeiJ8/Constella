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

export function createAiTemplateLibrary(enabled = true) {
    const templates = ref<PersonalAiTemplate[]>([])
    return {
        enabled,
        templates: readonly(templates),
        save(name: string, task: string): boolean {
            if (!enabled || !name.trim() || !task.trim()) return false
            templates.value = [...templates.value, { name: name.trim(), task }]
            return true
        },
        remove(index: number): void {
            templates.value = templates.value.filter((_, position) => position !== index)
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
export function clearAiSessionTemplates(): void {
    for (const library of sessionLibraries.values()) library.clear()
    sessionLibraries.clear()
}
if (typeof window !== 'undefined') window.addEventListener('auth-cleared', clearAiSessionTemplates)
