import type { AiDesktopTarget } from '../../types/aiDesktop'
import type { GenerationModel } from './request'

export interface AiCatalogModel {
    id: string
    name: string
    structuredOutput: GenerationModel['structuredOutput']
    capabilityBasis: string
    contextLimit?: number
    maxOutputTokens?: number
}
export interface AiCatalogPage {
    models: AiCatalogModel[]
    next?: { page?: number; after?: string }
    total?: number
}
const record = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
const positive = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
const label = (value: unknown): string | undefined =>
    typeof value === 'string' ? value.trim().slice(0, 256) || undefined : undefined

export function parseAiCatalogPage(
    data: unknown,
    target: AiDesktopTarget,
    page = 1,
    received = 0
): AiCatalogPage {
    const response = record(data)
    if (response.error || response.success === false || response.code) throw Error('upstream-error')
    const output = record(response.output)
    const entries = target.catalog === 'bailian' ? output.models : response.data
    if (!Array.isArray(entries)) throw Error('upstream-error')
    const models = entries.map((value) => {
        const item = record(value)
        const id = target.catalog === 'bailian' ? item.model : item.id
        if (typeof id !== 'string' || !id.trim() || id.length > 256 || /[\x00-\x1f]/.test(id))
            throw Error('upstream-error')
        const limits = target.catalog === 'bailian' ? record(item.model_info) : item
        const formats = Array.isArray(item.supported_response_formats)
            ? item.supported_response_formats
            : []
        const structuredOutput = formats.includes('json_schema')
            ? ('schema' as const)
            : formats.includes('json_object')
              ? ('json' as const)
              : ('prompt' as const)
        const contextLimit = positive(limits.context_window) ?? positive(limits.context_length)
        const maxOutputTokens = positive(limits.max_output_tokens)
        return {
            id,
            name: label(item.magpie_label) ?? label(item.name) ?? label(item.display_name) ?? id,
            structuredOutput,
            capabilityBasis: structuredOutput === 'prompt' ? 'unknown' : 'catalog-declaration',
            ...(contextLimit ? { contextLimit } : {}),
            ...(maxOutputTokens ? { maxOutputTokens } : {})
        }
    })
    if (new Set(models.map((model) => model.id)).size !== models.length)
        throw Error('upstream-error')
    if (target.catalog === 'bailian') {
        const total = output.total
        if (
            typeof total !== 'number' ||
            !Number.isSafeInteger(total) ||
            total < 0 ||
            total > 100_000 ||
            (output.page_no !== undefined && output.page_no !== page) ||
            received + models.length > total
        )
            throw Error('upstream-error')
        const more = received + models.length < total
        if (more && models.length === 0) throw Error('upstream-error')
        return { models, total, ...(more ? { next: { page: page + 1 } } : {}) }
    }
    if (response.has_more !== undefined && typeof response.has_more !== 'boolean')
        throw Error('upstream-error')
    const total = response.total ?? response.total_count
    if (
        total !== undefined &&
        (typeof total !== 'number' ||
            !Number.isSafeInteger(total) ||
            total < 0 ||
            total > 100_000 ||
            received + models.length > total ||
            (response.total !== undefined &&
                response.total_count !== undefined &&
                response.total !== response.total_count))
    )
        throw Error('upstream-error')
    if (response.has_more === true) {
        const after = response.last_id ?? models[models.length - 1]?.id
        if (typeof after !== 'string' || !after || !models.length) throw Error('upstream-error')
        if (typeof total === 'number' && received + models.length >= total)
            throw Error('upstream-error')
        return { models, next: { after }, ...(typeof total === 'number' ? { total } : {}) }
    }
    if (typeof total === 'number' && received + models.length !== total)
        throw Error('upstream-error')
    if (!received && !models.length && total !== 0 && response.has_more !== false)
        throw Error('upstream-error')
    return { models, ...(typeof total === 'number' ? { total } : {}) }
}
