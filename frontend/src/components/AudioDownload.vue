<script setup>
import { ref } from 'vue';
import api from '@/services/api';
import UiIcon from './UiIcon.vue';
import { useFeedback } from '@/composables/useNotifications';

const props = defineProps({
  endpoint: { type: String, default: '' },
  fallbackUrl: { type: String, default: '' },
  filename: { type: String, default: '' },
  label: { type: String, default: 'Tải âm thanh' },
  disabled: Boolean,
});

const busy = ref(false);
const error = useFeedback('error');

function buildFilename(raw, fallbackExt = 'mp3') {
  const clean = String(raw || '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} _.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90)
    .trim()
    .replace(/[. ]+$/g, '');
  if (!clean) return `text2speech.${fallbackExt}`;
  return /\.(mp3|wav|ogg|m4a)$/i.test(clean) ? clean : `${clean}.${fallbackExt}`;
}

function filenameFromHeaders(disposition, type) {
  if (typeof disposition === 'string') {
    const utf8 = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
    if (utf8?.[1]) {
      try {
        return decodeURIComponent(utf8[1].trim().replace(/^["']|["']$/g, ''));
      } catch {}
    }
    const basic = disposition.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i);
    const picked = (basic?.[1] || basic?.[2] || '').trim();
    if (picked) return picked;
  }
  const ext = type?.includes('wav') ? 'wav' : type?.includes('ogg') ? 'ogg' : type?.includes('mp4') ? 'm4a' : 'mp3';
  return buildFilename(props.filename, ext);
}

function triggerAnchor(href, downloadName, isObjectUrl = false) {
  const link = document.createElement('a');
  link.href = href;
  link.download = downloadName;
  link.rel = 'noopener';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
  if (isObjectUrl) {
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  }
}

async function download() {
  if (busy.value || props.disabled || (!props.endpoint && !props.fallbackUrl)) return;
  busy.value = true;
  error.value = '';
  try {
    if (props.endpoint) {
      const response = await api.get(props.endpoint, { responseType: 'blob', timeout: 60000 });
      const contentType = String(response.headers?.['content-type'] || response.data?.type || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const payload = JSON.parse(await response.data.text());
        if (!payload?.url) throw new Error('Chưa tải được tệp âm thanh. Hãy thử lại.');
        triggerAnchor(payload.url, payload.filename || buildFilename(props.filename));
      } else {
        const downloadName = filenameFromHeaders(response.headers?.['content-disposition'], contentType);
        const objectUrl = URL.createObjectURL(response.data);
        triggerAnchor(objectUrl, downloadName, true);
      }
    } else if (props.fallbackUrl) {
      triggerAnchor(props.fallbackUrl, buildFilename(props.filename));
    }
  } catch (failure) {
    let message = failure?.message;
    if (failure?.response?.data instanceof Blob) {
      try {
        message = JSON.parse(await failure.response.data.text()).error;
      } catch {}
    } else if (failure?.response?.data?.error) {
      message = failure.response.data.error;
    }
    error.value = message || 'Chưa tải được tệp âm thanh. Hãy thử lại.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <button
    type="button"
    class="btn small"
    :disabled="busy || disabled || (!endpoint && !fallbackUrl)"
    @click="download"
  >
    <span v-if="busy" class="spinner" aria-hidden="true" />
    <UiIcon v-else name="download" />
    {{ $t(label) }}
  </button>
</template>
