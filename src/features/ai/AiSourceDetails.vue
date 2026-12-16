<template>
    <details v-if="provenance" class="ai-source-details">
        <summary>
            {{ copy('查看生成来源', 'View generation sources') }} · {{ provenance.sources.length }}
        </summary>
        <p>
            {{ copy('由 AI 起草', 'Drafted with AI')
            }}<span v-if="provenance.edited">
                · {{ copy('采纳后已编辑', 'Edited after adoption') }}</span
            >
        </p>
        <ol>
            <li v-for="(source, index) in provenance.sources" :key="index">
                <template v-if="findSource(source.nodeId)">
                    <button type="button" @click="emit('locate', source.nodeId)">
                        {{ sourceTitle(source.nodeId, index) }}
                    </button>
                    <span>
                        ·
                        {{
                            source.scope === 'selection'
                                ? copy('选段', 'Selection')
                                : source.scope === 'image'
                                  ? copy('图片', 'Image')
                                  : copy('整篇', 'Whole source')
                        }}</span
                    >
                    <span v-if="source.viaSummary">
                        · {{ copy('经分批摘要', 'Summarized in batches') }}</span
                    >
                </template>
                <span v-else
                    >{{ copy('来源 ', 'Source ') + (index + 1) }} ·
                    {{ copy('已不可用', 'Unavailable') }}</span
                >
            </li>
        </ol>
        <p>
            {{
                copy(
                    '定位打开当前内容，不代表生成时的版本。',
                    'Locating opens the current content, which may differ from the generation source.',
                )
            }}
        </p>
    </details>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { readAiProvenance } from './adoption'
const props = defineProps<{
    value: unknown
    nodes: { id: string; content?: { data?: string } }[]
}>()
const emit = defineEmits<{ locate: [nodeId: string] }>()
const { locale } = useI18n()
const copy = (chinese: string, english: string) => (locale.value === 'zh-CN' ? chinese : english)
const provenance = computed(() => readAiProvenance(props.value))
const findSource = (id: string) => props.nodes.find((node) => node.id === id)
function sourceTitle(id: string, index: number): string {
    return (
        findSource(id)?.content?.data?.trim().split('\n')[0]?.slice(0, 70) ||
        copy('来源 ', 'Source ') + (index + 1)
    )
}
</script>

<style scoped>
.ai-source-details {
    margin-top: 16px;
    line-height: 1.6;
    overflow-wrap: anywhere;
}
.ai-source-details summary {
    cursor: pointer;
    font-weight: 600;
}
.ai-source-details ol {
    padding-left: 20px;
}
.ai-source-details button {
    border: 0;
    padding: 0;
    color: var(--color-primary);
    background: transparent;
    cursor: pointer;
    text-align: left;
}
.ai-source-details p {
    color: var(--text-secondary);
    font-size: 12px;
}
</style>
