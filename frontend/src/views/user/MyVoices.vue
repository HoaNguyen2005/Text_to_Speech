<script setup>
import { computed, onMounted, ref } from 'vue';
import api from '@/services/api';
import { session } from '@/services/auth';
import { notify } from '@/composables/useNotifications';
import StudioBanner from '@/components/StudioBanner.vue';
import VoicePicker from '@/components/VoicePicker.vue';
import AccountUsage from '@/components/AccountUsage.vue';
const voices = ref([]);
const loading = ref(false);
const mine = computed(() => voices.value.filter(voice =>
  !voice.is_global && String(voice.user_id) === String(session.value?.user?._id)
));

async function load() {
  loading.value = true;
  try {
    const { data } = await api.get('/api/book-jobs/voices', { params: { provider: 'edge' } });
    voices.value = data.voices;
  } catch (error) {
    notify(error.response?.data?.error || 'Không tải được danh sách giọng.', { kind: 'error' });
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>
<template>
  <StudioBanner :title="$t('Giọng của bạn')" icon="mic" :eyebrow="$t('Thư viện giọng đọc')" :description="$t('Thêm bản ghi âm, nghe mẫu và chỉnh sửa giọng riêng của bạn.')" />
  <section class="panel">
    <AccountUsage scope="voices" />
    <div class="panel-heading">
      <div>
        <h2>{{ $t('Giọng của bạn') }}</h2>
        <p>{{ $t('Chỉ tài khoản của bạn có thể xem và chỉnh sửa các giọng này.') }}</p>
      </div>
      <span class="pill">{{ mine.length }}</span>
    </div>
    <VoicePicker :voices="voices" :loading="loading" manage inline initial-group="mine" @refresh="load" />
  </section>
</template>
<style scoped>
.panel > .account-usage { margin-bottom: 20px; padding-bottom: 20px; border-bottom: 1px solid var(--line); }
@media (max-width: 520px) { .panel { padding: 14px; } }
</style>
