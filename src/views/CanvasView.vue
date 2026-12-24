<template>
    <div class="canvas-view" :data-room-id="roomId">
        <LocalCollaborationConflictDialog
            :conflict="localConflict"
            @cancel="decideLocalConflict('cancel')"
            @discard="decideLocalConflict('discard')"
            @export="exportLocalConflict"
        />

        <div v-if="isRoomLoading" class="canvas-state">
            <div class="canvas-state-card">
                <div class="canvas-state-title">{{ t('canvas.loading') }}</div>
            </div>
        </div>

        <div v-else-if="roomLoadError" class="canvas-state">
            <div class="canvas-state-card">
                <div class="canvas-state-title">{{ roomLoadError }}</div>
                <div class="canvas-state-actions">
                    <button class="canvas-state-btn secondary" @click="handleExit">
                        {{ t('common.close') }}
                    </button>
                    <button class="canvas-state-btn" @click="retryRoomLoad">
                        {{ t('common.retry') }}
                    </button>
                </div>
            </div>
        </div>

        <CanvasTopBar
            v-if="isRoomReady"
            :room-id="props.roomId"
            :tutorial="isTutorial"
            :room-name="roomName"
            :room-role="roomRole"
            :is-syncing="isSyncing"
            :is-offline="isOffline"
            :online-count="currentUsers.length"
            :current-users="currentUsers"
            :show-presence="appPreferences.showPresence"
            :can-edit-canvas="canEditCanvas"
            :can-manage-snapshots="canManageSnapshots"
            :can-manage-room="roomCapabilities.can_manage_room"
            :workspace-mode="workspaceMode"
            @exit="handleExit"
            @export="handleExport"
            @import="handleImport"
            @create-snapshot="handleTopBarSnapshot"
            @members-click="isMembersPanelOpen = true"
            @room-settings-click="isRoomSettingsPanelOpen = true"
            @workspace-mode-change="handleWorkspaceModeChange"
            style="margin-top: 10px"
        />

        <Toolbox
            v-if="isRoomReady"
            :mode="workspaceMode"
            :suggested-tool="tutorialHint?.tool"
            :active-tool="workspaceMode === 'canvas' ? activeTool : mindmapTool"
            :relation-kind="mindmapRelationKind"
            :can-edit="canEditCanvas"
            :can-undo="canEditCanvas && canUndo"
            :can-redo="canEditCanvas && canRedo"
            :shortcuts="userShortcuts"
            @tool-change="handleToolboxToolChange"
            @relation-kind-change="handleMindmapRelationKindChange"
            @undo="handleUndo"
            @redo="handleRedo"
            style="user-select: none"
        />

        <div v-if="isRoomReady && tutorialHint && !editingNode && !editingCustomNode" class="tutorial-hint">
            <AssistantFace />
            <span role="status">{{ tutorialHint.text }}</span>
            <button type="button" @click="handleExit">{{ t('canvas.tutorial.exit') }}</button>
        </div>

        <div
            v-if="isRoomReady"
            class="canvas-area"
            ref="canvasAreaRef"
            @mouseleave="handleCanvasAreaLeave"
            @dragover="handleWorkspaceDragOver"
            @drop.prevent="workspaceMode === 'canvas' && handleCanvasDrop($event)"
        >
            <Transition name="canvas-mode" mode="out-in">
                <div :key="workspaceMode" class="canvas-mode-surface">
                    <template v-if="workspaceMode === 'canvas'">
                        <CanvasStage
                            ref="canvasStageRef"
                            :initial-viewport="{
                                x: stagePosition.x,
                                y: stagePosition.y,
                                scale: stageScale
                            }"
                            :active-tool="activeTool"
                            :show-ai-actions="!isTutorial"
                            :grid-size="20"
                            :grid-color="isDark ? '#333333' : '#e0e0e0'"
                            :background-color="isDark ? '#1a1a1a' : '#ffffff'"
                            :default-edge-color="
                                isDark ? DARK_CANVAS_EDGE_COLOR : DEFAULT_CANVAS_EDGE_COLOR
                            "
                            :image-node-background-color="isDark ? '#24272b' : '#f3f5f8'"
                            :image-node-border-color="isDark ? '#3e4248' : '#e0e0e0'"
                            :yjs-nodes="canvasNodes"
                            :yjs-edges="canvasEdges"
                            :remote-cursors="canvasCollaborators"
                            :show-remote-cursors="appPreferences.showCursors"
                            :is-editor-open="
                                (!!editingNode && !editorAiSuspended) ||
                                !!editingCustomNode ||
                                !!activeImage ||
                                isEdgeLabelDialogOpen
                            "
                            :is-read-only="!canEditCanvas"
                            :hover-preview-enabled="
                                workspaceMode === 'canvas' && hoverPreviewAllowed
                            "
                            @zoom-change="handleZoomChange"
                            @position-change="handlePositionChange"
                            @node-select="handleNodeSelect"
                            @node-update="handleNodeUpdate"
                            @node-delete="handleNodeDelete"
                            @node-create="handleNodeCreate"
                            @node-dblclick="handleNodeDblClick"
                            @ai-generate="handleCanvasAiRequest"
                            @nodes-copy="handleNodesCopy"
                            @nodes-duplicate="handleNodesDuplicate"
                            @objects-copy="handleObjectsCopy"
                            @objects-duplicate="handleObjectsDuplicate"
                            @objects-delete="handleObjectsDelete"
                            @canvas-paste="handleCanvasPaste"
                            @edge-select="handleEdgeSelect"
                            @edge-create="handleEdgeCreate"
                            @edge-delete="handleEdgeDelete"
                            @edge-dblclick="handleEdgeDblClick"
                            @cursor-move="handleCursorMove"
                            @cursor-leave="handleCursorLeave"
                            @undo="handleUndo"
                            @redo="handleRedo"
                            @stage-transform="handleStageTransform"
                            @render-stats="handleRenderStats"
                            @hover-preview-change="handleHoverPreviewChange($event, 'canvas')"
                        />

                        <div class="canvas-content-layer">
                            <NodeContentOverlay
                                v-for="(node, overlayOrder) in visibleOverlayNodes"
                                :key="`content-${node.id}`"
                                :node-id="node.id"
                                :content="node.content"
                                :x="node.x"
                                :y="node.y"
                                :width="node.width"
                                :height="node.height"
                                :z-index="node.zIndex || 0"
                                :rotation="node.rotation || 0"
                                :render-order="overlayOrder"
                                :fill="node.rectConfig.fill"
                                :stroke="node.rectConfig.stroke"
                                :corner-radius="node.rectConfig.cornerRadius"
                                :shape="node.shape"
                                :occluding-nodes="overlayOcclusionIndex.get(node.id) || []"
                                :stage-scale="stageScale"
                                :stage-position="stagePosition"
                                :markdown-lod-scale-threshold="markdownLodScaleThreshold"
                            />
                        </div>

                        <PerformancePanel
                            v-if="isDevPerformancePanelVisible"
                            :total-nodes="canvasNodes.length"
                            :visible-nodes="visibleNodeCount"
                            :visible-edges="visibleEdgeCount"
                            :syncs-per-second="syncsPerSecond"
                            :frame-cost-ms="frameCostMs"
                            :fps="fps"
                            :long-frame-count="longFrameCount"
                            :long-frame-threshold-ms="longFrameThresholdMs"
                        />
                    </template>

                    <MindmapCanvas
                        v-else
                        ref="mindmapCanvasRef"
                        :nodes="mindmapGraphNodes"
                        :links="mindmapGraphLinks"
                        :active-tool="mindmapTool"
                        :show-ai-actions="!isTutorial"
                        :relation-kind="mindmapRelationKind"
                        :view-settings="mindmapSettings"
                        :remote-users="appPreferences.showCursors ? remoteCursors : []"
                        :read-only="!canEditCanvas"
                        :is-editor-open="
                            (!!editingNode && !editorAiSuspended) ||
                            !!editingCustomNode ||
                            !!activeImage ||
                            isEdgeLabelDialogOpen
                        "
                        :hover-preview-enabled="workspaceMode === 'mindmap' && hoverPreviewAllowed"
                        @tool-change="handleMindmapToolChange"
                        @relation-kind-change="handleMindmapRelationKindChange"
                        @select="handleMindmapSelect"
                        @open-node="handleNodeDblClick"
                        @ai-generate="handleCanvasAiRequest"
                        @add-root="handleMindmapAddRoot"
                        @add-child="handleMindmapAddChild"
                        @create-relation="handleMindmapCreateRelation"
                        @delete-nodes="handleMindmapDeleteNodes"
                        @asset-drop="handleMindmapAssetDrop"
                        @viewport-change="handleMindmapViewportChange"
                        @hovered-node-change="handleMindmapHoveredNodeChange"
                        @hover-preview-change="handleHoverPreviewChange($event, 'mindmap')"
                    />
                </div>
            </Transition>

            <Transition name="hover-preview">
                <NodeHoverPreview
                    v-if="hoverPreviewNode && hoverPreviewBounds && hoverPreviewAllowed"
                    :key="`${props.roomId}:${workspaceMode}:${hoverPreviewNode.id}:${isPanelCollapsed}`"
                    :content="hoverPreviewNode.content"
                    :room-id="props.roomId"
                    :bounds="hoverPreviewBounds"
                    :viewport="canvasAreaSize"
                    :avoid-rects="hoverPreviewAvoidRects"
                    :plugin-label="hoverPreviewPluginLabel"
                    :dark="isDark"
                    @card-enter="handleHoverPreviewCardEnter"
                    @card-leave="handleHoverPreviewCardLeave"
                    @dismiss="handleHoverPreviewDismiss"
                />
            </Transition>
        </div>

        <LazyNodeEditor
            kind="markdown"
            v-if="isRoomReady && editingNode && editingNode.content?.kind === 'markdown'"
            :node-id="editingNode.id"
            :content="editingNode.content"
            :all-nodes="canvasNodes"
            :read-only="!canEditCanvas"
            :spell-check="appPreferences.spellCheck"
            :show-remote-cursors="appPreferences.showCursors"
            :can-upload-assets="canUploadAssets"
            :upload-asset="uploadMarkdownAsset"
            :ai-enabled="canUseAi"
            :suspended="editorAiSuspended"
            @ai-request="handleEditorAiRequest"
            @update="handleContentUpdate"
            @selection-change="handleTextSelectionChange"
            @jump-to-node="handleJumpToNode"
            @close="handleCloseEditor"
        >
        </LazyNodeEditor>

        <LazyNodeEditor
            kind="text"
            v-else-if="isRoomReady && editingNode && editingNode.content?.kind === 'text'"
            :node-id="editingNode.id"
            :content="editingNode.content"
            :read-only="!canEditCanvas"
            :spell-check="appPreferences.spellCheck"
            :show-remote-cursors="appPreferences.showCursors"
            :ai-enabled="canUseAi"
            :suspended="editorAiSuspended"
            @ai-request="handleEditorAiRequest"
            @update="handleContentUpdate"
            @selection-change="handleTextSelectionChange"
            @close="handleCloseEditor"
        >
        </LazyNodeEditor>

        <component
            v-if="isRoomReady && editingCustomNode && editingCustomPlugin?.editor"
            :is="editingCustomPlugin.editor"
            :key="editingCustomNode.id"
            :node-id="editingCustomNode.id"
            :content="editingCustomNode.content"
            :read-only="!canEditCanvas"
            @update="handleCustomEditorUpdate"
            @close="editingCustomNodeId = null"
        />

        <MembersPanel
            v-if="isRoomReady && !isTutorial"
            v-model="isMembersPanelOpen"
            @update:modelValue="handleHoverBlockingPanelChange"
            :room-id="roomId"
            :current-users="currentUsers"
            :room-role="roomRole"
            :can-manage-members="roomCapabilities.can_manage_members"
            :can-edit-canvas="canEditCanvas"
            :can-manage-snapshots="canManageSnapshots"
            :show-presence="appPreferences.showPresence"
        />

        <RoomSettingsPanel
            v-if="isRoomReady && !isTutorial"
            v-model="isRoomSettingsPanelOpen"
            @update:modelValue="handleHoverBlockingPanelChange"
            :room-id="roomId"
            :can-manage-room="roomCapabilities.can_manage_room"
            :can-manage-security="roomRole === 'owner'"
            @updated="handleRoomSettingsUpdated"
        />

        <InputDialog
            v-if="isRoomReady"
            v-model="isEdgeLabelDialogOpen"
            @update:modelValue="handleHoverBlockingPanelChange"
            :title="t('canvas.edge.labelTitle')"
            :placeholder="t('canvas.edge.labelPlaceholder')"
            :default-value="editingEdgeLabel"
            @confirm="handleEdgeLabelConfirm"
        />

        <RightPanel
            v-if="isRoomReady"
            :active-panel="activePanel"
            :workspace-mode="workspaceMode"
            :is-collapsed="isPanelCollapsed"
            :room-id="roomId"
            :can-edit-canvas="canEditCanvas"
            :edge-default-color="isDark ? DARK_CANVAS_EDGE_COLOR : DEFAULT_CANVAS_EDGE_COLOR"
            :can-upload-assets="canUploadAssets"
            :can-manage-snapshots="canManageSnapshots"
            :selected-nodes="selectedNodes"
            :selected-edges="selectedEdges"
            :all-nodes="canvasNodes"
            :all-edges="canvasEdges"
            :assets="roomAssets"
            :snapshots="roomSnapshots"
            :snapshot-busy="isSnapshotBusy"
            :snapshots-loading="snapshotsLoading"
            :snapshots-error="snapshotsError"
            :mindmap-settings="mindmapSettings"
            @panel-change="handlePanelChange"
            @toggle-collapse="togglePanel"
            @node-kind-change="handleNodeKindChange"
            @node-property-change="handleNodePropertyChange"
            @node-display-mode-change="handleNodeDisplayModeChange"
            @node-content-metadata-change="handleNodeContentMetadataChange"
            @node-select="handleNodeSelectFromPanel"
            @node-zindex-change="handleNodeZIndexChange"
            @edge-property-change="handleEdgePropertyChange"
            @edge-select="handleEdgeSelectFromPanel"
            @edge-delete="handleEdgeDelete"
            @asset-upload="handleAssetUpload"
            @asset-delete="handleAssetDelete"
            @asset-insert="handleAssetInsert"
            @snapshot-create="handleSnapshotCreate"
            @snapshot-restore="handleSnapshotRestore"
            @snapshot-delete="handleSnapshotDelete"
            @snapshot-retry="loadSnapshots"
            @mindmap-setting-change="handleMindmapSettingChange($event.key, $event.value)"
            @mindmap-settings-reset="resetMindmapSettings"
        >
        </RightPanel>

        <Transition name="assistant-enabled" appear>
        <div
            v-if="isRoomReady && assistantEnabled && !isTutorial"
            class="assistant-enabled-layer"
            :class="{ 'is-editor-layer': editingNode && !editorAiSuspended }"
        >
            <button
                class="canvas-assistant-orb"
                :class="{ 'editor-entry': !!editingNode && !editorAiSuspended }"
                type="button"
                :aria-label="locale === 'zh-CN' ? '打开助手' : 'Open assistant'"
                aria-controls="canvas-assistant"
                :aria-expanded="assistantOpen"
                :data-surface-open="assistantOpen ? '' : undefined"
                @click="showAiPanel"
            >
                <AssistantFace :busy="assistantBusy" />
                <span v-if="assistantBusy" class="assistant-busy-dot" />
            </button>
            <SurfaceTransition
                :open="assistantOpen"
                origin=".canvas-assistant-orb"
                name="assistant"
                symbol=".assistant-face"
                destination=".ai-workspace-heading .assistant-face"
                @toggle="assistantOpen = !assistantOpen"
            >
                <aside
                    v-show="assistantOpen"
                    id="canvas-assistant"
                    class="canvas-assistant"
                    :class="{ 'editor-companion': editorAiVisible }"
                    role="region"
                    aria-label="AI 助手"
                    :aria-hidden="!assistantOpen"
                    tabindex="-1"
                    @keydown.esc.stop="handleAssistantEscape"
                >
                    <AiWorkspacePane
                        :workspace="aiWorkspace"
                        :can-generate="canUseAi"
                        :selected-node-ids="selectedNodeIdList"
                        :can-return-to-editor="!!editingNode"
                        @return-to-editor="returnToAiEditor"
                        @close="closeEditorAi"
                        @edit-source="editAiSource"
                        @locate-source="locateAiSource"
                        @open-settings="openAiSettings"
                        @locate-result="locateAiSource"
                    />
                </aside>
            </SurfaceTransition>
        </div>
        </Transition>

        <StatusBar
            v-if="isRoomReady"
            :show-chat="!isTutorial"
            :zoom="workspaceMode === 'canvas' ? zoom : mindmapZoom"
            :position="workspaceMode === 'canvas' ? position : mindmapPosition"
            :selected-count="selectedCount"
            :unread-count="unreadCount"
            :chat-open="isChatPanelOpen"
            @zoom-in="handleStatusZoom(1.18)"
            @zoom-out="handleStatusZoom(1 / 1.18)"
            @fit-view="handleStatusFitView"
            @toggle-chat="isChatPanelOpen = !isChatPanelOpen"
        />

        <ChatPanel
            v-if="isRoomReady && !isTutorial"
            v-model="isChatPanelOpen"
            :messages="chatMessages"
            @send="handleSendMessage"
        />

        <ChatBubbleContainer v-if="isRoomReady && !isTutorial" ref="bubbleContainerRef" />
        <ImageViewer
            v-if="activeImage"
            :room-id="roomId"
            :asset="activeImage"
            @close="activeImage = null"
        />
    </div>
</template>

<script setup lang="ts">
import {
    computed,
    defineAsyncComponent,
    inject,
    nextTick,
    onBeforeUnmount,
    onMounted,
    onUnmounted,
    ref,
    watch
} from 'vue'
import * as Y from 'yjs'
import { useI18n } from 'vue-i18n'
import { pluginCatalogVersion, pluginRegistry } from '@/plugins'
import { useCanvasAssets, withCurrentImageAsset } from '@/composables/useCanvasAssets'
import { useCanvasImportExport } from '@/composables/useCanvasImportExport'
import { useCanvasPerformance } from '@/composables/useCanvasPerformance'
import { useCanvasRoom } from '@/composables/useCanvasRoom'
import { useCanvasSelection } from '@/composables/useCanvasSelection'
import { useCanvasShortcuts } from '@/composables/useCanvasShortcuts'
import { createTutorialNode, getTutorialStep } from '@/components/canvas/tutorial'
import { useToast } from '@/utils/useToast'
import CanvasTopBar from '@/components/canvas/CanvasTopBar.vue'
import Toolbox from '@/components/canvas/Toolbox.vue'
import RightPanel from '@/components/canvas/RightPanel.vue'
import SurfaceTransition from '@/components/base/SurfaceTransition.vue'
import AssistantFace from '@/features/ai/AssistantFace.vue'
import '@/features/ai/AiAssistantSurface.css'
import StatusBar from '@/components/canvas/StatusBar.vue'
import { isOutsideRoomChatPointer } from '@/components/canvas/chatPanelAutoCollapse'
import CanvasStage from '@/components/canvas/CanvasStage.vue'
import LocalCollaborationConflictDialog from '@/components/canvas/LocalCollaborationConflictDialog.vue'
import ImageViewer, {
    resolveImageViewerAsset,
    type ImageViewerAsset
} from '@/components/canvas/ImageViewer.vue'
import NodeContentOverlay from '@/components/canvas/NodeContentOverlay.vue'
import NodeHoverPreview from '@/components/canvas/NodeHoverPreview.vue'
import PerformancePanel from '@/components/canvas/PerformancePanel.vue'
import MembersPanel from '@/components/canvas/MembersPanel.vue'
import RoomSettingsPanel from '@/components/canvas/RoomSettingsPanel.vue'
import InputDialog from '@/components/base/InputDialog.vue'
import ChatPanel from '@/components/canvas/ChatPanel.vue'
import ChatBubbleContainer from '@/components/canvas/ChatBubbleContainer.vue'
import { scheduleMarkdownEditorWarmup } from '@/utils/markdownEditorWarmup'
import {
    getSelectionObjects,
    remapSelectionEdges,
    type CanvasObjectSelection
} from '@/utils/canvasClipboard'
import { buildNodeOcclusionIndex } from '@/utils/nodeOcclusionMask'
import {
    findMindmapCanvasPosition,
    getCanvasWorldCenter,
    type MindmapPoint
} from '@/utils/mindmapCanvasPlacement'
import { getUserId } from '@/utils/storage'
import { DARK_CANVAS_EDGE_COLOR, DEFAULT_CANVAS_EDGE_COLOR } from '@/utils/canvasEdgeDefaults'
import type { MindmapRelationKind as CanvasRelationKind } from '@/composables/useYjsEdges'
import { filterMembersByViewMode } from '@/utils/collaborationPresence'
import {
    createsMindmapParentChildCycle,
    hasDuplicateMindmapRelation,
    resolveMindmapRelation
} from '@/features/mindmap/relationRules'
import { useMindmapViewSettings } from '@/features/mindmap/useMindmapViewSettings'
import type { MindmapGraphLink, MindmapGraphNode, MindmapTool } from '@/features/mindmap/types'
import AiWorkspacePane from '@/features/ai/AiWorkspacePane.vue'
import {
    createAiWorkspace,
    type AiChatTransport,
    type AiGraphSnapshot,
    type AiSelection
} from '@/features/ai/workspace'
import { getAiSessionTemplates } from '@/features/ai/templates'
import { aiProvidersReady, ensureAiRuntime, getAiProviderStore } from '@/features/ai/runtime'
import { currentAiIdentity, aiIdentityStatus } from '@/features/ai/identity'
import { createAiAdoption } from '@/features/ai/adoption'
import { readServerAiResult } from '@/features/ai/readback'
import { maintainAiGraph } from '@/features/ai/provenance'
import { aiRoomTasks } from '@/features/ai/roomTasksRuntime'
import { assistantEnabled } from '@/features/ai/preferences'

const props = defineProps({
    subview: String,
    roomId: {
        type: String,
        required: true
    }
})

const emit = defineEmits(['navigate'])
const { t, locale } = useI18n()
const isTutorial = props.subview === 'tutorial'
const initialNodeText = computed(() => isTutorial ? '' : t('canvas.node.defaultContent'))
const toast = useToast()
import LazyNodeEditor from '@/components/canvas/LazyNodeEditor.vue'
const MindmapCanvas = defineAsyncComponent(() => import('@/features/mindmap/MindmapCanvas.vue'))

type WorkspaceMode = 'canvas' | 'mindmap'

function workspaceModeStorageKey(roomId: string) {
    let server = ''
    try {
        server = localStorage.getItem('serverUrl') || ''
    } catch {}
    return `constella-workspace-mode:v1:${encodeURIComponent(server)}:${encodeURIComponent(getUserId() || 'local')}:${encodeURIComponent(roomId)}`
}

function readWorkspaceMode(roomId: string): WorkspaceMode {
    try {
        return localStorage.getItem(workspaceModeStorageKey(roomId)) === 'mindmap'
            ? 'mindmap'
            : 'canvas'
    } catch {
        return 'canvas'
    }
}

const workspaceMode = ref<WorkspaceMode>(isTutorial ? 'canvas' : readWorkspaceMode(props.roomId))
const activePanel = ref('properties')
const mindmapTool = ref<MindmapTool>('pointer')
const mindmapRelationKind = ref<CanvasRelationKind>('parent-child')
const mindmapSeeds = ref(new Map<string, MindmapPoint>())
const mindmapCanvasRef = ref<{
    fit?: (animate?: boolean) => void
    zoomIn?: () => void
    zoomOut?: () => void
    cancelHoverPreview?: (settings?: { suppress?: boolean; forgetPointer?: boolean }) => void
    dismissHoverPreview?: () => void
    setHoverPreviewCardActive?: (active: boolean) => void
} | null>(null)
const {
    settings: mindmapSettings,
    updateSetting: handleMindmapSettingChange,
    resetSettings: resetMindmapSettings
} = useMindmapViewSettings()
const mindmapZoom = ref(100)
const mindmapPosition = ref({ x: 0, y: 0 })
const zoom = ref(100)
const position = ref({ x: 0, y: 0 })
const isDark = ref(false)
const isPanelCollapsed = ref(true)
const isEdgeLabelDialogOpen = ref(false)
const editingEdgeId = ref<string | null>(null)
const editingEdgeLabel = ref('')
const activeImage = ref<ImageViewerAsset | null>(null)
const stageScale = ref(1)
const stagePosition = ref({ x: 0, y: 0 })
const canvasStageRef = ref<any>(null)
const canvasAreaRef = ref<HTMLElement | null>(null)
const canvasAreaSize = ref({ width: 0, height: 0 })
const hoverPreviewNodeId = ref<string | null>(null)
const hoverPreviewBounds = ref<{ x: number; y: number; width: number; height: number } | null>(null)
const bubbleContainerRef = ref<{ addBubble?: (message: unknown) => void } | null>(null)
const editingNodeId = ref<string | null>(null)
const editingCustomNodeId = ref<string | null>(null)
const isRoomSettingsPanelOpen = ref(false)

function readCanvasAppPreferences(source?: unknown) {
    let raw = source
    if (!raw) {
        try {
            raw = JSON.parse(localStorage.getItem('settings') || '{}')
        } catch {
            raw = {}
        }
    }
    const settings = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    return {
        defaultFormat: settings.defaultFormat === 'text' ? 'text' : 'markdown',
        spellCheck: settings.spellCheck !== false,
        showCursors: settings.showCursors !== false,
        showPresence: settings.showPresence !== false
    }
}

const appPreferences = ref(readCanvasAppPreferences())

function handleSettingsUpdated(event: Event) {
    appPreferences.value = readCanvasAppPreferences((event as CustomEvent).detail)
}

const {
    roomName,
    roomRole,
    roomCapabilities,
    roomLoadError,
    isRoomLoading,
    isRoomReady,
    isSyncing,
    isOffline,
    isMembersPanelOpen,
    isChatPanelOpen,
    currentUsers,
    remoteCursors,
    yjs,
    awareness,
    yjsNodes,
    yjsEdges,
    chatMessages,
    unreadCount,
    refreshRoomPermissions,
    handleExit,
    handleSendMessage,
    retryRoomLoad,
    localConflict,
    decideLocalConflict,
    exportLocalConflict
} = useCanvasRoom({
    roomId: props.roomId,
    tutorialNode: isTutorial ? createTutorialNode(t('canvas.tutorial.topic')) : undefined,
    t,
    toast,
    bubbleContainerRef,
    emitNavigate: (view) => emit('navigate', view)
})

awareness.updateViewMode(workspaceMode.value)

const canEditCanvas = computed(() => roomCapabilities.value.can_edit && yjs.writeEnabled.value)
const canUploadAssets = computed(() => roomCapabilities.value.can_upload_assets)
const canManageSnapshots = computed(() => roomCapabilities.value.can_manage_snapshots)

const canvasNodes = computed(() => yjsNodes.nodes.value)
const canvasEdges = computed(() => yjsEdges.edges.value)
const canvasCollaborators = computed(() => filterMembersByViewMode(remoteCursors.value, 'canvas'))
const hoverPreviewNode = computed(() => {
    const node = canvasNodes.value.find((item) => item.id === hoverPreviewNodeId.value)
    return node ? withCurrentImageAsset(node, roomAssets.value) : null
})
const hoverPreviewAllowed = computed(
    () =>
        isRoomReady.value &&
        !editingNodeId.value &&
        !editingCustomNodeId.value &&
        !activeImage.value &&
        !isEdgeLabelDialogOpen.value &&
        !isMembersPanelOpen.value &&
        !isRoomSettingsPanelOpen.value &&
        !isChatPanelOpen.value &&
        !localConflict.value
)
const canUndo = computed(() => yjsNodes.canUndo.value)
const canRedo = computed(() => yjsNodes.canRedo.value)

function resolveMindmapNodeText(node: any) {
    const content = node.content || {}
    const metadata = content.metadata || {}
    const kind = String(content.kind || 'blank')
    const metadataTitle = [
        metadata.title,
        metadata.fileName,
        metadata.filename,
        metadata.name
    ].find((value) => typeof value === 'string' && value.trim())
    if (metadataTitle) return String(metadataTitle).trim()

    const raw = String(content.data || '').trim()
    if (kind === 'image') return t('mindmap.imageNode')
    if (kind === 'blank' || !raw) return t('mindmap.emptyNode')

    if (kind === 'hyperlink') {
        const title = String(metadata.linkTitle || metadata.label || '').trim()
        if (title) return title
    }

    const firstLine = (raw.split(/\r?\n/, 1)[0] || '')
        .replace(/^\s{0,3}#{1,6}\s*/, '')
        .replace(/!?(\[[^\]]*\])\([^)]*\)/g, '$1')
        .replace(/[>*_`~]/g, '')
        .trim()
    return firstLine.slice(0, 72) || t('mindmap.emptyNode')
}

function resolveMindmapSummary(node: any) {
    const data = String(node.content?.data || '').trim()
    if (!data || node.content?.kind === 'image') return ''
    const summary = data.replace(/\s+/g, ' ').trim()
    return summary.length > 180 ? `${summary.slice(0, 177)}…` : summary
}

const mindmapGraphNodes = computed<MindmapGraphNode[]>(() =>
    canvasNodes.value.map((node) => ({
        id: node.id,
        label: resolveMindmapNodeText(node),
        summary: resolveMindmapSummary(node),
        contentKind: node.content?.kind || 'blank',
        color: node.rectConfig?.fill || '#667eea',
        seedPosition: mindmapSeeds.value.get(node.id)
    }))
)

const mindmapGraphLinks = computed<MindmapGraphLink[]>(() =>
    canvasEdges.value.map((edge) => {
        const relation = resolveMindmapRelation(edge)
        return {
            id: edge.id,
            sourceId: relation.sourceId,
            targetId: relation.targetId,
            relationKind: relation.relationKind
        }
    })
)

const editingCustomNode = computed(() => {
    if (!editingCustomNodeId.value) return null
    return canvasNodes.value.find((node) => node.id === editingCustomNodeId.value) || null
})

const editingCustomPlugin = computed(() => {
    pluginCatalogVersion.value
    if (!editingCustomNode.value) return null
    return pluginRegistry.get(editingCustomNode.value.content?.kind)
})

watch(
    [isRoomReady, editingCustomPlugin, () => props.roomId],
    ([ready, plugin, roomId], [, previous, oldRoomId]) => {
        if (
            !ready ||
            !plugin?.editor ||
            roomId !== oldRoomId ||
            (previous && previous.editor !== plugin.editor)
        ) {
            editingCustomNodeId.value = null
        }
    }
)

const {
    markdownLodScaleThreshold,
    isDevPerformancePanelVisible,
    visibleNodeCount,
    visibleEdgeCount,
    syncsPerSecond,
    frameCostMs,
    fps,
    longFrameCount,
    longFrameThresholdMs,
    handleRenderStats: updatePerformanceRenderStats,
    applyPerformanceSettings
} = useCanvasPerformance({
    getVisibleNodeCount: () => visibleOverlayNodes.value.length,
    getCurrentSyncTick: () => (yjsNodes.syncTick?.value || 0) + (yjsEdges.syncTick?.value || 0)
})

const { activeTool, userShortcuts, handleToolChange } = useCanvasShortcuts({
    editingNodeId,
    canEditCanvas,
    applyPerformanceSettings,
    workspaceMode,
    mindmapTool
})

const tutorialHint = computed(() => {
    if (!isTutorial) return null
    const step = getTutorialStep(canvasNodes.value, canvasEdges.value)
    if (workspaceMode.value === 'mindmap') {
        return { text: t(step === 'done' ? 'canvas.tutorial.graph' : 'canvas.tutorial.resume') }
    }
    if (step === 'edit' || step === 'done') return { text: t(`canvas.tutorial.${step}`) }
    const tool = step === 'create' ? 'node' : 'edge'
    if (activeTool.value === tool) {
        return { text: t(tool === 'node' ? 'canvas.tutorial.place' : 'canvas.tutorial.link') }
    }
    const shortcut = userShortcuts.value[tool]?.toUpperCase()
    return { tool, text: t(`canvas.tutorial.${step}`, { key: shortcut ? ` (${shortcut})` : '' }) }
})

const {
    roomAssets,
    handleAssetUpload,
    uploadRoomAsset,
    handleAssetDelete,
    handleAssetInsert,
    handleCanvasDragOver,
    handleCanvasDrop
} = useCanvasAssets({
    roomId: props.roomId,
    t,
    toast,
    canUploadAssets,
    canEditCanvas,
    yjsNodes,
    canvasAreaRef,
    stagePosition,
    stageScale
})

async function uploadMarkdownAsset(file: File) {
    const asset = await uploadRoomAsset(file)
    return asset?.url || ''
}

const {
    roomSnapshots,
    isSnapshotBusy,
    snapshotsLoading,
    snapshotsError,
    loadSnapshots,
    handleSnapshotCreate,
    handleSnapshotRestore,
    handleSnapshotDelete,
    handleTopBarSnapshot: handleTopBarSnapshotInternal,
    handleExport,
    handleImport
} = useCanvasImportExport({
    roomId: props.roomId,
    isRoomReady,
    roomName,
    canvasNodes,
    canvasEdges,
    canvasStageRef,
    stagePosition,
    stageScale,
    yjs,
    yjsNodes,
    yjsEdges,
    canEditCanvas,
    canManageSnapshots,
    t,
    toast
})

async function handleTopBarSnapshot() {
    if (await handleTopBarSnapshotInternal()) {
        toast.success(t('canvas.toast.snapshotCreated'))
    }
}

function handleRoomSettingsUpdated() {
    void refreshRoomPermissions()
}

const {
    selectedCount,
    selectedNodeIdList,
    selectedNodes,
    selectedEdges,
    handleNodeSelect,
    handleNodeSelectFromPanel,
    handleEdgeSelect,
    handleEdgeSelectFromPanel,
    handleEdgePropertyChange
} = useCanvasSelection({
    canvasNodes,
    canvasEdges,
    awareness,
    canvasStageRef,
    yjsEdges
})

const editorAiSuspended = ref(false)
const editorAiOpen = ref(false)
const aiSessionValid = ref(true)
const injectedAiTransport = inject<AiChatTransport | undefined>('ai-chat-transport', undefined)
const useRoomAi = !isTutorial && !injectedAiTransport
const aiIdentityScope = ref(currentAiIdentity.value?.scope || '')
let aiViewDisposed = false
const assistantOpen = ref(false)
const editorAiVisible = computed(
    () => assistantOpen.value && !!editingNodeId.value && !editorAiSuspended.value
)
const canUseAi = computed(
    () =>
        !isTutorial &&
        assistantEnabled.value &&
        aiSessionValid.value &&
        isRoomReady.value &&
        canEditCanvas.value &&
        !localConflict.value &&
        (Boolean(injectedAiTransport) ||
            (aiIdentityStatus.value === 'ready' &&
                aiProvidersReady.value &&
                aiRoomTasks.canUse(props.roomId)))
)
let selectingAiSource: { taskId: string; nodeId: string } | null = null
function aiSessionScope(): string | null {
    const userId = getUserId()
    return userId
        ? JSON.stringify([localStorage.getItem('serverUrl') || window.location.origin, userId])
        : null
}
const originalAiScope = aiSessionScope()
function readAiField(value: unknown, key: string): unknown {
    return value instanceof Y.Map
        ? value.get(key)
        : value && typeof value === 'object'
          ? (value as Record<string, unknown>)[key]
          : undefined
}
function readAiGraph(): AiGraphSnapshot {
    const doc = yjs.doc
    return {
        generation: doc,
        nodes: [...doc.getMap('nodes').entries()].map(([id, value]) => {
            const content = readAiField(value, 'content')
            const text = readAiField(value, 'contentText')
            const kind = readAiField(content, 'kind')
            const legacyText = readAiField(content, 'data')
            return {
                id,
                kind: typeof kind === 'string' ? kind : '',
                document:
                    text instanceof Y.Text
                        ? text.toString()
                        : typeof legacyText === 'string'
                          ? legacyText
                          : ''
            }
        }),
        edges: [...doc.getMap('edges').entries()].map(([id, value]) => {
            const label = readAiField(value, 'label')
            return {
                id,
                sourceId: String(readAiField(value, 'sourceId') || ''),
                targetId: String(readAiField(value, 'targetId') || ''),
                relationKind: readAiField(value, 'relationKind'),
                startArrow: readAiField(value, 'startArrow'),
                endArrow: readAiField(value, 'endArrow'),
                ...(typeof label === 'string' ? { label } : {})
            }
        })
    }
}
const detachedAiResults = new Set<string>()
function notifyDetachedAiResult(nodeId: string): void {
    if (detachedAiResults.has(nodeId)) return
    detachedAiResults.add(nodeId)
    toast.warning(t('canvas.toast.aiParentRemoved'))
}
const aiAdoption = createAiAdoption({
    context: () => ({
        doc: yjs.doc,
        generation: yjs.handshakeGeneration?.value ?? -1,
        writable: canUseAi.value && yjs.isSynced.value && yjs.writeEnabled.value,
        identity: currentAiIdentity.value?.scope || ''
    }),
    checkAccess: async () =>
        (await verifyAiRoomAccess()) && (await refreshRoomPermissions()) === true && canUseAi.value,
    transact: (action) => yjsNodes.transactIsolated(action, 'ai-adoption'),
    readback: (generation, signal) => readServerAiResult(props.roomId, generation, signal)
})
const aiWorkspace = !useRoomAi
    ? createAiWorkspace({
          roomId: props.roomId,
          readGraph: readAiGraph,
          canGenerate: () =>
              canUseAi.value && (!injectedAiTransport || originalAiScope === aiSessionScope()),
          checkAccess: async () => {
              const verified = await refreshRoomPermissions()
              return (
                  verified === true &&
                  canUseAi.value &&
                  (!injectedAiTransport || originalAiScope === aiSessionScope())
              )
          },
          templateLibrary: isTutorial ? undefined : getAiSessionTemplates(originalAiScope),
          transport: injectedAiTransport
      })
    : aiRoomTasks.attach(props.roomId, {
          readGraph: readAiGraph,
          canGenerate: () =>
              assistantEnabled.value &&
              aiSessionValid.value &&
              isRoomReady.value &&
              canEditCanvas.value &&
              !localConflict.value &&
              yjs.isSynced.value &&
              yjs.writeEnabled.value &&
              aiIdentityStatus.value === 'ready' &&
              aiProvidersReady.value,
          checkAccess: async () => (await refreshRoomPermissions()) === true && canUseAi.value,
          adoption: {
              prepare: (input) => {
                  const parent = input.parentId
                      ? canvasNodes.value.find((node) => node.id === input.parentId)
                      : undefined
                  const preferred = parent
                      ? { x: parent.x + parent.width + 80, y: parent.y }
                      : getCanvasWorldCenter(canvasAreaSize.value, {
                            x: stagePosition.value.x,
                            y: stagePosition.value.y,
                            scale: stageScale.value
                        })
                  const position = getMindmapCanvasPosition(preferred)
                  return aiAdoption.prepare({
                      ...input,
                      identity: currentAiIdentity.value?.scope || '',
                      position
                  })
              },
              commit: async (operation) => {
                  await aiAdoption.commit(operation)
                  if (operation.status === 'detached') notifyDetachedAiResult(operation.nodeId)
              },
              cancel: () => aiAdoption.cancel()
          }
      })
watch(
    currentAiIdentity,
    (identity) => {
        if (!useRoomAi) return
        if (!identity) return
        if (aiIdentityScope.value && aiIdentityScope.value !== identity.scope) clearAiSession()
        aiIdentityScope.value = identity.scope
        aiSessionValid.value = true
        if (isRoomReady.value) void verifyAiRoomAccess()
    },
    { flush: 'sync', immediate: true }
)
watch(
    aiIdentityStatus,
    (status) => {
        if (!useRoomAi) return
        if (status !== 'ready') aiWorkspace.stopAndLock()
    },
    { flush: 'sync' }
)
watch(
    isRoomReady,
    (ready) => {
        if (useRoomAi && ready && currentAiIdentity.value) void verifyAiRoomAccess()
    },
    { flush: 'sync' }
)
watch(
    () => roomCapabilities.value.can_edit,
    (canEdit) => {
        if (!useRoomAi) return
        if (!canEdit && isRoomReady.value) aiWorkspace.stopAndLock()
        if (isRoomReady.value && currentAiIdentity.value) void verifyAiRoomAccess()
    },
    { flush: 'sync' }
)
watch(
    () => getAiProviderStore()?.revision.value,
    () => aiWorkspace.checkModels(),
    { flush: 'sync' }
)
const assistantBusy = computed(() =>
    aiWorkspace.tasks.value.some((task) => task.phase === 'running' || task.confirmationPending)
)
watch(
    assistantOpen,
    (open) => {
        if (open) {
            isPanelCollapsed.value = true
            isChatPanelOpen.value = false
            clearWorkspaceHoverPreview()
        }
    },
    { flush: 'sync' }
)
watch(
    isPanelCollapsed,
    (collapsed) => {
        if (!collapsed) {
            assistantOpen.value = false
            isChatPanelOpen.value = false
        }
    },
    { flush: 'sync' }
)
watch(
    isChatPanelOpen,
    (open) => {
        if (open) {
            assistantOpen.value = false
            isPanelCollapsed.value = true
        }
    },
    { flush: 'sync' }
)
if (useRoomAi) void ensureAiRuntime()
async function verifyAiRoomAccess(): Promise<boolean> {
    if (aiViewDisposed) return false
    return aiRoomTasks.verify(props.roomId)
}
function openAiSettings(): void {
    if (editingNodeId.value) editorAiSuspended.value = true
    showAiPanel()
    window.dispatchEvent(new Event('constella-open-ai-settings'))
}
function showAiPanel(): void {
    if (!assistantEnabled.value) return
    assistantOpen.value = true
    isPanelCollapsed.value = true
    isChatPanelOpen.value = false
}
async function handleCanvasAiRequest(nodeIds: string[]): Promise<void> {
    if (!canUseAi.value) return
    await aiWorkspace.createTask(
        nodeIds.map((nodeId) => ({ nodeId })),
        'canvas'
    )
    editorAiOpen.value = false
    if (editingNodeId.value) editorAiSuspended.value = true
    showAiPanel()
}
async function handleEditorAiRequest(payload: {
    nodeId: string
    kind: string
    scope: 'document' | 'selection'
    document: string
    start: number
    end: number
}): Promise<void> {
    if (!canUseAi.value || editingNodeId.value !== payload.nodeId) return
    const node = readAiGraph().nodes.find((item) => item.id === payload.nodeId)
    if (!node || node.kind !== payload.kind || node.document !== payload.document) return
    const selection: AiSelection = {
        nodeId: payload.nodeId,
        ...(payload.scope === 'selection'
            ? { range: { document: payload.document, start: payload.start, end: payload.end } }
            : {})
    }
    if (
        selectingAiSource?.nodeId === payload.nodeId &&
        aiWorkspace.getTask(selectingAiSource.taskId)
    ) {
        aiWorkspace.useSourceSelection(selectingAiSource.taskId, selection)
        aiWorkspace.selectTask(selectingAiSource.taskId)
        await aiWorkspace.refresh(selectingAiSource.taskId)
    } else {
        await aiWorkspace.createTask([selection], 'editor')
    }
    selectingAiSource = null
    editorAiOpen.value = true
    editorAiSuspended.value = false
    showAiPanel()
}
function returnToAiEditor(): void {
    if (!editingNodeId.value) return
    editorAiOpen.value = true
    editorAiSuspended.value = false
    assistantOpen.value = false
    void nextTick(() =>
        document
            .querySelector<HTMLElement>(
                '.text-next-textarea, .md-next-editor [contenteditable="true"]'
            )
            ?.focus()
    )
}
function closeEditorAi(): void {
    editorAiOpen.value = false
    assistantOpen.value = false
}
function handleAssistantEscape(event: KeyboardEvent): void {
    if (CSS.supports('selector(:open)') &&
        (event.currentTarget as HTMLElement | null)?.querySelector('select:open')) return
    closeEditorAi()
}
function openAiRoomTask(event: Event): void {
    const detail = (event as CustomEvent).detail
    if (detail?.roomId !== props.roomId) return
    aiWorkspace.selectTask(detail.taskId)
    showAiPanel()
    aiRoomTasks.acknowledgeOpen()
}
function editAiSource(nodeId: string): void {
    const task = aiWorkspace.activeTask()
    if (!canUseAi.value || task?.locked || !canvasNodes.value.some((node) => node.id === nodeId)) return
    if (openNodeEditor(nodeId)) {
        selectingAiSource = task ? { taskId: task.id, nodeId } : null
        editorAiOpen.value = false
        editorAiSuspended.value = false
        assistantOpen.value = false
    }
}
function locateAiSource(nodeId: string): void {
    if (
        !isRoomReady.value ||
        !roomCapabilities.value.can_view ||
        !canvasNodes.value.some((node) => node.id === nodeId)
    )
        return
    handleNodeSelectFromPanel(nodeId)
    handleJumpToNode(nodeId)
}
function clearAiSession(): void {
    aiSessionValid.value = false
    aiWorkspace.dispose()
    editorAiOpen.value = false
    editorAiSuspended.value = false
    selectingAiSource = null
    assistantOpen.value = false
}
let aiObservedDoc: Y.Doc | null = null
function bindAiDocument(): void {
    if (aiObservedDoc === yjs.doc) return
    aiObservedDoc?.off('update', aiWorkspace.checkSources)
    aiObservedDoc = yjs.doc
    aiObservedDoc.on('update', aiWorkspace.checkSources)
    aiWorkspace.checkSources()
}
bindAiDocument()
watch(
    [() => yjsNodes.syncTick?.value, () => yjsEdges.syncTick?.value, isRoomReady],
    bindAiDocument,
    { flush: 'sync' }
)
watch(
    [canUseAi, () => roomCapabilities.value.can_view],
    ([canGenerate, canView]) => {
        if (useRoomAi) {
            if (canGenerate) aiWorkspace.unlock()
            else if (
                isRoomReady.value &&
                roomCapabilities.value.can_view &&
                !roomCapabilities.value.can_edit
            )
                aiWorkspace.stopAndLock()
            return
        }
        if (!canView && aiIdentityStatus.value !== 'expired') {
            aiWorkspace.dispose()
        } else if (!canGenerate) aiWorkspace.stopAndLock()
        else aiWorkspace.unlock()
    },
    { flush: 'sync' }
)
watch(assistantEnabled, (enabled) => {
    if (enabled) {
        if (canUseAi.value) aiWorkspace.unlock()
        return
    }
    assistantOpen.value = false
    editorAiOpen.value = false
    editorAiSuspended.value = false
    selectingAiSource = null
    for (const task of aiWorkspace.tasks.value) aiWorkspace.stop(task.id)
}, { flush: 'sync' })
let releaseAiMaintenance: (() => void) | undefined
watch(
    [() => yjs.doc, () => yjs.isSynced.value, canEditCanvas],
    () => {
        releaseAiMaintenance?.()
        releaseAiMaintenance = maintainAiGraph(
            yjs.doc,
            () => yjs.isSynced.value && canEditCanvas.value,
            notifyDetachedAiResult
        )
    },
    { immediate: true, flush: 'sync' }
)
onBeforeUnmount(() => {
    if (useRoomAi) aiRoomTasks.detach(props.roomId)
    aiAdoption.cancel()
    releaseAiMaintenance?.()
})

watch(workspaceMode, (mode) => {
    clearWorkspaceHoverPreview({ forgetPointer: true })
    if (!isTutorial) {
        try {
            localStorage.setItem(workspaceModeStorageKey(props.roomId), mode)
        } catch {}
    }

    if (mode === 'canvas') {
        mindmapTool.value = 'pointer'
        handleMindmapSelect(null)
        activePanel.value = 'properties'
    } else {
        handleMindmapSelect(null)
        isPanelCollapsed.value = true
        activePanel.value = 'properties'
        void nextTick(() => mindmapCanvasRef.value?.fit?.())
    }
})

watch(
    () => props.roomId,
    () => {
        clearWorkspaceHoverPreview({ forgetPointer: true })
    }
)

watch(
    hoverPreviewAllowed,
    (allowed) => {
        if (!allowed) {
            clearWorkspaceHoverPreview()
        }
    },
    { flush: 'sync' }
)

// These surfaces are teleported outside the stage. Their v-model can change
// without a pointer event reaching CanvasStage, so clear the singleton card as
// soon as any modal/panel opens.
watch(
    [
        isMembersPanelOpen,
        isRoomSettingsPanelOpen,
        isChatPanelOpen,
        isEdgeLabelDialogOpen,
        activeImage,
        localConflict
    ],
    (values) => {
        if (values.some(Boolean)) {
            clearWorkspaceHoverPreview()
        }
    },
    { flush: 'sync' }
)

watch(hoverPreviewNode, (node) => {
    if (hoverPreviewNodeId.value && !node) {
        clearWorkspaceHoverPreview()
    }
})

function handleWorkspaceModeChange(mode: WorkspaceMode) {
    clearWorkspaceHoverPreview({ forgetPointer: true })
    if (mode === 'canvas' || mode === 'mindmap') {
        awareness.updateViewMode(mode)
        workspaceMode.value = mode
    }
}

function handleCanvasAreaLeave() {
    clearWorkspaceHoverPreview()
    awareness.clearCursor()
    awareness.updateHoveredNode(null)
}

function handleHoverBlockingPanelChange(open: boolean) {
    if (!open) return
    clearWorkspaceHoverPreview()
}

function clearWorkspaceHoverPreview(settings?: { suppress?: boolean; forgetPointer?: boolean }) {
    canvasStageRef.value?.cancelHoverPreview?.(settings)
    mindmapCanvasRef.value?.cancelHoverPreview?.(settings)
    hoverPreviewNodeId.value = null
    hoverPreviewBounds.value = null
}

const hoverPreviewPluginLabel = computed(() => {
    pluginCatalogVersion.value
    const kind = hoverPreviewNode.value?.content?.kind
    if (!kind || !pluginRegistry.has(kind)) return ''
    return pluginRegistry.getMeta(kind)?.label || kind
})

const hoverPreviewAvoidRects = computed(() => {
    // Measure the actual floating UI in the canvas container's coordinate space.
    // The card keeps its reading type size and moves to a free side instead of
    // shrinking under the product toolbars and panels.
    const area = canvasAreaRef.value
    if (!area) return []
    // CSS-only panel collapse changes its occupied rectangle without changing
    // the canvas size. Keep this measurement reactive so an already-open card
    // is repositioned immediately when the side panel toggles.
    void isPanelCollapsed.value
    void assistantOpen.value
    const areaRect = area.getBoundingClientRect()
    const selectors = [
        '.canvas-topbar',
        '.toolbox',
        '.right-panel',
        '.status-bar.visible',
        '.canvas-assistant',
        '.canvas-assistant-orb',
        '.canvas-room-chat',
        '.property-panel-trigger',
        '.chat-panel',
        '.members-panel',
        '.room-settings-panel',
        '[role="dialog"]',
        '.context-menu',
        '.node-context-menu'
    ]
    const result: Array<{ x: number; y: number; width: number; height: number }> = []
    for (const selector of selectors) {
        document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
            const rect = element.getBoundingClientRect()
            if (rect.width <= 0 || rect.height <= 0) return
            const left = Math.max(areaRect.left, rect.left)
            const top = Math.max(areaRect.top, rect.top)
            const right = Math.min(areaRect.right, rect.right)
            const bottom = Math.min(areaRect.bottom, rect.bottom)
            if (right > left && bottom > top) {
                result.push({
                    x: left - areaRect.left,
                    y: top - areaRect.top,
                    width: right - left,
                    height: bottom - top
                })
            }
        })
    }
    return result
})

function handleHoverPreviewChange(
    payload: {
        nodeId: string | null
        bounds: { x: number; y: number; width: number; height: number } | null
    },
    mode: WorkspaceMode
) {
    // The outgoing stage can still emit during the mode transition.
    if (mode !== workspaceMode.value) return
    if (!payload?.nodeId || !payload.bounds || !hoverPreviewAllowed.value) {
        hoverPreviewNodeId.value = null
        hoverPreviewBounds.value = null
        return
    }
    const node = canvasNodes.value.find((item) => item.id === payload.nodeId)
    if (!node) {
        hoverPreviewNodeId.value = null
        hoverPreviewBounds.value = null
        return
    }
    hoverPreviewNodeId.value = node.id
    hoverPreviewBounds.value = payload.bounds
}

function handleHoverPreviewCardEnter() {
    const stage = workspaceMode.value === 'canvas' ? canvasStageRef.value : mindmapCanvasRef.value
    stage?.setHoverPreviewCardActive?.(true)
}

function handleHoverPreviewCardLeave() {
    const stage = workspaceMode.value === 'canvas' ? canvasStageRef.value : mindmapCanvasRef.value
    stage?.setHoverPreviewCardActive?.(false)
}

function handleHoverPreviewDismiss() {
    const stage = workspaceMode.value === 'canvas' ? canvasStageRef.value : mindmapCanvasRef.value
    stage?.dismissHoverPreview?.()
    hoverPreviewNodeId.value = null
    hoverPreviewBounds.value = null
}

function handleMindmapToolChange(tool: MindmapTool) {
    if ((tool === 'create-node' || tool === 'create-link') && !canEditCanvas.value) return
    mindmapTool.value = tool
}

function handleToolboxToolChange(tool: string) {
    if (workspaceMode.value === 'mindmap') {
        handleMindmapToolChange(tool as MindmapTool)
        return
    }
    handleToolChange(tool)
}

function handleStatusZoom(factor: number) {
    if (workspaceMode.value === 'canvas') {
        canvasStageRef.value?.zoomBy?.(factor)
    } else if (factor > 1) {
        mindmapCanvasRef.value?.zoomIn?.()
    } else {
        mindmapCanvasRef.value?.zoomOut?.()
    }
}

function handleStatusFitView() {
    if (workspaceMode.value === 'canvas') canvasStageRef.value?.fitView?.()
    else mindmapCanvasRef.value?.fit?.(true)
}

function handleMindmapRelationKindChange(kind: CanvasRelationKind) {
    mindmapRelationKind.value = kind
}

function handleWorkspaceDragOver(event: DragEvent) {
    if (workspaceMode.value === 'canvas') {
        event.preventDefault()
        handleCanvasDragOver(event)
        return
    }
    if (Array.from(event.dataTransfer?.types || []).includes('application/x-constella-asset')) {
        event.preventDefault()
        if (event.dataTransfer)
            event.dataTransfer.dropEffect = canEditCanvas.value ? 'copy' : 'none'
    }
}

function handleMindmapAssetDrop(payload: {
    asset: { id: string; name: string; type: string; url: string; [key: string]: unknown }
    seedPosition: MindmapPoint
}) {
    if (!canEditCanvas.value) return
    const nodeId = handleAssetInsert(payload.asset)
    if (nodeId) mindmapSeeds.value = new Map(mindmapSeeds.value).set(nodeId, payload.seedPosition)
}

function handleMindmapSelect(nodeIds: string[] | string | null) {
    const selectedIds = Array.isArray(nodeIds) ? nodeIds : nodeIds ? [nodeIds] : []
    handleNodeSelect(selectedIds)
    handleEdgeSelect([])
}

function handleMindmapViewportChange(viewport: { x: number; y: number; scale: number }) {
    mindmapZoom.value = Math.max(1, Math.round(viewport.scale * 100))
    mindmapPosition.value = { x: Math.round(viewport.x), y: Math.round(viewport.y) }
}

function randomMindmapNodeId() {
    return `node-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function getMindmapCanvasPosition(center: MindmapPoint) {
    return findMindmapCanvasPosition({ x: center.x - 90, y: center.y - 60 }, canvasNodes.value, {
        width: 180,
        height: 120
    })
}

function nextMindmapSeed(anchorId?: string): MindmapPoint {
    const existing = canvasNodes.value.find((node) => node.id === anchorId)
    if (!existing) return { x: 0, y: 0 }
    const neighbors = canvasEdges.value
        .filter((edge) => edge.sourceId === anchorId || edge.targetId === anchorId)
        .map((edge) => (edge.sourceId === anchorId ? edge.targetId : edge.sourceId))
        .filter((id) => id !== anchorId)
    const angle = (neighbors.length % 8) * (Math.PI / 4)
    const distance = 150 + Math.min(neighbors.length, 5) * 24
    return {
        x: existing.x + existing.width / 2 + Math.cos(angle) * distance,
        y: existing.y + existing.height / 2 + Math.sin(angle) * distance
    }
}

function createMindmapNode(
    contentKind: string,
    preferredCanvasCenter: MindmapPoint,
    seedPosition: MindmapPoint,
    parentId?: string
) {
    if (!canEditCanvas.value) return
    const id = randomMindmapNodeId()
    const position = getMindmapCanvasPosition(preferredCanvasCenter)
    const colors = isDark.value
        ? [
              { fill: '#47558f', stroke: '#6f82d6' },
              { fill: '#2f6a55', stroke: '#49a37f' },
              { fill: '#5d4e7f', stroke: '#a78bde' }
          ]
        : [
              { fill: '#667eea', stroke: '#5568d3' },
              { fill: '#48bb78', stroke: '#38a169' },
              { fill: '#9f7aea', stroke: '#805ad5' }
          ]
    const color = colors[Math.floor(Math.random() * colors.length)] || {
        fill: '#667eea',
        stroke: '#5568d3'
    }
    const relationId = parentId
        ? `edge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        : null

    yjs.doc?.transact(() => {
        yjsNodes.createNode({
            id,
            x: position.x,
            y: position.y,
            width: 180,
            height: 120,
            fill: color.fill,
            stroke: color.stroke,
            content: { kind: contentKind, data: initialNodeText.value }
        })

        if (parentId && relationId) {
            yjsEdges.createEdge({
                id: relationId,
                sourceId: parentId,
                targetId: id,
                type: 'bezier',
                color: DEFAULT_CANVAS_EDGE_COLOR,
                colorMode: 'default',
                strokeWidth: 2,
                startArrow: 'none',
                endArrow: 'arrow',
                relationKind: 'parent-child'
            })
        }
    })

    mindmapSeeds.value = new Map(mindmapSeeds.value).set(id, seedPosition)
    return id
}

function handleMindmapAddRoot(payload?: { seedPosition?: MindmapPoint }) {
    if (!canEditCanvas.value) return
    updateCanvasAreaSize()
    const center = getCanvasWorldCenter(canvasAreaSize.value, {
        x: stagePosition.value.x,
        y: stagePosition.value.y,
        scale: stageScale.value
    })
    const nodeId = createMindmapNode(
        appPreferences.value.defaultFormat,
        center,
        payload?.seedPosition || { x: 0, y: 0 }
    )
    if (nodeId) handleMindmapSelect(nodeId)
}

function handleMindmapAddChild(payload: { parentId: string; seedPosition?: MindmapPoint }) {
    if (!canEditCanvas.value) return
    const parent = canvasNodes.value.find((node) => node.id === payload.parentId)
    if (!parent) return
    const center = {
        x: parent.x + parent.width + 122,
        y: parent.y + parent.height / 2
    }
    const nodeId = createMindmapNode(
        appPreferences.value.defaultFormat,
        center,
        payload.seedPosition || nextMindmapSeed(payload.parentId),
        payload.parentId
    )
    if (nodeId) handleMindmapSelect(nodeId)
}

function handleMindmapCreateRelation(payload: {
    sourceId: string
    targetId: string
    relationKind: CanvasRelationKind
}) {
    if (!canEditCanvas.value || payload.sourceId === payload.targetId) return
    if (
        hasDuplicateMindmapRelation(
            canvasEdges.value,
            payload.sourceId,
            payload.targetId,
            payload.relationKind
        )
    )
        return
    if (
        payload.relationKind === 'parent-child' &&
        createsMindmapParentChildCycle(canvasEdges.value, payload.sourceId, payload.targetId)
    )
        return

    yjsEdges.createEdge({
        id: `edge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sourceId: payload.sourceId,
        targetId: payload.targetId,
        type: 'bezier',
        color: DEFAULT_CANVAS_EDGE_COLOR,
        colorMode: 'default',
        strokeWidth: 2,
        startArrow: 'none',
        endArrow: payload.relationKind === 'parent-child' ? 'arrow' : 'none',
        relationKind: payload.relationKind
    })
}

function handleMindmapDeleteNodes(nodeIds: string[]) {
    if (!canEditCanvas.value || !yjs.doc) return
    const availableIds = new Set(canvasNodes.value.map((node) => node.id))
    const ids = Array.from(new Set(nodeIds)).filter((id) => availableIds.has(id))
    if (!ids.length) return
    yjs.doc.transact(() => handleNodeDelete(ids))
    const deleted = new Set(ids)
    handleMindmapSelect(selectedNodeIdList.value.filter((id) => !deleted.has(id)))
}

// Keep the content layer's culling margin aligned with CanvasStage so a
// higher-z node that is still rendered by Konva can also contribute its
// occlusion mask to an overlapping lower HTML overlay.
const OVERLAY_VIEWPORT_BUFFER = 300

const overlayViewportRect = computed(() => {
    const width = canvasAreaSize.value.width
    const height = canvasAreaSize.value.height
    const scale = Math.max(0.01, stageScale.value || 1)
    const buffer = OVERLAY_VIEWPORT_BUFFER / scale

    return {
        left: -stagePosition.value.x / scale - buffer,
        top: -stagePosition.value.y / scale - buffer,
        right: (-stagePosition.value.x + width) / scale + buffer,
        bottom: (-stagePosition.value.y + height) / scale + buffer
    }
})

function isNodeInOverlayViewport(
    node: any,
    viewport: { left: number; top: number; right: number; bottom: number }
) {
    const nodeRight = node.x + node.width
    const nodeBottom = node.y + node.height

    return (
        nodeRight >= viewport.left &&
        node.x <= viewport.right &&
        nodeBottom >= viewport.top &&
        node.y <= viewport.bottom
    )
}

const visibleOverlayNodes = computed(() => {
    const nodes = canvasNodes.value.map((node) => withCurrentImageAsset(node, roomAssets.value))
    if (!canvasAreaSize.value.width || !canvasAreaSize.value.height) {
        return [...nodes].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
    }

    return nodes
        .filter((node) => isNodeInOverlayViewport(node, overlayViewportRect.value))
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
})

function sortOverlayOcclusionNodes(nodes: any[]) {
    return [...nodes].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
}

// The mask index depends only on collaborative node geometry and draw order.
// Keep it separate from visibleOverlayNodes: that list is intentionally rebuilt
// as the camera moves for DOM culling, but pan must not rebuild spatial buckets
// or re-encode node-local SVG masks.
const overlayOcclusionIndex = computed(() =>
    buildNodeOcclusionIndex(sortOverlayOcclusionNodes(canvasNodes.value))
)

const editingNode = computed(() => {
    if (!editingNodeId.value) return null
    return canvasNodes.value.find((node) => node.id === editingNodeId.value) || null
})

function updateTheme() {
    isDark.value = document.documentElement.getAttribute('data-theme') === 'dark'
}

function handlePanelChange(panel: string) {
    activePanel.value = panel
}

function handleZoomChange(newZoom: number) {
    zoom.value = newZoom
}

function handlePositionChange(newPosition: { x: number; y: number }) {
    position.value = newPosition
}

function handleNodeUpdate(updateData: any) {
    if (!canEditCanvas.value) {
        return
    }
    if (!updateData?.id) return
    if (updateData._realtime) {
        yjsNodes.updateNodePosition(updateData.id, updateData.x, updateData.y)
        return
    }
    yjsNodes.updateNode(updateData.id, updateData)
}

function handleNodeDelete(nodeIds: string[]) {
    if (!canEditCanvas.value) {
        return
    }
    nodeIds.forEach((nodeId) => {
        yjsEdges.deleteEdgesByNode(nodeId)
    })
    yjsNodes.deleteNodes(nodeIds)
}

function handleNodeCreate(createData: { x: number; y: number }) {
    if (!canEditCanvas.value) {
        return
    }
    const nodeId = `node-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const colors = isDark.value
        ? [
              { fill: '#47558f', stroke: '#6f82d6' },
              { fill: '#2f6a55', stroke: '#49a37f' },
              { fill: '#7a4b55', stroke: '#d97588' },
              { fill: '#7b5a33', stroke: '#d39a4a' },
              { fill: '#5d4e7f', stroke: '#a78bde' },
              { fill: '#2f6770', stroke: '#4fb5c3' }
          ]
        : [
              { fill: '#667eea', stroke: '#5568d3' },
              { fill: '#48bb78', stroke: '#38a169' },
              { fill: '#f56565', stroke: '#e53e3e' },
              { fill: '#ed8936', stroke: '#dd6b20' },
              { fill: '#9f7aea', stroke: '#805ad5' },
              { fill: '#38b2ac', stroke: '#319795' }
          ]
    const fallbackColor = isDark.value
        ? { fill: '#47558f', stroke: '#6f82d6' }
        : { fill: '#667eea', stroke: '#5568d3' }
    const color = colors[Math.floor(Math.random() * colors.length)] || fallbackColor

    yjsNodes.createNode({
        id: nodeId,
        x: createData.x - 75,
        y: createData.y - 50,
        width: 180,
        height: 120,
        fill: color.fill,
        stroke: color.stroke,
        content: { kind: appPreferences.value.defaultFormat, data: initialNodeText.value }
    })
}

function handleEdgeCreate(edgeData: { sourceId: string; targetId: string }) {
    if (!canEditCanvas.value) {
        return
    }
    const edgeId = `edge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    yjsEdges.createEdge({
        id: edgeId,
        sourceId: edgeData.sourceId,
        targetId: edgeData.targetId,
        type: 'bezier',
        color: DEFAULT_CANVAS_EDGE_COLOR,
        colorMode: 'default',
        strokeWidth: 2,
        startArrow: 'none',
        endArrow: 'arrow'
    })
}

function handleEdgeDelete(edgeIds: string[]) {
    if (!canEditCanvas.value) {
        return
    }
    yjsEdges.deleteEdges(edgeIds)
}

function handleEdgeDblClick(edgeId: string) {
    if (!canEditCanvas.value) {
        return
    }
    const edge = canvasEdges.value.find((item) => item.id === edgeId)
    if (!edge) return
    editingEdgeId.value = edgeId
    editingEdgeLabel.value = edge.label || ''
    isEdgeLabelDialogOpen.value = true
}

function handleEdgeLabelConfirm(newLabel: string) {
    if (!canEditCanvas.value) {
        editingEdgeId.value = null
        editingEdgeLabel.value = ''
        return
    }
    if (editingEdgeId.value) {
        yjsEdges.updateEdge(editingEdgeId.value, { label: newLabel })
        toast.success(t('canvas.toast.edgeLabelUpdated'))
    }
    editingEdgeId.value = null
    editingEdgeLabel.value = ''
}

function handleCursorMove(cursorData: { x: number; y: number }) {
    awareness.updateCursor(cursorData.x, cursorData.y)
}

function handleCursorLeave() {
    awareness.clearCursor()
}

function handleMindmapHoveredNodeChange(nodeId: string | null) {
    awareness.updateHoveredNode(nodeId)
}

function handleStageTransform(transform: { scale: number; x: number; y: number }) {
    stageScale.value = transform.scale
    stagePosition.value = { x: transform.x, y: transform.y }
}

function handleRenderStats(stats: { visibleNodes?: number; visibleEdges?: number }) {
    updatePerformanceRenderStats(stats)
}

function handleContentUpdate(nodeId: string, data: string) {
    if (!canEditCanvas.value) {
        return
    }
    yjsNodes.updateNodeContent(nodeId, data)
}

function handleTextSelectionChange(nodeId: string, position: number, selectionEnd: number) {
    const text = yjsNodes.getNodeText(nodeId)
    if (!text) return
    awareness.updateRelativeTextCursor(nodeId, text, position, selectionEnd)
}

function cloneNodeForClipboard(node: any) {
    return {
        id: node.id,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        fill: node.rectConfig?.fill || '#667eea',
        stroke: node.rectConfig?.stroke || '#5568d3',
        shape: node.shape || 'rect',
        rotation: node.rotation || 0,
        zIndex: node.zIndex || 0,
        content: JSON.parse(JSON.stringify(node.content || { kind: 'blank', data: '' }))
    }
}

async function handleNodesCopy(nodeIds: string[]) {
    return handleObjectsCopy({ nodeIds, edgeIds: [] })
}

async function handleObjectsCopy(selection: CanvasObjectSelection) {
    const selected = getSelectionObjects(canvasNodes.value, canvasEdges.value, selection)
    const nodes = selected.nodes.map(cloneNodeForClipboard)
    const edges = selected.edges.map((edge) => ({
        ...edge,
        points: undefined,
        controlPoints: undefined
    }))
    if (!nodes.length && !edges.length) return
    const payload = JSON.stringify({ version: 1, nodes, edges })
    try {
        await navigator.clipboard.writeText(payload)
        toast.success(t('canvas.toast.copied'))
    } catch (error) {
        console.warn('[Canvas] Clipboard copy failed:', error)
        toast.error(t('canvas.toast.copyFailed'))
    }
}

function createDuplicatedNodes(
    nodes: any[],
    edges: any[] = [],
    offset: number | { x: number; y: number } = 24
) {
    const offsetX = typeof offset === 'number' ? offset : offset.x
    const offsetY = typeof offset === 'number' ? offset : offset.y
    const idMap = new Map<string, string>()
    nodes.forEach((node) =>
        idMap.set(node.id, `node-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    )
    nodes.forEach((node) => {
        const id = idMap.get(node.id)
        if (!id) return
        yjsNodes.createNode({
            id,
            x: (Number(node.x) || 0) + offsetX,
            y: (Number(node.y) || 0) + offsetY,
            width: Number(node.width) || 180,
            height: Number(node.height) || 120,
            fill: node.fill || '#667eea',
            stroke: node.stroke || '#5568d3',
            shape: node.shape || 'rect',
            rotation: Number(node.rotation) || 0,
            zIndex: Number(node.zIndex) || 0,
            content: JSON.parse(JSON.stringify(node.content || { kind: 'blank', data: '' }))
        })
    })
    const availableNodeIds = new Set([
        ...canvasNodes.value.map((node) => node.id),
        ...idMap.values()
    ])
    const remappedEdges = remapSelectionEdges(edges, idMap, availableNodeIds)
    remappedEdges.forEach((edge) => {
        const { id: _id, points: _points, controlPoints: _controlPoints, ...edgeData } = edge
        yjsEdges.createEdge(edgeData)
    })
    return nodes.length + remappedEdges.length
}

function handleNodesDuplicate(nodeIds: string[]) {
    return handleObjectsDuplicate({ nodeIds, edgeIds: [] })
}

function handleObjectsDuplicate(selection: CanvasObjectSelection) {
    if (!canEditCanvas.value) return
    const selected = getSelectionObjects(canvasNodes.value, canvasEdges.value, selection)
    yjs.doc.transact(() =>
        createDuplicatedNodes(selected.nodes.map(cloneNodeForClipboard), selected.edges)
    )
}

function handleObjectsDelete(selection: CanvasObjectSelection) {
    if (!canEditCanvas.value) return
    yjs.doc.transact(() => {
        handleEdgeDelete(selection.edgeIds)
        handleNodeDelete(selection.nodeIds)
    })
}

async function handleCanvasPaste(point?: { x: number; y: number }) {
    if (!canEditCanvas.value) return
    try {
        const raw = await navigator.clipboard.readText()
        const parsed = JSON.parse(raw)
        if (
            !Array.isArray(parsed?.nodes) ||
            !parsed.nodes.every((node: any) => node && typeof node.id === 'string') ||
            (parsed.edges !== undefined && !Array.isArray(parsed.edges))
        )
            throw new Error('Invalid canvas clipboard payload')
        const edges = (parsed.edges || []).filter(
            (edge: any) =>
                edge &&
                typeof edge.id === 'string' &&
                typeof edge.sourceId === 'string' &&
                typeof edge.targetId === 'string'
        )
        if (!parsed.nodes.length && !edges.length) return
        // Move the selection as one group: the copied nodes' top-left is the
        // right-click world coordinate; edge endpoint remapping stays intact.
        const offset =
            point && Number.isFinite(point.x) && Number.isFinite(point.y) && parsed.nodes.length
                ? {
                      x:
                          point.x -
                          Math.min(...parsed.nodes.map((node: any) => Number(node.x) || 0)),
                      y: point.y - Math.min(...parsed.nodes.map((node: any) => Number(node.y) || 0))
                  }
                : 0
        let pasted = 0
        yjs.doc.transact(() => {
            pasted = createDuplicatedNodes(parsed.nodes, edges, offset)
        })
        if (pasted) toast.success(t('canvas.toast.pasted', { count: pasted }))
    } catch (error) {
        console.warn('[Canvas] Clipboard paste ignored:', error)
        toast.error(t('canvas.toast.pasteFailed'))
    }
}

function openNodeEditor(nodeId: string) {
    const node = canvasNodes.value.find((item) => item.id === nodeId)
    if (!node) return false

    const kind = node.content?.kind || 'blank'
    if (kind === 'blank') return false

    const plugin = pluginRegistry.get(kind)
    if (!plugin?.meta?.editable) return false
    if (plugin.onDblClick?.(node.content)) return false
    editorAiSuspended.value = false
    editorAiOpen.value = false
    selectingAiSource = null

    editingNodeId.value = null
    editingCustomNodeId.value = null

    if (plugin.editor) {
        editingCustomNodeId.value = nodeId
    } else if (kind === 'markdown' || kind === 'text') {
        editingNodeId.value = nodeId
    } else {
        return false
    }

    return true
}

function getNodeImageAssetId(node: any) {
    const metadata = node.content?.metadata || {}
    const explicitId = typeof metadata.assetId === 'string' ? metadata.assetId : ''
    if (explicitId) return explicitId

    const path = String(node.content?.data || '').replace(/^constella:\/?/, '/')
    const match =
        path.match(/\/rooms\/([^/]+)\/assets\/([^/?#]+)/) ||
        path.match(/\/uploads\/assets\/([^/]+)\/([^/?#]+)/)
    if (match?.[1] !== props.roomId) return ''
    return (match[2] || '').replace(/\.[a-z0-9]+$/i, '')
}

function handleNodeDblClick(nodeId: string) {
    const node = canvasNodes.value.find((item) => item.id === nodeId)
    if (!node) return false
    if (node?.content?.kind === 'image') {
        const metadata = node.content.metadata || {}
        const assetId = getNodeImageAssetId(node)
        if (assetId) {
            // The room catalogue already refreshes in the background. Prefer
            // its current revision without an additional request on open.
            activeImage.value = resolveImageViewerAsset(assetId, metadata, roomAssets.value)
            return true
        }
        return false
    }
    return openNodeEditor(nodeId)
}

function handleJumpToNode(nodeId: string) {
    const node = canvasNodes.value.find((item) => item.id === nodeId)
    if (!node) return

    openNodeEditor(nodeId)
    nextTick(() => {
        canvasStageRef.value?.focusNode?.(nodeId)
    })
}

function handleCustomEditorUpdate(nodeId: string, contentPatch: Record<string, unknown>) {
    if (
        !isRoomReady.value ||
        editingCustomNode.value?.id !== nodeId ||
        !editingCustomPlugin.value?.editor
    )
        return
    if (!canEditCanvas.value) {
        editingCustomNodeId.value = null
        return
    }
    yjsNodes.updateNode(nodeId, { content: contentPatch } as any)
    editingCustomNodeId.value = null
}

function handleCloseEditor() {
    editingNodeId.value = null
    editorAiOpen.value = false
    editorAiSuspended.value = false
    selectingAiSource = null
}

function handleNodeKindChange(nodeId: string, kind: string) {
    if (!canEditCanvas.value) {
        return
    }
    yjsNodes.updateNodeKind(nodeId, kind)
}

function handleNodePropertyChange(nodeId: string, property: string, value: unknown) {
    if (!canEditCanvas.value) {
        return
    }
    yjsNodes.updateNode(nodeId, { [property]: value } as any)
}

function handleNodeDisplayModeChange(nodeId: string, displayMode: string) {
    if (!canEditCanvas.value) {
        return
    }
    yjsNodes.updateNodeDisplayMode(nodeId, displayMode as any)
}

function handleNodeContentMetadataChange(nodeId: string, key: string, value: unknown) {
    if (!canEditCanvas.value) {
        return
    }
    const node = canvasNodes.value.find((item) => item.id === nodeId)
    if (!node?.content) return

    const nextValue = key === 'fontSize' ? Math.max(10, Math.min(48, Number(value) || 14)) : value

    yjsNodes.updateNode(nodeId, {
        content: {
            ...node.content,
            metadata: {
                ...(node.content.metadata || {}),
                [key]: nextValue
            }
        }
    } as any)
}

function handleNodeZIndexChange(nodeId: string, action: 'top' | 'bottom' | 'up' | 'down') {
    if (!canEditCanvas.value) {
        return
    }
    const allZIndexes = canvasNodes.value.map((node) => node.zIndex || 0)
    const currentNode = canvasNodes.value.find((node) => node.id === nodeId)
    if (!currentNode) return

    const currentZ = currentNode.zIndex || 0
    let newZ = currentZ

    switch (action) {
        case 'top':
            newZ = Math.max(...allZIndexes, currentZ) + 1
            break
        case 'bottom':
            newZ = Math.min(...allZIndexes, currentZ) - 1
            break
        case 'up': {
            const higherZs = allZIndexes.filter((z) => z > currentZ)
            newZ = higherZs.length > 0 ? Math.min(...higherZs) + 1 : currentZ + 1
            break
        }
        case 'down': {
            const lowerZs = allZIndexes.filter((z) => z < currentZ)
            newZ = lowerZs.length > 0 ? Math.max(...lowerZs) - 1 : currentZ - 1
            break
        }
    }

    yjsNodes.updateNode(nodeId, { zIndex: newZ } as any)
}

function handleUndo() {
    if (!canEditCanvas.value) {
        return
    }
    yjsNodes.undo()
}

function handleRedo() {
    if (!canEditCanvas.value) {
        return
    }
    yjsNodes.redo()
}

function togglePanel() {
    isPanelCollapsed.value = !isPanelCollapsed.value
}

function updateCanvasAreaSize() {
    canvasAreaSize.value = {
        width: canvasAreaRef.value?.clientWidth || 0,
        height: canvasAreaRef.value?.clientHeight || 0
    }
}

let canvasAreaResizeObserver: ResizeObserver | null = null
let themeObserver: MutationObserver | null = null

function observeCanvasArea(element: HTMLElement | null) {
    canvasAreaResizeObserver?.disconnect()
    canvasAreaResizeObserver = null
    updateCanvasAreaSize()
    if (element && typeof ResizeObserver !== 'undefined') {
        canvasAreaResizeObserver = new ResizeObserver(updateCanvasAreaSize)
        canvasAreaResizeObserver.observe(element)
    }
}

// The room loads asynchronously, so the conditional canvas area can appear
// after this view's onMounted hook has already run.
watch(canvasAreaRef, observeCanvasArea, { flush: 'post' })

function closeChatOnOutsidePointer(event: PointerEvent): void {
    if (isChatPanelOpen.value && isOutsideRoomChatPointer(event)) isChatPanelOpen.value = false
}

let cancelEditorWarmup: (() => void) | undefined
let cancelStartupReveal: (() => void) | undefined
onMounted(() => {
    if (useRoomAi && aiRoomTasks.requestedRoom.value === props.roomId) {
        showAiPanel()
        aiRoomTasks.acknowledgeOpen()
    }
    window.addEventListener('settings-updated', handleSettingsUpdated)
    window.addEventListener('auth-cleared', clearAiSession)
    window.addEventListener('constella-open-ai-task', openAiRoomTask)
    document.addEventListener('pointerdown', closeChatOnOutsidePointer, true)
    appPreferences.value = readCanvasAppPreferences()
    const warm = () => {
        cancelEditorWarmup = scheduleMarkdownEditorWarmup({ delayMs: 250, timeoutMs: 1400 })
    }
    if (window.__CONSTELLA_STARTUP__)
        cancelStartupReveal = window.__CONSTELLA_STARTUP__.whenRevealed(warm)
    else void nextTick(() => requestAnimationFrame(warm))

    updateTheme()
    updateCanvasAreaSize()

    if (typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', updateCanvasAreaSize)
    }

    themeObserver = new MutationObserver(updateTheme)
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
    })
})

onUnmounted(() => {
    aiViewDisposed = true
    aiObservedDoc?.off('update', aiWorkspace.checkSources)
    if (!useRoomAi) aiWorkspace.dispose()
    window.removeEventListener('auth-cleared', clearAiSession)
    window.removeEventListener('constella-open-ai-task', openAiRoomTask)
    document.removeEventListener('pointerdown', closeChatOnOutsidePointer, true)
    cancelStartupReveal?.()
    cancelEditorWarmup?.()
    window.removeEventListener('settings-updated', handleSettingsUpdated)
    canvasAreaResizeObserver?.disconnect()
    canvasAreaResizeObserver = null
    window.removeEventListener('resize', updateCanvasAreaSize)

    themeObserver?.disconnect()
    themeObserver = null
})
</script>

<style scoped>
.canvas-view {
    width: 100%;
    height: 100%;
    background: var(--canvas-bg);
    position: relative;
    overflow: hidden;
    transition: background-color 0.3s ease;
}

.tutorial-hint {
    position: absolute;
    z-index: 80;
    bottom: 22px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 12px;
    width: max-content;
    max-width: calc(100% - 32px);
    padding: 9px 15px;
    background: var(--canvas-toolbar-bg);
    color: var(--text-primary);
    border: 1px solid var(--border-color);
    border-radius: 18px;
    box-shadow: var(--shadow-md);
    font-size: 14px;
    line-height: 1.5;
}
.tutorial-hint button {
    flex-shrink: 0;
    background: transparent;
    color: var(--color-primary);
    font-size: 13px;
    padding: 6px 0;
}
.tutorial-hint button:hover {
    text-decoration: underline;
}
@media (max-width: 1120px) {
    .tutorial-hint {
        bottom: 78px;
    }
}

.assistant-enabled-layer {
    position: fixed;
    inset: 0;
    z-index: 90;
    pointer-events: none;
}
.assistant-enabled-layer.is-editor-layer {
    z-index: 3600;
}
.assistant-enabled-layer .canvas-assistant-orb,
.assistant-enabled-layer .canvas-assistant {
    pointer-events: auto;
}
.assistant-enabled-layer.assistant-enabled-leave-active
    :is(.canvas-assistant-orb, .canvas-assistant) {
    pointer-events: none;
}
.assistant-enabled-enter-active,
.assistant-enabled-leave-active {
    transition: opacity 160ms ease;
}
.assistant-enabled-enter-from,
.assistant-enabled-leave-to {
    opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
    .assistant-enabled-enter-active,
    .assistant-enabled-leave-active {
        transition-duration: 1ms;
    }
}

.canvas-area {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    overflow: hidden;
    background: var(--canvas-bg);
    isolation: isolate;
}

.canvas-mode-surface {
    position: absolute;
    inset: 0;
}

.canvas-content-layer {
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
}

.canvas-mode-enter-active,
.canvas-mode-leave-active {
    transition: opacity 180ms ease;
}

.canvas-mode-enter-from,
.canvas-mode-leave-to {
    opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
    .canvas-mode-enter-active,
    .canvas-mode-leave-active {
        transition-duration: 1ms;
    }
}

.canvas-state {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    z-index: 200;
}

.canvas-state-card {
    min-width: 280px;
    max-width: 420px;
    padding: 24px;
    border-radius: 20px;
    background: rgba(255, 255, 255, 0.92);
    border: 1px solid var(--border-color);
    box-shadow: var(--shadow-lg);
    text-align: center;
}

html[data-theme='dark'] .canvas-state-card {
    background: rgba(24, 24, 24, 0.92);
}

.canvas-state-title {
    color: var(--text-primary);
    font-size: 16px;
    font-weight: 600;
}

.canvas-state-actions {
    display: flex;
    justify-content: center;
    gap: 12px;
    margin-top: 16px;
}

.canvas-state-btn {
    padding: 10px 18px;
    border: none;
    border-radius: 10px;
    background: var(--color-primary);
    color: #fff;
    cursor: pointer;
}

.canvas-state-btn.secondary {
    background: var(--bg-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-color);
}

@media (max-width: 768px) {
}
</style>
