import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { ForceDirectedEngine } from './ForceDirectedEngine'
import {
  DEFAULT_FORCE_SETTINGS,
  type ForceEngineStatus,
  type ForceSettings,
  type MindmapLink,
  type MindmapNode,
  type MindmapNodeId,
  type RuntimeMindmapNode,
} from './types'

/**
 * Vue 与纯 TypeScript 引擎之间的适配层。
 * 组件销毁时会取消动画帧并清理监听器，避免路由切换后的后台模拟。
 */
export function useForceMindmap(
  initialNodes: MindmapNode[],
  initialLinks: MindmapLink[],
  initialSettings: Partial<ForceSettings> = {},
  onFrame?: (nodes: RuntimeMindmapNode[]) => void,
) {
  const settings = reactive<ForceSettings>({
    ...DEFAULT_FORCE_SETTINGS,
    ...initialSettings,
  })
  const engine = new ForceDirectedEngine(initialNodes, initialLinks, settings)
  const nodes = shallowRef(engine.getNodes())
  // Topology changes replace this array. The frame renderer only reads links;
  // deep proxies add thousands of property traps without any reactive writes.
  const links = shallowRef(engine.getLinks())
  const status = ref<ForceEngineStatus>(engine.getStatus().status)
  const alpha = ref(0)
  const running = computed(() => status.value !== 'paused')
  const settled = computed(() => status.value === 'stable')

  const stopTick = engine.onTick((nextNodes) => {
    if (nodes.value !== nextNodes) nodes.value = nextNodes
    onFrame?.(nextNodes)
  })
  const stopStatus = engine.onStatus((snapshot) => {
    status.value = snapshot.status
    alpha.value = snapshot.alpha
  })

  watch(
    settings,
    (nextSettings) => engine.setSettings({ ...nextSettings }),
    { deep: true },
  )

  function setData(nextNodes: MindmapNode[], nextLinks: MindmapLink[]): void {
    links.value = nextLinks.map((link) => ({ ...link }))
    engine.setData(nextNodes, nextLinks, true)
  }

  function reset(nextNodes: MindmapNode[], nextLinks: MindmapLink[]): void {
    links.value = nextLinks.map((link) => ({ ...link }))
    engine.setData(nextNodes, nextLinks, false)
    engine.reheat(1)
  }

  function play(): void {
    engine.play()
  }

  function pause(): void {
    engine.pause()
  }

  function reheat(amount = 0.6): void {
    engine.reheat(amount)
  }

  function setLayoutTargets(
    targets: ReadonlyMap<MindmapNodeId, { x: number; y: number }> | null,
    strength = 0,
    reheatAmount = 1,
  ): void {
    engine.setLayoutTargets(targets, strength, reheatAmount)
  }

  function pinNode(id: MindmapNodeId, x: number, y: number): void {
    engine.pinNode(id, x, y)
  }

  function movePinnedNode(id: MindmapNodeId, x: number, y: number): void {
    engine.movePinnedNode(id, x, y)
  }

  function movePinnedNodes(updates: readonly { id: MindmapNodeId; x: number; y: number }[]): void {
    engine.movePinnedNodes(updates)
  }

  function releaseNode(id: MindmapNodeId): void {
    engine.releaseNode(id)
  }

  /** 返回可安全写入 Constella/Yjs 的数据，不含速度与拖拽固定点。 */
  function getPersistentNodes(): MindmapNode[] {
    return engine.getNodes().map((runtimeNode) => {
      const { vx: _vx, vy: _vy, fx: _fx, fy: _fy, ...node } = runtimeNode
      return node
    })
  }

  onUnmounted(() => {
    stopTick()
    stopStatus()
    engine.destroy()
  })

  return {
    nodes,
    links,
    settings,
    status,
    alpha,
    running,
    settled,
    setData,
    reset,
    play,
    pause,
    reheat,
    setLayoutTargets,
    pinNode,
    movePinnedNode,
    movePinnedNodes,
    releaseNode,
    getPersistentNodes,
  }
}
