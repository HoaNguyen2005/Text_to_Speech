<script setup>
import { computed } from 'vue';

let nextOrbUid = 0;

const props = defineProps({
  seed: { type: String, default: '' },
  playing: { type: Boolean, default: false }
});

const uid = `vorb-${++nextOrbUid}`;

const ORB_PALETTES = [
  { p1: '#b43424', p2: '#e07a5f', ink: '#6e1e14', soft: '#f9d8ce', glow: 'rgb(180 52 36 / 38%)' },
  { p1: '#3d7059', p2: '#7ca892', ink: '#1e4232', soft: '#cfe2d6', glow: 'rgb(61 112 89 / 38%)' },
  { p1: '#2f6578', p2: '#6b9fb0', ink: '#173844', soft: '#cde0e8', glow: 'rgb(47 101 120 / 38%)' },
  { p1: '#c27d28', p2: '#e2ad5e', ink: '#613c0e', soft: '#f2dec0', glow: 'rgb(194 125 40 / 38%)' },
  { p1: '#3c5378', p2: '#738cb3', ink: '#1e2c44', soft: '#cfd9ea', glow: 'rgb(60 83 120 / 38%)' },
  { p1: '#7d4462', p2: '#b37997', ink: '#461f34', soft: '#e8cedb', glow: 'rgb(125 68 98 / 38%)' },
  { p1: '#c45b35', p2: '#e59472', ink: '#6e2d16', soft: '#f5d4c4', glow: 'rgb(196 91 53 / 38%)' },
  { p1: '#6e4e3a', p2: '#a6826b', ink: '#3d281c', soft: '#dfd2c7', glow: 'rgb(110 78 58 / 38%)' },
  { p1: '#636e3b', p2: '#9aa468', ink: '#343b1b', soft: '#dfe4c7', glow: 'rgb(99 110 59 / 38%)' },
  { p1: '#b84b44', p2: '#e3877d', ink: '#6b221e', soft: '#f7d5d1', glow: 'rgb(184 75 68 / 38%)' }
];

function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seedStr) {
  let a = fnv1a(seedStr) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildWavePath(yMid, amp) {
  let d = `M -32 ${yMid.toFixed(1)} Q -24 ${(yMid - amp).toFixed(1)}, -16 ${yMid.toFixed(1)}`;
  for (let x = 0; x <= 128; x += 16) {
    d += ` T ${x} ${yMid.toFixed(1)}`;
  }
  return d;
}

const orb = computed(() => {
  const rng = makeRng(`${props.seed || 'default'}:orb`);
  const palette = ORB_PALETTES[Math.floor(rng() * ORB_PALETTES.length)];
  const rot = Math.round(rng() * 360);
  const cx1 = 22 + Math.round(rng() * 36);
  const cy1 = 20 + Math.round(rng() * 36);
  const cx2 = 16 + Math.round(rng() * 48);
  const cy2 = 24 + Math.round(rng() * 36);
  const rOrb = 20 + Math.round(rng() * 10);
  const motif = Math.floor(rng() * 3);

  const data = { palette, rot, cx1, cy1, cx2, cy2, rOrb, motif };

  if (motif === 0) {
    data.bars = Array.from({ length: 5 }, (_, i) => {
      const h = 14 + Math.round(rng() * 16);
      return {
        x: 24 + i * 7,
        y: (40 - h / 2).toFixed(1),
        h,
        opacity: (0.76 + (i % 2) * 0.2).toFixed(2)
      };
    });
  } else if (motif === 1) {
    const innerR = 13 + Math.round(rng() * 4);
    data.innerR = innerR;
    data.midR = innerR + 9;
    data.arcRot = Math.round(rng() * 180);
  } else {
    const amp = 7 + Math.round(rng() * 6);
    const yMid = 37 + Math.round(rng() * 6);
    data.path1 = buildWavePath(yMid, amp);
    data.path2 = buildWavePath(yMid + 8, Math.round(amp * 0.62));
    data.dotX = 24 + Math.round(rng() * 32);
    data.dotY = 21 + Math.round(rng() * 10);
  }

  return data;
});
</script>

<template>
  <span
    class="voice-orb"
    :class="{ 'is-playing': playing }"
    :style="playing ? { '--orb-glow': orb.palette.glow } : undefined"
    aria-hidden="true"
  >
    <svg class="voice-orb-svg" viewBox="0 0 80 80" focusable="false">
      <defs>
        <clipPath :id="`${uid}-clip`">
          <circle cx="40" cy="40" r="40" />
        </clipPath>
        <linearGradient :id="`${uid}-grad`" x1="0" y1="0" x2="1" y2="1" :gradientTransform="`rotate(${orb.rot} 0.5 0.5)`">
          <stop offset="0%" :stop-color="orb.palette.p1" />
          <stop offset="58%" :stop-color="orb.palette.p2" />
          <stop offset="100%" :stop-color="orb.palette.ink" />
        </linearGradient>
        <radialGradient :id="`${uid}-glow`" cx="35%" cy="30%" r="65%">
          <stop offset="0%" :stop-color="orb.palette.soft" stop-opacity="0.72" />
          <stop offset="100%" :stop-color="orb.palette.p1" stop-opacity="0" />
        </radialGradient>
      </defs>

      <g :clip-path="`url(#${uid}-clip)`">
        <rect width="80" height="80" :fill="`url(#${uid}-grad)`" />
        <g class="orb-swirl">
          <circle :cx="orb.cx1" :cy="orb.cy1" :r="orb.rOrb" :fill="orb.palette.p2" opacity="0.55" />
          <circle :cx="orb.cx2" :cy="orb.cy2" :r="orb.rOrb - 4" :fill="orb.palette.ink" opacity="0.28" />
        </g>
        <rect width="80" height="80" :fill="`url(#${uid}-glow)`" />

        <template v-if="orb.motif === 0">
          <rect
            v-for="(bar, i) in orb.bars"
            :key="i"
            class="orb-bar"
            :data-bar="i"
            :x="bar.x"
            :y="bar.y"
            width="3.8"
            :height="bar.h"
            rx="1.9"
            fill="#fdfcf9"
            :opacity="bar.opacity"
          />
        </template>

        <template v-else-if="orb.motif === 1">
          <g class="orb-ring-outer">
            <circle
              cx="40"
              cy="40"
              :r="orb.midR"
              fill="none"
              stroke="#fdfcf9"
              stroke-opacity="0.5"
              stroke-width="2.2"
              stroke-dasharray="18 8"
              :transform="`rotate(${orb.arcRot} 40 40)`"
            />
          </g>
          <circle
            class="orb-ring-inner"
            cx="40"
            cy="40"
            :r="orb.innerR"
            fill="none"
            stroke="#fdfcf9"
            stroke-opacity="0.86"
            stroke-width="2.4"
          />
          <circle class="orb-core" cx="40" cy="40" r="4.6" fill="#fdfcf9" />
        </template>

        <template v-else>
          <path
            class="orb-wave-track-1"
            :d="orb.path1"
            fill="none"
            stroke="#fdfcf9"
            stroke-width="3.2"
            stroke-linecap="round"
            opacity="0.92"
          />
          <path
            class="orb-wave-track-2"
            :d="orb.path2"
            fill="none"
            :stroke="orb.palette.soft"
            stroke-width="2"
            stroke-linecap="round"
            opacity="0.72"
          />
          <circle class="orb-dot" :cx="orb.dotX" :cy="orb.dotY" r="3.8" fill="#fdfcf9" opacity="0.88" />
        </template>
      </g>
    </svg>
  </span>
</template>

<style scoped>
.voice-orb {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: block;
}

.voice-orb.is-playing {
  animation: voiceOrbHalo 2.1s ease-in-out infinite;
}

.voice-orb-svg {
  width: 100%;
  height: 100%;
  display: block;
  border-radius: 50%;
}

.orb-swirl,
.orb-ring-outer,
.orb-ring-inner,
.orb-wave-track-1,
.orb-wave-track-2 {
  transform-origin: 40px 40px;
}

.orb-bar,
.orb-core,
.orb-dot {
  transform-box: fill-box;
  transform-origin: center;
}

.voice-orb.is-playing .orb-swirl {
  animation: voiceOrbSwirl 6.4s linear infinite;
}

.voice-orb.is-playing .orb-bar {
  animation: voiceOrbBar 0.92s ease-in-out infinite;
}
.voice-orb.is-playing .orb-bar[data-bar="0"] { animation-duration: 0.88s; animation-delay: 0s; }
.voice-orb.is-playing .orb-bar[data-bar="1"] { animation-duration: 1.04s; animation-delay: 0.16s; }
.voice-orb.is-playing .orb-bar[data-bar="2"] { animation-duration: 0.82s; animation-delay: 0.32s; }
.voice-orb.is-playing .orb-bar[data-bar="3"] { animation-duration: 0.96s; animation-delay: 0.12s; }
.voice-orb.is-playing .orb-bar[data-bar="4"] { animation-duration: 1.08s; animation-delay: 0.26s; }

.voice-orb.is-playing .orb-ring-outer {
  animation: voiceOrbSpin 5.5s linear infinite;
}
.voice-orb.is-playing .orb-ring-inner {
  animation: voiceOrbRingPulse 2.8s ease-in-out infinite;
}
.voice-orb.is-playing .orb-core {
  animation: voiceOrbCorePulse 1.3s ease-in-out infinite;
}

.voice-orb.is-playing .orb-wave-track-1 {
  animation: voiceOrbWaveSlide 1.8s linear infinite;
}
.voice-orb.is-playing .orb-wave-track-2 {
  animation: voiceOrbWaveSlideReverse 2.5s linear infinite;
}
.voice-orb.is-playing .orb-dot {
  animation: voiceOrbDotFloat 2.4s ease-in-out infinite;
}

@keyframes voiceOrbHalo {
  0%, 100% { box-shadow: 0 0 0 2px var(--orb-glow, rgb(180 52 36 / 34%)); }
  50% { box-shadow: 0 0 0 6px transparent, 0 0 12px 2px var(--orb-glow, rgb(180 52 36 / 42%)); }
}

@keyframes voiceOrbSwirl {
  0% { transform: rotate(0deg) scale(1); }
  50% { transform: rotate(180deg) scale(1.07); }
  100% { transform: rotate(360deg) scale(1); }
}

@keyframes voiceOrbBar {
  0%, 100% { transform: scaleY(0.42); }
  45% { transform: scaleY(1.24); }
  72% { transform: scaleY(0.7); }
}

@keyframes voiceOrbSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes voiceOrbRingPulse {
  0%, 100% { transform: scale(0.94); opacity: 0.78; }
  50% { transform: scale(1.06); opacity: 1; }
}

@keyframes voiceOrbCorePulse {
  0%, 100% { transform: scale(0.84); }
  50% { transform: scale(1.26); }
}

@keyframes voiceOrbWaveSlide {
  from { transform: translateX(0); }
  to { transform: translateX(-32px); }
}

@keyframes voiceOrbWaveSlideReverse {
  from { transform: translateX(-32px); }
  to { transform: translateX(0); }
}

@keyframes voiceOrbDotFloat {
  0%, 100% { transform: translate(0, 0) scale(0.92); }
  50% { transform: translate(2px, -3px) scale(1.18); }
}

@media (prefers-reduced-motion: reduce) {
  .voice-orb.is-playing,
  .voice-orb.is-playing * {
    animation: none !important;
  }
}
</style>
