<template></template>

<script setup>
import { watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

// The HTML-owned controls exist before Vue and deliberately live for the whole
// page. This adapter only keeps their labels in sync with application locale.
watchEffect(() => {
    window.__CONSTELLA_WINDOW_CHROME__?.setLabels({
        minimize: t('window.minimize'),
        maximize: t('window.maximize'),
        restore: t('window.restore'),
        close: t('window.close')
    })
})
</script>
