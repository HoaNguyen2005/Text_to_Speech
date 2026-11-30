<script setup>
import FloatingLines from './vue-bits/FloatingLines.vue';

defineProps({ paused: Boolean, dark: Boolean, compact: Boolean });
defineEmits(['ready', 'unavailable']);
const desktop = [4, 6, 4], mobile = [2, 3, 2], distances = [6, 5, 6];
const lightPalette = ['#222220', '#6b6b64', '#b9382c'];
const darkPalette = ['#e26356', '#8a8a82', '#4a4a44'];
</script>

<template>
  <FloatingLines class="studio-lines" :class="{ 'studio-lines-dark': dark }"
    :paused="paused" :lines-gradient="dark ? darkPalette : lightPalette"
    :line-count="compact ? mobile : desktop" :line-distance="distances"
    :animation-speed=".45" :interactive="!compact" :bend-radius="2.5" :bend-strength="-.8"
    :mouse-damping=".1" :parallax="!compact" :parallax-strength=".11"
    @ready="$emit('ready')" @unavailable="$emit('unavailable')" />
</template>

<style scoped>
.studio-lines { opacity: .16; }
.studio-lines-dark { opacity: .18; }
</style>
