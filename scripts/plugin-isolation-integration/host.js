import { mountCanvas } from '../plugin-isolation-prototype/canvas.js'
import { createMockTask } from '../plugin-isolation-prototype/mockTask.js'
import { registerPlugins, reloadPlugins } from '@/plugins/register'
import { pluginRegistry } from '@/plugins'
import {
    installPluginPackage, addDevelopmentPlugin, setInstalledPluginEnabled, setDevelopmentPluginEnabled
} from '@/plugins/installed'

localStorage.setItem('settings', JSON.stringify({ developerMode: true }))
window.integrationReady = mountCanvas().then(async canvas => {
    await registerPlugins()
    const simulation = createMockTask(canvas)
    window.integration = {
        canvas,
        state: simulation.state,
        click: action => action === 'reload' ? reloadPlugins() : simulation.actions[action](),
        async load(source, location) {
            const load = source === 'installed' ? installPluginPackage : addDevelopmentPlugin
            const record = await load(location)
            await reloadPlugins()
            return record
        },
        async enable(source, enabled) {
            const setEnabled = source === 'installed' ? setInstalledPluginEnabled : setDevelopmentPluginEnabled
            await setEnabled('dev.constella.notice-card', enabled)
            await reloadPlugins()
        },
        errors: () => ['installed', 'development'].flatMap(source => pluginRegistry.getPluginDiagnostics(source))
            .filter(diagnostic => diagnostic.severity === 'error').map(diagnostic => diagnostic.stage)
    }
})
