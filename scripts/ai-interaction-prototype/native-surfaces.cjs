// Demo-only adaptations for both the original and formally integrated surfaces.
function replace(source, expected, replacement, file) {
    if (!source.includes(expected)) throw Error('Surface transform no longer matches ' + file);
    return source.replace(expected, replacement);
}

function nativeSurface(source, file) {
    const imported =
        "import SurfaceTransition from '/scripts/ai-interaction-prototype/SurfaceTransition.vue'\n";
    if (source.includes('<SurfaceTransition')) {
        source = replace(
            source,
            "import SurfaceTransition from '@/components/base/SurfaceTransition.vue'",
            imported.trimEnd(),
            file,
        );
        return source
            .replaceAll('property-panel-trigger', 'prototype-property-trigger')
            .replaceAll('canvas-properties-panel', 'prototype-properties-panel')
            .replaceAll('canvas-room-chat-panel', 'prototype-room-chat-panel')
            .replaceAll('.canvas-room-chat', '.prototype-room-chat');
    }
    if (file.endsWith('/components/canvas/RightPanel.vue')) {
        const original =
            "<div class=\"right-panel\" :class=\"{ collapsed: isCollapsed, 'is-mindmap': workspaceMode === 'mindmap', 'ai-expanded': activePanel === 'ai' && aiExpanded }\">";
        const folded = /        <template v-if="isCollapsed">([^]*?)        <\/template>/;
        const match = folded.exec(source);
        if (!match) throw Error('Missing collapsed panel entry in ' + file);
        const button = match[1]
            .trim()
            .replace(
                'class="collapse-btn-standalone"',
                'class="collapse-btn-standalone prototype-property-trigger" :aria-expanded="!isCollapsed" :data-surface-open="!isCollapsed ? \'\' : undefined" aria-controls="prototype-properties-panel" aria-label="展开属性面板"',
            );
        source = replace(source, original, '', file);
        source = source.replace(
            folded,
            button +
                '\n<SurfaceTransition :open="!isCollapsed" origin=".prototype-property-trigger" name="properties" symbol="svg" destination=".collapse-btn-inline svg" @toggle="$emit(\'toggle-collapse\')">\n' +
                original
                    .replace(
                        'class="right-panel"',
                        'v-show="!isCollapsed" id="prototype-properties-panel" class="right-panel" role="region" aria-label="属性面板" :aria-hidden="isCollapsed" tabindex="-1" @keydown.esc.stop="$emit(\'toggle-collapse\')"',
                    )
                    .replace('collapsed: isCollapsed, ', ''),
        );
        source = replace(
            source,
            '<div v-else class="panel-container">',
            '<div class="panel-container">',
            file,
        );
        source = replace(
            source,
            '    </div>\n</template>',
            '    </div>\n</SurfaceTransition>\n</template>',
            file,
        );
        return replace(source, '<script setup>\n', '<script setup>\n' + imported, file);
    }
    if (file.endsWith('/components/canvas/ChatPanel.vue')) {
        source = replace(
            source,
            '<Transition name="panel-slide">',
            '<SurfaceTransition :open="modelValue" origin=".prototype-room-chat" name="room-chat" symbol="svg" destination=".chat-panel-glyph" @toggle="$emit(\'update:modelValue\', !modelValue)">',
            file,
        );
        source = replace(source, '</Transition>', '</SurfaceTransition>', file);
        source = replace(
            source,
            '<div v-if="modelValue" class="chat-panel">',
            '<div v-show="modelValue" id="prototype-room-chat-panel" class="chat-panel" role="region" aria-label="房间聊天" :aria-hidden="!modelValue" tabindex="-1" @keydown.esc.stop="$emit(\'update:modelValue\', false)">',
            file,
        );
        source = replace(
            source,
            '<span class="title">',
            '<span class="title"><svg class="chat-panel-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a8 8 0 0 1-8 8H4l1.8-3.7A8 8 0 1 1 20 11.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>',
            file,
        );
        source = replace(
            source,
            'class="close-btn"',
            'class="close-btn" aria-label="收起房间聊天"',
            file,
        );
        return replace(
            source,
            '<script setup lang="ts">\n',
            '<script setup lang="ts">\n' + imported,
            file,
        );
    }
    return source;
}

module.exports = { nativeSurface };
