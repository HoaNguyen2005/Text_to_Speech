<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import api from '@/services/api';
import { session, refreshSession } from '@/services/auth';
import { notify, confirmAction } from '@/composables/useNotifications';
import UiIcon from './UiIcon.vue';
import VoiceEditorDialog from './VoiceEditorDialog.vue';
import VoiceOrbAvatar from './VoiceOrbAvatar.vue';
import { openUpgrade } from '@/composables/useAccountTier';
import { locale, translate } from '@/composables/useLocale';
import { getVoiceNation } from '@/constants/voiceNations';

const props = defineProps({
  modelValue: String,
  voices: { type: Array, default: () => [] },
  disabled: Boolean,
  loading: Boolean,
  provider: { type: String, default: 'edge' },
  manage: Boolean,
  admin: Boolean,
  hideTrigger: Boolean,
  inline: Boolean,
  initialGroup: { type: String, default: 'system' }
});
const emit = defineEmits(['update:modelValue', 'refresh', 'lock']);

const opened = ref(false);
const dialog = ref(null);
const search = ref('');
const tab = ref(props.initialGroup);
const gender = ref('all');
const selectedTiers = ref([]);
const playing = ref('');
const preparing = ref('');
const lastVoice = ref(null);
const currentTime = ref(0);
const duration = ref(0);
const editOpen = ref(false);
const editing = ref(null);
const hiding = ref('');
const descriptionTranslations = ref(new Map());
let audio, objectUrl, abort, sequence = 0;
let nextTab;

const keyOf = voice => voice.choice_id || voice.voice_id;
const descriptionKey = voice => voice._id || voice.choice_id;
const descriptionSource = voice => voice.description?.trim() || '';
const originOf = voice => voice.origin || (!voice._id || voice.is_global ? 'system' : 'user');
const tierLabels = { free: 'Free', gold: 'Gold', diamond: 'Diamond' };
const tierOf = voice => (voice?.class === 'gold' || voice?.class === 'diamond') ? voice.class : 'free';
const nationOf = voice => getVoiceNation(voice?.nation);
function translatedDescription(voice) {
  if (locale.value !== 'en') return '';
  const item = descriptionTranslations.value.get(descriptionKey(voice));
  return item?.source === descriptionSource(voice) ? item.text : '';
}
function displayDescription(voice) {
  return translatedDescription(voice) || descriptionSource(voice) || translate('Nghe mẫu để chọn giọng phù hợp.');
}
const chosen = computed(() => props.voices.find(v => keyOf(v) === props.modelValue));
const chosenTier = computed(() => tierOf(chosen.value));
const hasOwnVoices = computed(() => props.voices.some(voice => originOf(voice) === 'user'));
const systemCount = computed(() => props.voices.filter(voice => originOf(voice) === 'system').length);
const ownCount = computed(() => props.voices.filter(voice => originOf(voice) === 'user').length);
const hasFilters = computed(() => gender.value !== 'all' || selectedTiers.value.length > 0 || !!search.value);
const activePreviewVoice = computed(() => {
  const currentId = playing.value || preparing.value;
  if (currentId) return props.voices.find(v => keyOf(v) === currentId) || lastVoice.value;
  return lastVoice.value;
});
const filtered = computed(() => {
  const query = search.value.trim().toLocaleLowerCase('vi');
  return props.voices.filter(v =>
    originOf(v) === (tab.value === 'mine' ? 'user' : 'system') &&
    (gender.value === 'all' || v.gender === gender.value) &&
    (!selectedTiers.value.length || selectedTiers.value.includes(tierOf(v))) &&
    (!query || [v.name, v.voice_id, v.description, translatedDescription(v), nationOf(v).label, nationOf(v).code].join(' ').toLocaleLowerCase('vi').includes(query))
  );
});

watch([locale, () => props.inline || opened.value, () => props.voices], async ([language, visible, voices], _, onCleanup) => {
  if (language !== 'en' || !visible) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const sources = new Map(voices.filter(voice => descriptionKey(voice) && descriptionSource(voice))
    .map(voice => [descriptionKey(voice), descriptionSource(voice)]));
  const matching = new Map([...descriptionTranslations.value].filter(([key, item]) => sources.get(key) === item.source));
  descriptionTranslations.value = matching;
  const keys = [...sources.keys()].filter(key => !matching.has(key));
  try {
    for (let start = 0; start < keys.length; start += 24) {
      const { data } = await api.post('/api/voices/description-translations', { keys: keys.slice(start, start + 24) },
        { signal: controller.signal, timeout: 25000 });
      if (controller.signal.aborted) return;
      for (const item of data) {
        if (sources.get(item.key) === item.source) descriptionTranslations.value.set(item.key, item);
      }
    }
  } catch { /* Original descriptions stay visible while translation is unavailable. */ }
}, { immediate: true });

const formatSeconds = value => {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
const toggleGender = value => { gender.value = gender.value === value ? 'all' : value; };
function toggleTier(tier) {
  selectedTiers.value = selectedTiers.value.includes(tier)
    ? selectedTiers.value.filter(value => value !== tier)
    : [...selectedTiers.value, tier];
}
function resetFilters() {
  gender.value = 'all';
  selectedTiers.value = [];
  search.value = '';
}

function stop() {
  sequence++;
  abort?.abort();
  abort = null;
  if (audio) {
    audio.pause();
    audio.src = '';
    audio = null;
  }
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  playing.value = '';
  preparing.value = '';
  currentTime.value = 0;
  duration.value = 0;
}

watch(opened, async open => {
  if (props.inline) return;
  await nextTick();
  if (open) {
    tab.value = nextTab || (chosen.value ? (originOf(chosen.value) === 'user' ? 'mine' : 'system') : props.initialGroup);
    nextTab = undefined;
    dialog.value?.showModal?.();
  } else {
    stop();
    dialog.value?.close?.();
  }
});
watch(() => [props.provider, props.voices], () => {
  const currentId = playing.value || preparing.value;
  if (!currentId) return;
  if (!props.voices.some(v => keyOf(v) === currentId)) stop();
});
watch(() => session.value?.tier_info?.effective_class, () => emit('refresh'));

function choose(voice) {
  if (props.disabled) return;
  if (voice.usable === false) {
    openUpgrade();
    return;
  }
  emit('update:modelValue', keyOf(voice));
  if (!props.inline) opened.value = false;
}

async function play(voice) {
  if (!voice) return;
  const voiceKey = keyOf(voice);
  if (playing.value === voiceKey || preparing.value === voiceKey) {
    stop();
    return;
  }
  stop();
  const current = sequence;
  lastVoice.value = voice;
  preparing.value = voiceKey;
  abort = new AbortController();
  try {
    const endpoint = voice._id ? `/api/voices/${voice._id}/preview` : `/api/voices/presets/${voice.provider || props.provider}/${voice.voice_id}/preview`;
    const { data } = await api.get(endpoint, { responseType: 'blob', timeout: 20 * 60 * 1000, signal: abort.signal });
    if (current !== sequence) return;
    objectUrl = URL.createObjectURL(data);
    audio = new Audio(objectUrl);
    audio.onloadedmetadata = () => {
      if (current === sequence) duration.value = Math.min(audio?.duration || 30, 30);
    };
    audio.onended = () => { if (current === sequence) stop(); };
    audio.ontimeupdate = () => {
      if (current !== sequence || !audio) return;
      currentTime.value = Math.min(audio.currentTime || 0, 30);
      if (audio.duration) duration.value = Math.min(audio.duration, 30);
      if (audio.currentTime >= 30) stop();
    };
    audio.onerror = () => {
      if (current === sequence) {
        stop();
        notify('Không phát được giọng nghe mẫu.', { kind: 'error' });
      }
    };
    await audio.play();
    if (current === sequence) playing.value = voiceKey;
  } catch (error) {
    if (current !== sequence || error.code === 'ERR_CANCELED') return;
    let message = error.response?.data?.error;
    if (error.response?.data instanceof Blob) {
      try { message = JSON.parse(await error.response.data.text()).error; } catch {}
    }
    stop();
    notify(message || 'Không phát được giọng nghe mẫu.', { kind: 'error' });
  } finally {
    if (current === sequence) preparing.value = '';
  }
}

async function hide(voice) {
  stop();
  if (props.admin) {
    emit('lock', voice);
    return;
  }
  if (!await confirmAction({ key: 'Ẩn giọng mẫu “{0}” khỏi danh sách sử dụng?', params: [voice.name] }, { title: 'Ẩn giọng mẫu', confirmLabel: 'Ẩn giọng', danger: true })) return;
  hiding.value = voice.voice_id;
  try {
    await api.delete(`/api/voices/${voice._id}`);
    if (props.modelValue === keyOf(voice)) emit('update:modelValue', '');
    emit('refresh');
    await refreshSession().catch(() => {});
    notify('Đã ẩn giọng mẫu khỏi danh sách sử dụng.', { kind: 'success' });
  } catch (error) {
    notify(error.response?.data?.error || 'Không thể ẩn giọng mẫu.', { kind: 'error' });
  } finally {
    hiding.value = '';
  }
}

function edit(voice) {
  stop();
  editing.value = voice;
  editOpen.value = true;
}

function saved(voice) {
  if (voice) {
    tab.value = voice.is_global ? 'system' : 'mine';
    resetFilters();
    if (!props.inline && !editing.value && !opened.value) {
      nextTab = tab.value;
      opened.value = true;
    }
  }
  emit('refresh');
}

defineExpose({ open: () => { if (!props.inline) opened.value = true; }, edit, add: () => edit(null) });
onBeforeUnmount(() => {
  stop();
  if (!props.inline) dialog.value?.close?.();
});
</script>

<template>
  <button
    v-if="!hideTrigger && !inline"
    type="button"
    class="voice-picker-trigger"
    :class="chosenTier !== 'free' ? `tier-trigger-${chosenTier}` : ''"
    :disabled="disabled || loading"
    aria-haspopup="dialog"
    @click="opened = true"
  >
    <span
      class="voice-avatar"
      :class="[
        { 'has-orb': Boolean(chosen && !loading) },
        chosenTier !== 'free' ? `avatar-tier-${chosenTier}` : ''
      ]"
    >
      <LoadingRing v-if="loading" />
      <VoiceOrbAvatar v-else-if="chosen" :seed="chosen.voice_id || keyOf(chosen)" />
      <UiIcon v-else name="wave" />
    </span>
    <span class="voice-trigger-body">
      <span class="voice-trigger-main">
        <span class="voice-trigger-name" :class="chosenTier !== 'free' ? `tier-text-${chosenTier}` : ''" :title="chosen?.name">
          {{ loading ? $t('Đang tải danh sách giọng…') : chosen?.name || $t(manage ? 'Mở thư viện giọng' : 'Chọn giọng đọc') }}
        </span>
      </span>
      <small v-if="chosen && !loading" class="voice-trigger-sub">
        <span>{{ $t(chosen.gender === 'female' ? 'Nữ' : 'Nam') }}</span>
        <span aria-hidden="true">·</span>
        <span class="voice-trigger-tier" :class="chosenTier">{{ ({ free: 'Free', gold: 'Gold', diamond: 'Diamond' })[chosenTier] }}</span>
      </small>
    </span>
    <UiIcon name="chevron" />
  </button>

  <Teleport to="body" :disabled="inline">
    <component
      :is="inline ? 'div' : 'dialog'"
      ref="dialog"
      class="voice-picker-surface"
      :class="inline ? 'voice-picker-inline' : 'voice-picker-dialog'"
      :aria-labelledby="!inline ? 'voice-picker-heading' : undefined"
      :aria-label="inline ? $t('Thư viện giọng đọc') : undefined"
      @cancel.prevent="!inline && (opened = false)"
      @click="event => { if (!inline && event.target === dialog) opened = false; }"
    >
      <header v-if="!inline" class="voice-picker-header">
        <h2 id="voice-picker-heading">{{ $t(manage ? 'Thư viện giọng đọc' : 'Chọn giọng đọc') }}</h2>
        <button type="button" class="btn small voice-picker-close" :aria-label="$t('Đóng')" @click="opened = false">
          <UiIcon name="close" />
        </button>
      </header>

      <div class="voice-picker-body">
        <aside class="voice-picker-sidebar">
          <div class="voice-filter-group">
            <h3 class="voice-filter-label">{{ $t('Giới tính') }}</h3>
            <div class="voice-filter-pills" role="group" :aria-label="$t('Giới tính')">
              <button type="button" class="voice-filter-pill" :class="{ active: gender === 'male' }" :aria-pressed="gender === 'male'" @click="toggleGender('male')">
                {{ $t('Nam') }}
              </button>
              <button type="button" class="voice-filter-pill" :class="{ active: gender === 'female' }" :aria-pressed="gender === 'female'" @click="toggleGender('female')">
                {{ $t('Nữ') }}
              </button>
              <button type="button" class="voice-filter-pill" :class="{ active: gender === 'all' }" :aria-pressed="gender === 'all'" @click="gender = 'all'">
                {{ $t('Tất cả giới tính') }}
              </button>
            </div>
          </div>
          <div class="voice-filter-group">
            <h3 class="voice-filter-label">{{ $t('Phân hạng giọng') }}</h3>
            <div class="voice-filter-pills" role="group" :aria-label="$t('Phân hạng giọng')">
              <button
                v-for="(label, tier) in tierLabels"
                :key="tier"
                type="button"
                class="voice-filter-pill"
                :class="{ active: selectedTiers.includes(tier) }"
                :aria-pressed="selectedTiers.includes(tier)"
                @click="toggleTier(tier)"
              >
                {{ label }}
              </button>
              <button type="button" class="voice-filter-pill" :class="{ active: !selectedTiers.length }" :aria-pressed="!selectedTiers.length" @click="selectedTiers = []">
                {{ $t('Tất cả giọng') }}
              </button>
            </div>
          </div>
          <button type="button" class="text-button voice-reset-filters" :disabled="!hasFilters" @click="resetFilters">
            <UiIcon name="refresh" />{{ $t('Đặt lại bộ lọc') }}
          </button>
        </aside>

        <div class="voice-picker-main">
          <div class="voice-picker-topbar">
            <div class="voice-picker-tabs">
              <button type="button" :class="{ active: tab === 'system' }" :aria-pressed="tab === 'system'" @click="tab = 'system'">
                <UiIcon name="wave" />{{ $t('Giọng hệ thống') }}
                <span class="voice-tab-count">{{ systemCount }}</span>
              </button>
              <button type="button" :class="{ active: tab === 'mine' }" :aria-pressed="tab === 'mine'" @click="tab = 'mine'">
                <UiIcon name="mic" />{{ $t('Giọng của bạn') }}
                <span class="voice-tab-count">{{ ownCount }}</span>
              </button>
            </div>
            <div class="voice-picker-searchbar">
              <div class="search-field voice-picker-search">
                <UiIcon name="search" />
                <input v-model="search" class="input" type="search" :aria-label="$t('Tìm giọng đọc')" :placeholder="$t('Tìm tên giọng đọc…')" />
              </div>
              <button v-if="session && !admin" type="button" class="btn primary small voice-picker-add" :disabled="disabled" @click="edit(null)">
                <UiIcon name="plus" />{{ $t('Thêm giọng mới') }}
              </button>
            </div>
          </div>

          <div class="voice-picker-count">
            <strong>{{ filtered.length }} {{ $t('giọng đọc') }}</strong>
            <span class="voice-count-hint">{{ $t('Bấm vào dòng để nghe thử') }}</span>
          </div>

          <div class="voice-picker-list" role="list">
            <div
              v-for="(voice, index) in filtered"
              :key="keyOf(voice)"
              role="listitem"
              class="voice-row"
              :class="[
                {
                  'is-admin': admin,
                  selected: !manage && keyOf(voice) === modelValue,
                  playing: playing === keyOf(voice),
                  preparing: preparing === keyOf(voice),
                  locked: voice.usable === false
                },
                tierOf(voice) !== 'free' ? `row-tier-${tierOf(voice)}` : ''
              ]"
              :style="{ '--voice-enter-delay': Math.min(index, 8) * 24 + 'ms' }"
              @click="play(voice)"
            >
              <button
                type="button"
                class="voice-preview-btn"
                :aria-label="$t('Nghe mẫu {0}', [voice.name])"
                @click.stop="play(voice)"
              >
                <span class="voice-avatar voice-row-avatar has-orb" :class="tierOf(voice) !== 'free' ? `avatar-tier-${tierOf(voice)}` : ''" aria-hidden="true">
                  <VoiceOrbAvatar :seed="voice.voice_id || keyOf(voice)" :playing="playing === keyOf(voice)" />
                  <span class="voice-avatar-play">
                    <LoadingRing v-if="preparing === keyOf(voice)" />
                    <UiIcon v-else :name="playing === keyOf(voice) ? 'pause' : 'play'" />
                  </span>
                </span>

                <span class="voice-row-info">
                  <span class="voice-row-titleline">
                    <span class="voice-name-frame" :class="tierOf(voice) !== 'free' ? `is-${tierOf(voice)}` : ''">
                      <strong class="voice-row-name" :class="tierOf(voice) !== 'free' ? `tier-text-${tierOf(voice)}` : ''" :title="voice.name">
                        {{ voice.name }}
                      </strong>
                    </span>
                    <span v-if="!manage && keyOf(voice) === modelValue" class="voice-selected-mark" :title="$t('Đã chọn')">
                      <UiIcon name="check" />
                    </span>
                    <span v-if="admin && voice.is_active === false" class="pill amber voice-locked-pill">{{ $t('Đã khóa') }}</span>
                  </span>
                  <span class="voice-row-desc" :title="displayDescription(voice)">{{ displayDescription(voice) }}</span>
                </span>
              </button>

              <div class="voice-row-meta" :class="{ 'is-admin': admin }">
                <span class="voice-lang-tag">
                  <svg class="voice-flag-svg" viewBox="0 0 24 24" aria-hidden="true">
                    <template v-if="nationOf(voice).flag === 'vi'">
                      <rect width="24" height="24" fill="#da251d" />
                      <polygon fill="#ffdf00" points="12,5 13.7,9.8 18.8,9.8 14.7,12.8 16.2,17.6 12,14.6 7.8,17.6 9.3,12.8 5.2,9.8 10.3,9.8" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'en'">
                      <rect width="24" height="24" fill="#012169" />
                      <path d="M0 0L24 24M24 0L0 24" stroke="#fff" stroke-width="4.5" />
                      <path d="M0 0L24 24M24 0L0 24" stroke="#c8102e" stroke-width="2" />
                      <path d="M12 0V24M0 12H24" stroke="#fff" stroke-width="6" />
                      <path d="M12 0V24M0 12H24" stroke="#c8102e" stroke-width="3.6" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'ja'">
                      <rect width="24" height="24" fill="#fff" />
                      <circle cx="12" cy="12" r="5.5" fill="#bc002d" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'ko'">
                      <rect width="24" height="24" fill="#fff" />
                      <path d="M6.5 12a5.5 5.5 0 0 1 11 0a2.75 2.75 0 0 1 -5.5 0a2.75 2.75 0 0 0 -5.5 0z" fill="#cd2e3a" />
                      <path d="M17.5 12a5.5 5.5 0 0 1 -11 0a2.75 2.75 0 0 1 5.5 0a2.75 2.75 0 0 0 5.5 0z" fill="#0047a0" />
                      <path d="M4.2 6.8l2.6-2.6M17.2 4.2l2.6 2.6M4.2 17.2l2.6 2.6M17.2 19.8l2.6-2.6" stroke="#111827" stroke-width="1.4" stroke-linecap="round" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'zh'">
                      <rect width="24" height="24" fill="#de2910" />
                      <polygon fill="#ffde00" points="6.5,4.2 7.4,6.9 10.2,6.9 7.9,8.5 8.8,11.2 6.5,9.6 4.2,11.2 5.1,8.5 2.8,6.9 5.6,6.9" />
                      <circle cx="12.2" cy="4.8" r="0.9" fill="#ffde00" />
                      <circle cx="13.7" cy="7.2" r="0.9" fill="#ffde00" />
                      <circle cx="13.7" cy="10" r="0.9" fill="#ffde00" />
                      <circle cx="12" cy="12.1" r="0.9" fill="#ffde00" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'fr'">
                      <rect width="8" height="24" fill="#0055a4" />
                      <rect x="8" width="8" height="24" fill="#fff" />
                      <rect x="16" width="8" height="24" fill="#ef4135" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'de'">
                      <rect width="24" height="8" fill="#111" />
                      <rect y="8" width="24" height="8" fill="#d00" />
                      <rect y="16" width="24" height="8" fill="#ffce00" />
                    </template>
                    <template v-else-if="nationOf(voice).flag === 'es'">
                      <rect width="24" height="6" fill="#aa151b" />
                      <rect y="6" width="24" height="12" fill="#f1bf00" />
                      <rect y="18" width="24" height="6" fill="#aa151b" />
                      <rect x="6" y="9.2" width="3.2" height="5.6" rx="1" fill="#aa151b" />
                    </template>
                    <template v-else>
                      <circle cx="12" cy="12" r="10.2" fill="none" stroke="currentColor" stroke-width="1.6" />
                      <ellipse cx="12" cy="12" rx="4.4" ry="10.2" fill="none" stroke="currentColor" stroke-width="1.4" />
                      <path d="M2.2 12h19.6M4.5 7.5h15M4.5 16.5h15" fill="none" stroke="currentColor" stroke-width="1.3" />
                    </template>
                    <circle cx="12" cy="12" r="11.5" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="1" />
                  </svg>
                  <span>{{ $t(nationOf(voice).label) }}</span>
                </span>
                <span class="voice-gender-tag">{{ $t(voice.gender === 'female' ? 'Nữ' : 'Nam') }}</span>
                <code v-if="admin && voice.voice_id" class="voice-code-tag" :title="voice.voice_id">{{ voice.voice_id }}</code>
              </div>

              <div v-if="!manage || voice.can_edit" class="voice-row-actions">
                <button
                  v-if="!manage"
                  type="button"
                  class="btn small voice-use-btn"
                  :class="[
                    { 'is-selected': keyOf(voice) === modelValue, 'is-upgrade': voice.usable === false },
                    voice.usable === false ? `upgrade-${tierOf(voice)}` : ''
                  ]"
                  :disabled="disabled"
                  :title="voice.usable === false ? $t('Nâng cấp để dùng giọng này') : undefined"
                  @click.stop="choose(voice)"
                >
                  <UiIcon :name="keyOf(voice) === modelValue ? 'check' : 'wave'" />
                  <span>{{ voice.usable === false ? $t('Nâng cấp · {0}', [tierLabels[tierOf(voice)]]) : $t(keyOf(voice) === modelValue ? 'Đã chọn' : 'Chọn') }}</span>
                </button>
                <div v-if="voice.can_edit" class="voice-row-manage">
                  <button type="button" class="btn small voice-manage-btn" :disabled="disabled" @click.stop="edit(voice)">
                    <UiIcon name="edit" />{{ $t('Chỉnh sửa') }}
                  </button>
                  <button
                    type="button"
                    class="btn small voice-manage-btn"
                    :class="admin && voice.is_active === false ? 'is-restore' : 'danger'"
                    :disabled="disabled || hiding === voice.voice_id"
                    @click.stop="hide(voice)"
                  >
                    {{ $t(admin ? (voice.is_active === false ? 'Mở khóa' : 'Khóa') : 'Ẩn giọng') }}
                  </button>
                </div>
              </div>
            </div>

            <p v-if="!filtered.length" class="voice-empty">
              {{ $t(loading ? 'Đang tải danh sách giọng…' : tab === 'mine' && !hasOwnVoices && !hasFilters ? 'Bạn chưa có giọng riêng. Bấm Thêm giọng mới để bắt đầu.' : 'Không tìm thấy giọng đọc phù hợp.') }}
            </p>
          </div>
        </div>
      </div>

      <footer class="voice-picker-footer">
        <div class="voice-player-bar">
          <template v-if="activePreviewVoice">
            <button
              type="button"
              class="btn small voice-player-toggle"
              :class="{ playing: playing === keyOf(activePreviewVoice) || preparing === keyOf(activePreviewVoice) }"
              :aria-label="playing === keyOf(activePreviewVoice) || preparing === keyOf(activePreviewVoice) ? $t('Dừng') : $t('Nghe mẫu')"
              @click="play(activePreviewVoice)"
            >
              <LoadingRing v-if="preparing === keyOf(activePreviewVoice)" />
              <UiIcon v-else :name="playing === keyOf(activePreviewVoice) ? 'pause' : 'play'" />
            </button>
            <span class="voice-player-orb" aria-hidden="true">
              <VoiceOrbAvatar :seed="activePreviewVoice.voice_id || keyOf(activePreviewVoice)" :playing="playing === keyOf(activePreviewVoice)" />
            </span>
            <span class="voice-player-label">{{ $t('Đang nghe thử') }}:</span>
            <span class="voice-name-frame" :class="tierOf(activePreviewVoice) !== 'free' ? `is-${tierOf(activePreviewVoice)}` : ''">
              <strong class="voice-player-name" :class="tierOf(activePreviewVoice) !== 'free' ? `tier-text-${tierOf(activePreviewVoice)}` : ''">
                {{ activePreviewVoice.name }}
              </strong>
            </span>
            <span class="voice-player-time">{{ formatSeconds(currentTime) }} / {{ formatSeconds(duration || 30) }}</span>
          </template>
          <small v-else>{{ $t('Chọn giọng để nghe thử tối đa 30 giây.') }}</small>
        </div>
        <button type="button" class="text-button" :disabled="loading" @click="emit('refresh')">
          <UiIcon name="refresh" />{{ $t('Tải lại') }}
        </button>
      </footer>
    </component>
  </Teleport>

  <VoiceEditorDialog v-model:open="editOpen" :voice="editing" @saved="saved" />
</template>

<style>
.voice-picker-trigger {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 60px;
  padding: 10px 14px;
  border: 1px solid var(--input-border);
  border-radius: 10px;
  background: var(--input-bg);
  color: var(--ink);
  text-align: left;
  font: inherit;
  cursor: pointer;
  box-shadow: var(--input-shadow);
  transition: border-color .16s, background-color .16s, box-shadow .16s;
}
.voice-picker-trigger:hover:not(:disabled) {
  border-color: var(--input-border-hover);
  background: var(--input-bg-hover);
}
.voice-picker-trigger.tier-trigger-gold {
  border-color: var(--gold-border);
  background: linear-gradient(135deg, var(--gold-surface), var(--input-bg) 72%);
  box-shadow: 0 3px 12px -6px var(--gold-glow);
}
.voice-picker-trigger.tier-trigger-diamond {
  border-color: var(--diamond-border);
  background: linear-gradient(135deg, var(--diamond-surface), var(--input-bg) 72%);
  box-shadow: 0 3px 12px -6px var(--diamond-glow);
}
@media (hover: hover) {
  .voice-picker-trigger.tier-trigger-gold:hover:not(:disabled) {
    box-shadow: 0 6px 18px -6px var(--gold-glow);
  }
  .voice-picker-trigger.tier-trigger-diamond:hover:not(:disabled) {
    box-shadow: 0 6px 18px -6px var(--diamond-glow);
  }
}
.voice-picker-trigger:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--focus-ring);
}
.voice-trigger-body {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 3px;
}
.voice-trigger-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.voice-trigger-name {
  font-weight: 600;
  font-size: 14px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.voice-trigger-sub {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  line-height: 1.25;
  color: var(--muted);
}
.voice-trigger-tier {
  font-weight: 600;
}
.voice-trigger-tier.gold { color: var(--gold-ink); }
.voice-trigger-tier.diamond { color: var(--diamond-ink); }
.voice-trigger-tier.gold::before { content: '✦ '; font-size: 10px; }
.voice-trigger-tier.diamond::before { content: '◆ '; font-size: 8.5px; }
.voice-avatar {
  position: relative;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
.voice-avatar.has-orb {
  padding: 0;
  overflow: visible;
}
.voice-picker-trigger > .ui-icon {
  width: 17px;
  color: var(--muted);
}
.voice-picker-trigger:disabled {
  opacity: .6;
  cursor: not-allowed;
}

.voice-picker-surface {
  font-family: var(--font-ui);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  color: var(--ink);
}
.voice-picker-dialog {
  overflow: hidden;
  padding: 0;
  width: min(1160px, calc(100vw - 36px));
  max-height: calc(100dvh - 36px);
  border: 1px solid var(--line);
  border-radius: 16px;
  margin: auto;
  box-shadow: var(--shadow-float);
}
.voice-picker-dialog:not([open]) {
  display: none;
}
.voice-picker-dialog::backdrop {
  background: rgb(20 19 18 / 48%);
  backdrop-filter: blur(4px);
}
.voice-picker-inline {
  border: 1px solid var(--line);
  border-radius: 14px;
  overflow: hidden;
  background: var(--surface);
}
.voice-picker-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 22px 12px;
  gap: 16px;
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
}
.voice-picker-header h2 {
  margin: 0;
  font: 600 18px/1.35 var(--font-ui);
}
.voice-picker-dialog .voice-picker-close {
  width: 34px;
  height: 34px;
  padding: 0;
  border-color: var(--btn-border);
  border-radius: 50%;
  background: var(--btn-bg);
  color: var(--ink);
}

.voice-picker-body {
  display: grid;
  grid-template-columns: 158px minmax(0, 1fr);
  flex: 1;
  min-height: 0;
}
.voice-picker-sidebar {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px 12px;
  border-right: 1px solid var(--line);
  background: var(--surface-raised);
}
.voice-filter-group {
  display: grid;
  gap: 8px;
}
.voice-filter-label {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
}
.voice-filter-pills {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.voice-filter-pill {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  width: 100%;
  gap: 6px;
  min-height: 34px;
  padding: 6px 12px;
  white-space: nowrap;
  border: 1px solid var(--btn-border);
  border-radius: 8px;
  background: var(--btn-bg);
  color: var(--ink);
  font: 500 12px/1.2 var(--font-ui);
  cursor: pointer;
  transition: border-color .15s, background-color .15s, color .15s;
}
.voice-filter-pill:hover {
  border-color: var(--btn-border-hover);
  background: var(--btn-bg-hover);
}
.voice-filter-pill.active {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--canvas);
}
.voice-reset-filters {
  margin-top: auto;
  justify-content: flex-start;
  font-size: 12px;
  color: var(--muted);
}
.voice-reset-filters:hover:not(:disabled) {
  color: var(--ink);
}

.voice-picker-main {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.voice-picker-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
}
.voice-picker-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  background: var(--surface-raised);
  border: 1px solid var(--line);
  border-radius: 10px;
  min-width: 0;
}
.voice-picker-tabs button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 32px;
  padding: 6px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font: 500 12px/1.3 var(--font-ui);
  cursor: pointer;
  transition: background-color .15s, color .15s;
}
.voice-picker-tabs button > .ui-icon {
  width: 14px;
  height: 14px;
  color: var(--accent);
  flex-shrink: 0;
}
.voice-picker-tabs button.active {
  background: var(--surface);
  color: var(--ink);
  font-weight: 600;
  box-shadow: var(--shadow);
}
.voice-tab-count {
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  background: var(--canvas);
  border-radius: 6px;
  min-width: 20px;
  padding: 2px 5px;
  box-sizing: border-box;
}
.voice-picker-searchbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 240px;
  justify-content: flex-end;
}
.voice-picker-search {
  flex: 1;
  max-width: 360px;
  min-width: 170px;
}
.voice-picker-search .input {
  min-height: 40px;
  height: 40px;
  border-radius: 8px;
  font-size: 13px;
}
.voice-picker-search > .ui-icon {
  top: 12px;
  width: 15px;
  height: 15px;
}
.voice-picker-add {
  border-radius: 8px;
  padding: 8px 14px;
  white-space: nowrap;
}

.voice-picker-count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 20px 6px;
  font-size: 12px;
  color: var(--muted);
  flex-shrink: 0;
}
.voice-picker-count strong {
  color: var(--ink);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.voice-count-hint {
  font-size: 12px;
}

.voice-picker-list {
  flex: 1;
  min-height: 220px;
  max-height: 54dvh;
  overflow-y: auto;
  padding: 6px 14px 16px;
  display: grid;
  align-content: start;
  gap: 6px;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--line-strong) transparent;
}
.voice-picker-inline .voice-picker-list {
  max-height: 60dvh;
}
.voice-row {
  display: grid;
  grid-template-columns: minmax(190px, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--surface);
  cursor: pointer;
  transition: background-color .14s, border-color .14s;
  animation: voice-card-enter .24s ease-out backwards;
  animation-delay: var(--voice-enter-delay, 0ms);
}
.voice-preview-btn {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.voice-preview-btn:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 4px;
  border-radius: 8px;
}
.voice-row:hover,
.voice-row:focus-visible {
  background: var(--surface-raised);
  border-color: var(--line);
  outline: none;
}
.voice-row.selected {
  background: var(--accent-soft);
  border-color: var(--accent-line);
}
.voice-row.playing,
.voice-row.preparing {
  background: var(--surface-raised);
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent-line);
}
.voice-row.row-tier-gold:hover,
.voice-row.row-tier-gold.selected {
  border-color: var(--gold-border);
  box-shadow: 0 4px 14px -8px var(--gold-glow);
}
.voice-row.row-tier-diamond:hover,
.voice-row.row-tier-diamond.selected {
  border-color: var(--diamond-border);
  box-shadow: 0 4px 14px -8px var(--diamond-glow);
}

.voice-row-avatar {
  overflow: visible;
}
.voice-avatar-play {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: rgb(20 19 18 / 46%);
  color: #ffffff;
  backdrop-filter: blur(2px);
  opacity: 0;
  transition: opacity .15s, background-color .15s;
  z-index: 1;
}
.voice-avatar-play > .ui-icon {
  width: 15px;
  height: 15px;
}
.voice-avatar-play .loading-ring {
  width: 22px;
  height: 22px;
}
.voice-row-avatar .avatar-tier-spark {
  z-index: 2;
}
.voice-row.preparing .voice-avatar-play {
  opacity: 1;
  background: rgb(20 19 18 / 54%);
}
.voice-row.playing .voice-avatar-play {
  opacity: 0;
  background: rgb(20 19 18 / 44%);
  color: #ffffff;
}
@media (hover: hover) {
  .voice-row:hover .voice-avatar-play {
    opacity: 1;
  }
}
.voice-row:has(:focus-visible) .voice-avatar-play {
  opacity: 1;
}

.voice-row-info {
  min-width: 0;
  display: grid;
  gap: 6px;
}
.voice-row-titleline {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.voice-row-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.voice-row-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.voice-selected-mark {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
}
.voice-selected-mark > .ui-icon {
  width: 11px;
  height: 11px;
}

.voice-locked-pill {
  padding: 2px 8px;
  font-size: 11px;
  line-height: 1.3;
  flex-shrink: 0;
}

.voice-row-meta {
  display: grid;
  grid-template-columns: minmax(108px, max-content) 74px;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.voice-row-meta.is-admin {
  grid-template-columns: minmax(108px, max-content) 74px minmax(88px, 114px);
}
.voice-lang-tag,
.voice-gender-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 4px 10px;
  border-radius: 6px;
  background: var(--surface-raised);
  border: 1px solid var(--line);
  color: var(--text-body);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}
.voice-flag-svg {
  display: block;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  overflow: hidden;
  flex-shrink: 0;
}
.voice-code-tag {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--surface-raised);
  border: 1px solid var(--line);
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.voice-row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-shrink: 0;
}
.voice-use-btn {
  min-height: 32px;
  min-width: 92px;
  padding: 5px 12px;
  border-radius: 8px;
  border-color: var(--btn-border);
  background: var(--btn-bg);
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
.btn.voice-use-btn:is(:hover, :focus-visible):not(:disabled) {
  background: var(--btn-bg-hover);
  border-color: var(--btn-border-hover);
  color: var(--ink);
}
.voice-use-btn.is-selected {
  background: var(--action);
  border-color: var(--action);
  color: var(--on-action);
  font-weight: 600;
}
.btn.voice-use-btn.is-selected:is(:hover, :focus-visible):not(:disabled) {
  background: var(--action-hover);
  border-color: var(--action-hover);
  color: var(--on-action);
}
.voice-use-btn.is-upgrade.upgrade-gold {
  background: var(--gold-bg);
  border-color: var(--gold-border);
  color: var(--gold-ink);
}
.voice-use-btn.is-upgrade.upgrade-diamond {
  background: var(--diamond-bg);
  border-color: var(--diamond-border);
  color: var(--diamond-ink);
}
.voice-use-btn > .ui-icon {
  width: 14px;
  height: 14px;
}
.voice-row-manage {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.voice-manage-btn {
  min-height: 32px;
  padding: 5px 10px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  justify-content: center;
}
.voice-manage-btn:first-child {
  min-width: 92px;
}
.voice-manage-btn:last-child {
  min-width: 78px;
}
.voice-manage-btn.is-restore {
  color: var(--success);
  background: var(--success-bg);
  border-color: var(--success-line);
}
.voice-manage-btn.is-restore:hover:not(:disabled) {
  border-color: var(--success);
  background: color-mix(in srgb, var(--success) 16%, transparent);
}
.voice-manage-btn .ui-icon {
  width: 13px;
  height: 13px;
}

.voice-picker-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-top: 1px solid var(--line);
  background: var(--surface-raised);
  color: var(--muted);
  flex-shrink: 0;
}
.voice-player-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.voice-player-orb {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  flex-shrink: 0;
  display: grid;
  place-items: center;
}
.voice-player-toggle {
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border-radius: 50%;
  flex-shrink: 0;
}
.voice-player-toggle.playing {
  background: var(--accent-soft);
  border-color: var(--accent-line);
  color: var(--accent);
}
.voice-player-toggle > .ui-icon {
  width: 14px;
  height: 14px;
}
.voice-player-toggle .loading-ring {
  width: 17px;
  height: 17px;
}
.voice-player-label {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}
.voice-player-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.voice-player-time {
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  white-space: nowrap;
}
.voice-picker-footer small,
.voice-picker-footer .text-button {
  font-size: 12px;
}
.voice-picker-footer .ui-icon {
  width: 13px;
  height: 13px;
}
.voice-empty {
  text-align: center;
  margin: auto;
  padding: 40px 16px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
}
.voice-picker-surface button:focus-visible,
.voice-picker-trigger:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

@media (hover: none), (pointer: coarse) {
  .voice-use-btn {
    opacity: 1;
    pointer-events: auto;
    transform: none;
  }
  .voice-picker-dialog .voice-picker-close,
  .voice-player-toggle {
    width: 40px;
    height: 40px;
  }
}
@container (max-width: 780px) {
  .voice-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px 12px;
  }
  .voice-row-meta,
  .voice-row-meta.is-admin {
    grid-column: 1 / -1;
    padding-left: 52px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .voice-lang-tag,
  .voice-gender-tag,
  .voice-code-tag {
    width: auto;
  }
  .voice-row.is-admin .voice-code-tag {
    max-width: 180px;
  }
}
@container (max-width: 540px) {
  .voice-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .voice-row-meta,
  .voice-row-meta.is-admin {
    padding-left: 0;
  }
  .voice-row-actions {
    grid-column: 1 / -1;
    justify-content: flex-start;
    flex-wrap: wrap;
    width: 100%;
  }
  .voice-row-manage {
    flex-wrap: wrap;
    flex: 1 1 auto;
  }
  .voice-use-btn,
  .voice-manage-btn,
  .voice-manage-btn:first-child,
  .voice-manage-btn:last-child {
    min-width: 0;
    min-height: 40px;
    flex: 1 1 auto;
  }
}
@media (max-width: 960px) {
  .voice-picker-body {
    grid-template-columns: 1fr;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .voice-picker-sidebar {
    border-right: 0;
    border-bottom: 1px solid var(--line);
    flex-direction: row;
    align-items: center;
    flex-wrap: wrap;
    padding: 12px 16px;
    gap: 10px;
  }
  .voice-filter-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .voice-filter-pills {
    flex-direction: row;
    flex-wrap: wrap;
  }
  .voice-filter-pill {
    width: auto;
    justify-content: center;
  }
  .voice-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px 12px;
  }
  .voice-row-meta,
  .voice-row-meta.is-admin {
    grid-column: 1 / -1;
    padding-left: 52px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .voice-lang-tag,
  .voice-gender-tag,
  .voice-code-tag {
    width: auto;
  }
}
@media (max-width: 760px) {
  .voice-picker-search .input {
    font-size: 16px;
    min-height: 44px;
    height: 44px;
  }
  .voice-picker-search > .ui-icon {
    top: 14px;
  }
}
@media (max-width: 600px) {
  .voice-picker-dialog {
    width: calc(100vw - 16px);
    max-height: calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)));
    border-radius: 18px;
  }
  .voice-picker-sidebar {
    flex-wrap: nowrap;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding: 10px 12px;
    flex-shrink: 0;
  }
  .voice-picker-sidebar::-webkit-scrollbar {
    display: none;
  }
  .voice-filter-group {
    flex-wrap: nowrap;
    flex-shrink: 0;
  }
  .voice-filter-pills {
    flex-wrap: nowrap;
  }
  .voice-filter-pill {
    flex-shrink: 0;
    min-height: 38px;
  }
  .voice-picker-topbar {
    padding: 12px 14px;
  }
  .voice-picker-tabs {
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .voice-picker-tabs::-webkit-scrollbar {
    display: none;
  }
  .voice-picker-tabs button {
    flex-shrink: 0;
    min-height: 40px;
  }
  .voice-picker-searchbar {
    width: 100%;
    min-width: 0;
    flex-wrap: wrap;
  }
  .voice-picker-search {
    max-width: none;
    min-width: 0;
    width: 100%;
  }
  .voice-picker-search .input {
    font-size: 16px;
    min-height: 44px;
    height: 44px;
  }
  .voice-picker-list {
    padding: 6px 10px 12px;
    min-height: 140px;
    max-height: none;
    overflow-y: visible;
  }
  .voice-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 10px;
  }
  .voice-row-meta,
  .voice-row-meta.is-admin {
    padding-left: 0;
  }
  .voice-row-actions {
    grid-column: 1 / -1;
    justify-content: flex-start;
    flex-wrap: wrap;
    width: 100%;
  }
  .voice-row-manage {
    flex-wrap: wrap;
    flex: 1 1 auto;
  }
  .voice-use-btn,
  .voice-manage-btn,
  .voice-manage-btn:first-child,
  .voice-manage-btn:last-child {
    opacity: 1;
    pointer-events: auto;
    transform: none;
    min-width: 0;
    min-height: 40px;
    flex: 1 1 auto;
  }
  .voice-player-label {
    display: none;
  }
  .voice-picker-footer {
    padding: 10px 14px max(12px, env(safe-area-inset-bottom));
    flex-wrap: wrap;
    flex-shrink: 0;
  }
}

@keyframes voice-card-enter {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .voice-row,
  .voice-picker-dialog[open] {
    animation: none;
    transition: none;
  }
}
</style>
