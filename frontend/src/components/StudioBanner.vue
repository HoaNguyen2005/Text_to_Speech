<script setup>
import UiIcon from './UiIcon.vue';
defineProps({ title: String, description: String, eyebrow: String, icon: { type: String, default: 'wave' } });
</script>

<template>
  <header class="studio-banner" aria-labelledby="workspace-title">
    <div class="banner-copy">
      <p v-if="eyebrow" class="eyebrow"><UiIcon :name="icon" />{{ eyebrow }}</p>
      <h1 id="workspace-title">{{ title }}</h1>
      <p v-if="description" class="banner-description">{{ description }}</p>
    </div>
    <div v-if="$slots.default" class="banner-actions"><slot /></div>
  </header>
</template>
