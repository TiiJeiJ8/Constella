import { ref, onMounted, onUnmounted } from 'vue'
import * as Y from 'yjs'

export interface ChatMessage {
    id: string
    userId: string
    userName: string
    userColor: string
    content: string
    timestamp: number
    isOwn?: boolean
}

interface UseYjsChatOptions {
    getDoc: () => Y.Doc | null
    userName: string
    userId: string
    isLive?: () => boolean
    onNewMessage?: (message: ChatMessage) => void
}

export function useYjsChat(options: UseYjsChatOptions) {
    const { getDoc, userName, userId } = options
    
    const messages = ref<ChatMessage[]>([])
    const unreadCount = ref(0)
    let messagesArray: Y.Array<Y.Map<unknown>> | null = null
    let doc: Y.Doc | null = null
    let observer: ((event: Y.YArrayEvent<Y.Map<unknown>>) => void) | null = null
    const seenMessageIds = new Set<string>()
    const sendOrigin = Symbol('room-chat-send')
    
    function initialize() {
        const nextDoc = getDoc()
        if (messagesArray && doc === nextDoc) {
            syncFromYjs()
            return
        }
        destroy()
        doc = nextDoc
        if (!doc) {
            console.warn('[useYjsChat] Document not available')
            return
        }
        
        messagesArray = doc.getArray('_chat_messages')
        
        observer = (event) => {
            syncFromYjs()
            const { local, origin } = event.transaction
            // Sync and document restoration fill chat history. Only a live remote
            // insert or a deliberate local send can raise a bubble.
            const shouldNotify = origin === sendOrigin || (!local && options.isLive?.())
            for (const { insert } of event.changes.delta) {
                if (!Array.isArray(insert)) continue
                for (const item of insert) {
                    if (!(item instanceof Y.Map)) continue
                    const message = readMessage(item)
                    if (!message.id || seenMessageIds.has(message.id)) continue
                    seenMessageIds.add(message.id)
                    if (shouldNotify) options.onNewMessage?.(message)
                }
            }
        }
        messagesArray.observe(observer)
        
        syncFromYjs()
        for (const message of messages.value) seenMessageIds.add(message.id)
    }
    
    function syncFromYjs() {
        if (!messagesArray) return
        
        messages.value = messagesArray.toArray().filter((item) => item instanceof Y.Map).map(readMessage)
        
        // 计算未读消息数（不是自己的消息）
        const lastReadTimestamp = Number(localStorage.getItem('lastChatRead') || 0)
        unreadCount.value = messages.value.filter(
            m => !m.isOwn && m.timestamp > lastReadTimestamp
        ).length
    }

    function readMessage(item: Y.Map<unknown>): ChatMessage {
        const data = item.toJSON() as ChatMessage
        return { ...data, isOwn: data.userId === userId }
    }
    
    function sendMessage(content: string) {
        const array = messagesArray
        if (!doc || !array || !content.trim()) return
        
        const message = {
            id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            userId,
            userName,
            userColor: getRandomColor(userId),
            content: content.trim(),
            timestamp: Date.now()
        }
        
        const ymap = new Y.Map<unknown>()
        Object.entries(message).forEach(([key, value]) => {
            ymap.set(key, value)
        })
        doc.transact(() => array.push([ymap]), sendOrigin)
    }
    
    function deleteMessage(messageId: string) {
        if (!messagesArray) return
        const index = messagesArray.toArray().findIndex(item => item instanceof Y.Map && item.get('id') === messageId)
        if (index !== -1) {
            messagesArray.delete(index, 1)
        }
    }
    
    function markAsRead() {
        localStorage.setItem('lastChatRead', String(Date.now()))
        unreadCount.value = 0
    }
    
    function destroy() {
        if (messagesArray && observer) {
            messagesArray.unobserve(observer)
        }
        observer = null
        messagesArray = null
        doc = null
        seenMessageIds.clear()
    }
    
    onMounted(initialize)
    onUnmounted(destroy)
    
    return {
        messages,
        unreadCount,
        sendMessage,
        deleteMessage,
        markAsRead,
        initialize,
        destroy
    }
}

// 根据用户ID生成稳定的颜色
function getRandomColor(userId: string): string {
    const colors = [
        '#667eea', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6',
        '#ec4899', '#06b6d4', '#f97316', '#14b8a6', '#6366f1'
    ]
    let hash = 0
    for (let i = 0; i < userId.length; i++) {
        hash = userId.charCodeAt(i) + ((hash << 5) - hash)
    }
    return colors[Math.abs(hash) % colors.length]!
}
