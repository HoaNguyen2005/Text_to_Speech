<script setup>
import { computed } from 'vue';

const PRESETS = {
  sm: { key: 'sm', count: 12, w: 7.5, h: 32, rx: 3.75, y: 4, spinDur: '6s', waveDur: '1.8s', waveSec: 1.8, guide: false },
  md: { key: 'md', count: 20, w: 4.5, h: 26, rx: 2.25, y: 3, spinDur: '9s', waveDur: '2.2s', waveSec: 2.2, guide: true },
  lg: { key: 'lg', count: 30, w: 3.2, h: 23, rx: 1.6, y: 2, spinDur: '12s', waveDur: '2.4s', waveSec: 2.4, guide: true }
};

const props = defineProps({
  size: {
    type: String,
    default: 'sm',
    validator: value => value === 'sm' || value === 'md' || value === 'lg'
  }
});

const preset = computed(() => PRESETS[props.size] || PRESETS.sm);
const bars = computed(() => {
  const { count, waveSec } = preset.value;
  return Array.from({ length: count }, (_, i) => ({
    angle: (i * 360) / count,
    delay: `${((i / count) * waveSec - waveSec).toFixed(3)}s`
  }));
});
</script>

<template>
  <span
    class="loading-ring"
    :class="`is-${preset.key}`"
    :style="{ '--ring-spin-dur': preset.spinDur, '--ring-wave-dur': preset.waveDur }"
    aria-hidden="true"
  >
    <svg class="loading-ring-svg" viewBox="0 0 104 104" focusable="false">
      <circle v-if="preset.guide" class="ring-guide" cx="52" cy="52" r="34" />
      <g class="ring-rotor">
        <g v-for="(bar, i) in bars" :key="i" :transform="`rotate(${bar.angle} 52 52)`">
          <rect
            class="ring-bar"
            :x="52 - preset.w / 2"
            :y="preset.y"
            :width="preset.w"
            :height="preset.h"
            :rx="preset.rx"
            :style="{ animationDelay: bar.delay }"
          />
        </g>
      </g>
    </svg>
  </span>
</template>

<style scoped>
.loading-ring {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  vertical-align: middle;
}
.loading-ring.is-sm {
  width: 18px;
  height: 18px;
}
.loading-ring.is-md {
  width: 44px;
  height: 44px;
}
.loading-ring.is-lg {
  width: 76px;
  height: 76px;
}

.loading-ring-svg {
  width: 100%;
  height: 100%;
  display: block;
  overflow: visible;
}

.ring-guide {
  fill: none;
  stroke: var(--line, currentColor);
  stroke-width: 1.4;
  opacity: 0.7;
}

.ring-rotor {
  transform-origin: 52px 52px;
  animation: loading-ring-spin var(--ring-spin-dur) linear infinite;
}

.ring-bar {
  fill: currentColor;
  transform-box: fill-box;
  transform-origin: 50% 73%;
  animation: loading-ring-wave var(--ring-wave-dur) ease-in-out infinite;
}

@keyframes loading-ring-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes loading-ring-wave {
  0%, 100% {
    transform: scaleY(0.25);
    opacity: 0.38;
  }
  14% {
    transform: scaleY(1);
    opacity: 1;
  }
  28% {
    transform: scaleY(0.34);
    opacity: 0.48;
  }
  47% {
    transform: scaleY(0.76);
    opacity: 0.82;
  }
  63% {
    transform: scaleY(0.25);
    opacity: 0.38;
  }
  79% {
    transform: scaleY(0.88);
    opacity: 0.92;
  }
  92% {
    transform: scaleY(0.3);
    opacity: 0.44;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ring-rotor,
  .ring-bar {
    animation: none;
  }
  .ring-bar {
    transform: scaleY(0.45);
    opacity: 0.65;
  }
  .ring-rotor > g:nth-child(3n) .ring-bar {
    transform: scaleY(0.88);
    opacity: 0.95;
  }
  .ring-rotor > g:nth-child(5n) .ring-bar {
    transform: scaleY(0.68);
    opacity: 0.8;
  }
}
</style>
