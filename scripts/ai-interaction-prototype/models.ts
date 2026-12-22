import { reactive } from 'vue'

export type PrototypeModelStatus =
    | 'untested'
    | 'passed'
    | 'catalog-missing'
    | 'failed'
export interface PrototypeModel {
    id: string
    name: string
    family: string
    enabled: boolean
    status: PrototypeModelStatus
    manual?: boolean
    parameters?: {
        maxTokens: number
        temperature: number
        contextLimit: string
    }
}
export interface PrototypeProvider {
    id: string
    name: string
    mark: string
    baseUrl: string
    connected: boolean
    catalogState: 'ready' | 'offline' | 'unauthorized'
    models: PrototypeModel[]
}

const model = (
    id: string,
    name: string,
    family: string,
    enabled = false,
    status: PrototypeModelStatus = 'untested'
): PrototypeModel => ({ id, name, family, enabled, status })
export const providerDemo = reactive({
    selected: 'magpie',
    defaultModel: 'magpie/gpt-5.1',
    providers: [
        {
            id: 'magpie',
            name: 'Magpie',
            mark: 'M',
            baseUrl: 'http://127.0.0.1:3425/v1',
            connected: true,
            catalogState: 'ready',
            models: [
                model('gpt-5.1', 'GPT-5.1', 'OpenAI', true),
                model(
                    'claude-sonnet-4-5',
                    'Claude Sonnet 4.5',
                    'Anthropic',
                    true
                ),
                model('gemini-3-pro', 'Gemini 3 Pro', 'Google'),
                model('deepseek-v3.2', 'DeepSeek V3.2', 'DeepSeek', true),
                model('qwen3-max', 'Qwen3 Max', 'Alibaba'),
                model('glm-4.6', 'GLM 4.6', 'Zhipu'),
                model(
                    'private-deployment',
                    '我的专属部署',
                    '自定义',
                    false,
                    'catalog-missing'
                ),
                model(
                    'example-restricted',
                    '权限受限示例',
                    '自定义',
                    false,
                    'failed'
                )
            ]
        },
        {
            id: 'openai',
            name: 'OpenAI',
            mark: 'O',
            baseUrl: 'https://api.openai.com/v1',
            connected: true,
            catalogState: 'ready',
            models: [
                model('gpt-5.1', 'GPT-5.1', 'OpenAI'),
                model('gpt-5-mini', 'GPT-5 mini', 'OpenAI')
            ]
        },
        {
            id: 'deepseek',
            name: 'DeepSeek',
            mark: 'D',
            baseUrl: 'https://api.deepseek.com',
            connected: true,
            catalogState: 'ready',
            models: [
                model('deepseek-chat', 'DeepSeek Chat', 'DeepSeek'),
                model('deepseek-reasoner', 'DeepSeek Reasoner', 'DeepSeek')
            ]
        },
        {
            id: 'bailian',
            name: '阿里云百炼',
            mark: 'Q',
            baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            connected: false,
            catalogState: 'ready',
            models: [model('qwen3-max', 'Qwen3 Max', 'Alibaba')]
        }
    ] as PrototypeProvider[]
})

export function selectableModels() {
    return providerDemo.providers.flatMap((provider) =>
        provider.models
            .filter((item) => item.enabled)
            .map((item) => ({
                ...item,
                key: provider.id + '/' + item.id,
                provider: provider.name,
                blocked:
                    !provider.connected ||
                    provider.catalogState === 'unauthorized'
            }))
    )
}

export const statusLabels: Record<PrototypeModelStatus, string> = {
    untested: '未验证',
    passed: '测试通过',
    'catalog-missing': '目录未列出',
    failed: '验证失败'
}
