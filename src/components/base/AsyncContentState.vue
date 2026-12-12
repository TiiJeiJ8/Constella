<template>
    <div class="async-content-state" :role="error ? 'alert' : 'status'">
        <p>{{ error ? (english ? 'Unable to load this content.' : '内容未能加载。') : (english ? 'Loading…' : '正在加载…') }}</p>
        <button v-if="error" type="button" @click="$emit('retry')">{{ english ? 'Retry' : '重试' }}</button>
        <button v-if="error && back" type="button" @click="$emit('back')">{{ english ? 'Return home' : '返回首页' }}</button>
    </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
defineProps<{ error?: unknown; back?: boolean }>()
defineEmits(['retry', 'back'])
const { locale } = useI18n()
const english = computed(() => locale.value === 'en-US')
</script>
<style scoped>
.async-content-state {
    display: grid;
    place-content: center;
    gap: 12px;
    min-height: 120px;
    color: var(--text-primary);
    background: var(--bg-primary);
    text-align: center;
}
.async-content-state button {
    padding: 8px 16px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    color: inherit;
    background: var(--bg-secondary);
}
</style>
