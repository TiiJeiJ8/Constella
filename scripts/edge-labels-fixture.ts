import { createApp, h, reactive, nextTick } from 'vue'
import { Stage, Layer } from 'vue-konva'
import EdgeRenderer from '../src/components/canvas/EdgeRenderer.vue'

const state = reactive({ label: '验收目标', scale: 1.33, x: 360, y: 70 })
let stageRef: any
const app = createApp({
    render: () => h(Stage, {
        ref: (value: any) => { stageRef = value },
        config: { width: 1100, height: 360, scaleX: state.scale, scaleY: state.scale }
    }, () => h(Layer, {}, () => h(EdgeRenderer, {
        edge: { id: 'test-edge', label: state.label, color: '#64748b', colorMode: 'custom', strokeWidth: 2, startArrow: 'none', endArrow: 'none' } as any,
        routeGeometry: { path: 'M 20 ' + state.y + ' L 700 ' + state.y, labelPoint: { x: state.x, y: state.y } } as any,
        stageScale: state.scale
    })))
})
app.mount('#app')

export async function inspect(label: string, scale = 1.33) {
    state.label = label
    state.scale = scale
    await nextTick()
    await new Promise(requestAnimationFrame)
    const stage = stageRef.getNode()
    stage.draw()
    const text = stage.findOne('Text'), background = stage.findOne('Rect')
    if (!text) return { hidden: true }
    const parent = text.getParent()
    return {
        label: text.text(), lineCount: text.textArr.length,
        text: text.getClientRect({ relativeTo: parent }),
        background: background.getClientRect({ relativeTo: parent }),
        anchor: parent.position(),
        screenText: text.getClientRect(), screenBackground: background.getClientRect()
    }
}

export function move() { state.x = 410; state.y = 90 }
export function close() { app.unmount() }
