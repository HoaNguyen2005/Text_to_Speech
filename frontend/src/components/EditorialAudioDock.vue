<script setup>
import { computed, ref, watch } from 'vue';
import UiIcon from './UiIcon.vue';
import SubtitleDownload from './SubtitleDownload.vue';

const props = defineProps({
  src: { type: String, default: '' },
  title: { type: String, default: '' },
  voiceName: { type: String, default: '' },
  voiceTier: { type: String, default: '' },
  badge: { type: String, default: '' },
  subtitleEndpoint: { type: String, default: '' },
  downloadFilename: { type: String, default: 'text2speech.mp3' },
  dismissible: { type: Boolean, default: false },
});

const emit = defineEmits(['dismiss']);

const audioEl = ref(null);
const playing = ref(false);
const currentTime = ref(0);
const duration = ref(0);

const bars = [42, 78, 56, 94, 48, 84, 62, 72];

const formatClock = (seconds) => {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

const durationSafe = computed(() => (Number.isFinite(duration.value) && duration.value > 0 ? duration.value : 0));
const progressPercent = computed(() => (durationSafe.value > 0 ? Math.min(100, (currentTime.value / durationSafe.value) * 100) : 0));

watch(() => props.src, () => {
  playing.value = false;
  currentTime.value = 0;
  duration.value = 0;
});

function togglePlay() {
  const el = audioEl.value;
  if (!el) return;
  if (el.paused) {
    el.play().catch(() => {});
  } else {
    el.pause();
  }
}

function onSeek(event) {
  const el = audioEl.value;
  if (!el) return;
  const next = Number(event.target.value);
  if (Number.isFinite(next)) {
    el.currentTime = next;
    currentTime.value = next;
  }
}
</script>

<template>
  <section v-if="src" class="editorial-dock" :class="{ 'is-playing': playing }" :aria-label="title || $t('Bản âm thanh của bạn')">
    <audio
      ref="audioEl"
      :src="src"
      preload="metadata"
      @timeupdate="currentTime = $event.target.currentTime || 0"
      @loadedmetadata="duration = $event.target.duration || 0"
      @durationchange="duration = $event.target.duration || 0"
      @play="playing = true"
      @pause="playing = false"
      @ended="playing = false; currentTime = 0"
    />

    <div class="dock-left">
      <button
        type="button"
        class="dock-play-btn"
        :aria-label="$t(playing ? 'Tạm dừng' : 'Phát')"
        :title="$t(playing ? 'Tạm dừng' : 'Phát')"
        @click="togglePlay"
      >
        <UiIcon :name="playing ? 'pause' : 'play'" />
      </button>

      <div class="dock-meta">
        <div class="dock-title-row">
          <strong class="dock-title">{{ title || $t('Bản âm thanh của bạn') }}</strong>
          <span v-if="voiceName" class="voice-name-frame" :class="voiceTier ? `is-${voiceTier}` : ''">
            <span :class="voiceTier ? `tier-text-${voiceTier}` : ''">{{ voiceName }}</span>
          </span>
          <span v-if="badge" class="pill green">{{ badge }}</span>
        </div>

        <div class="dock-scrubber-row">
          <div class="dock-eq" aria-hidden="true">
            <span v-for="(height, idx) in bars" :key="idx" :style="{ height: `${height}%`, '--eq-delay': `${idx * 0.1}s` }" />
          </div>
          <input
            type="range"
            class="dock-scrubber"
            min="0"
            :max="durationSafe || 100"
            step="0.1"
            :value="durationSafe ? currentTime : 0"
            :disabled="!durationSafe"
            :aria-label="title || $t('Bản âm thanh của bạn')"
            :style="{ '--dock-fill': `${progressPercent}%` }"
            @input="onSeek"
          />
          <span class="dock-clock">{{ formatClock(currentTime) }} / {{ formatClock(durationSafe) }}</span>
        </div>
      </div>
    </div>

    <div class="dock-actions">
      <a :href="src" :download="downloadFilename" class="btn small">
        <UiIcon name="download" />{{ $t('Tải âm thanh') }}
      </a>
      <SubtitleDownload v-if="subtitleEndpoint" :endpoint="subtitleEndpoint" />
      <slot name="actions" />
      <button
        v-if="dismissible"
        type="button"
        class="dock-dismiss-btn"
        :aria-label="$t('Đóng trình phát')"
        :title="$t('Đóng trình phát')"
        @click="emit('dismiss')"
      >
        <UiIcon name="close" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.editorial-dock {
  position: sticky;
  bottom: 12px;
  z-index: 20;
  margin-top: 20px;
  padding: 12px 16px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--surface-raised);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
  box-shadow: var(--shadow-float);
}
.dock-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1 1 340px;
  min-width: 0;
}
.dock-play-btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border: 0;
  border-radius: 50%;
  background: var(--action);
  color: var(--on-action);
  transition: background-color .15s, transform .12s;
}
.dock-play-btn:hover { background: var(--action-hover); }
.dock-play-btn:active { transform: scale(.96); }
.dock-play-btn .ui-icon { width: 15px; height: 15px; }

.dock-meta {
  display: grid;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.dock-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.dock-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dock-scrubber-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.dock-eq {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
  flex-shrink: 0;
}
.dock-eq span {
  width: 2.5px;
  border-radius: 2px;
  background: var(--line-strong);
  transform-origin: bottom;
}
.editorial-dock.is-playing .dock-eq span {
  background: var(--accent);
  animation: dockEq .75s ease-in-out infinite;
  animation-delay: var(--eq-delay, 0s);
}
@keyframes dockEq {
  0%, 100% { transform: scaleY(.35); }
  50% { transform: scaleY(1); }
}

.dock-scrubber {
  flex: 1;
  min-width: 80px;
  appearance: none;
  height: 5px;
  border-radius: 99px;
  background: linear-gradient(to right, var(--ink) var(--dock-fill, 0%), var(--line) var(--dock-fill, 0%));
  cursor: pointer;
}
.dock-scrubber::-webkit-slider-thumb {
  appearance: none;
  width: 13px;
  height: 13px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--ink);
}
.dock-scrubber::-moz-range-thumb {
  width: 11px;
  height: 11px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--ink);
}
.dock-scrubber:disabled { cursor: default; opacity: .55; }

.dock-clock {
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.dock-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}
.dock-dismiss-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--muted);
}
.dock-dismiss-btn:hover { color: var(--ink); border-color: var(--line-strong); }
.dock-dismiss-btn .ui-icon { width: 15px; height: 15px; }

@media (max-width: 640px) {
  .editorial-dock { position: static; padding: 12px; }
  .dock-eq { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .editorial-dock.is-playing .dock-eq span { animation: none; }
}
</style>
