<template>
    <aside
        v-if="assistantEnabled && notices.length"
        class="ai-task-notices"
        :aria-label="copy('AI 后台任务', 'AI background tasks')"
    >
        <div v-for="notice in notices" :key="notice.taskId" class="ai-task-notice" role="status">
            <span>{{
                notice.state === 'complete'
                    ? copy('AI 草稿已完成', 'AI draft complete')
                    : copy('AI 任务已停止，请返回查看', 'AI task stopped. Return to review.')
            }}</span>
            <button type="button" @click="open(notice.roomId, notice.taskId)">
                {{ copy('返回房间', 'Return to room') }}
            </button>
            <button
                type="button"
                :aria-label="copy('关闭通知', 'Dismiss notification')"
                @click="aiRoomTasks.dismiss(notice.taskId)"
            >
                ×
            </button>
        </div>
    </aside>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { aiRoomTasks } from './roomTasksRuntime'
import { assistantEnabled } from './preferences'
const emit = defineEmits<{ open: [roomId: string, taskId: string] }>()
const { locale } = useI18n()
const copy = (chinese: string, english: string) => (locale.value === 'zh-CN' ? chinese : english)
const notices = computed(() => aiRoomTasks.notices.value)
async function open(roomId: string, taskId: string): Promise<void> {
    if (!(await aiRoomTasks.verify(roomId))) return
    aiRoomTasks.dismiss(taskId)
    aiRoomTasks.requestOpen(roomId, taskId)
    emit('open', roomId, taskId)
}
</script>
<style scoped>
.ai-task-notices {
    position: fixed;
    bottom: 36px;
    right: 20px;
    z-index: 3000;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: min(420px, calc(100vw - 40px));
}
.ai-task-notice {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--bg-primary);
    color: var(--text-primary);
    box-shadow: 0 4px 24px #0002;
    font-size: 13px;
}
.ai-task-notice button {
    border: 0;
    background: transparent;
    color: var(--color-primary);
    cursor: pointer;
    white-space: nowrap;
}
</style>
