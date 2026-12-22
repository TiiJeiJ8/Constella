export const ABOUT_FEATURES = [
    { key: 'structuredCanvas', iconKey: 'canvas' },
    { key: 'collaboration', iconKey: 'collab' },
    { key: 'roomPermissions', iconKey: 'permissions' },
    { key: 'lanDiscovery', iconKey: 'network' },
    { key: 'graphView', iconKey: 'graph' },
    { key: 'aiAssistant', iconKey: 'assistant' },
    { key: 'pluginsExport', iconKey: 'plugins' }
] as const

export type AboutFeatureKey = (typeof ABOUT_FEATURES)[number]['key']
