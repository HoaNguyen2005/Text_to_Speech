
<script setup>
import { ref, computed, onMounted } from 'vue';
import api from '@/services/api';
import { session } from '@/services/auth';
import UiIcon from '@/components/UiIcon.vue';
import StudioBanner from '@/components/StudioBanner.vue';
import { VOICE_NATIONS } from '@/constants/voiceNations';
import VoicePicker from '@/components/VoicePicker.vue';
import PaymentHistory from '@/components/PaymentHistory.vue';
import { confirmAction, useFeedback, notify } from '@/composables/useNotifications';

const users = ref([]);
const voices = ref([]);
const ttsProviders = ref([]);
const loading = ref(true);
const hasLoaded = ref(false);
const busy = ref('');
const errorMessage = useFeedback('error');
const successMessage = useFeedback('success');
const activeTab = ref('users');
const search = ref('');
const voiceSearch = ref('');
const roleFilter = ref('');
const tierFilter=ref(''),grantDays=ref(30);
const showVoiceForm = ref(false);
const voiceFormError = useFeedback('error');
const newVoice = ref({ name: '', gender: 'male', nation: 'vi', class:'free',description:'' });
let voiceCode;
const voiceLibrary=ref(null),librarySelected=ref('');
const audioFile = ref(null);
const audioInput = ref(null);
const filteredUsers = computed(() => users.value.filter(user =>
  (!roleFilter.value || user.role === roleFilter.value) &&
  (!tierFilter.value || (user.account_class||'free') === tierFilter.value) &&
  [user.fullName, user.email].join(' ').toLocaleLowerCase('vi-VN').includes(search.value.trim().toLocaleLowerCase('vi-VN'))));
const activeVoices = computed(() => voices.value.filter(voice => voice.is_active));
const stats = computed(() => [
  { label: 'Tổng tài khoản', value: users.value.length, icon: 'users' },
  { label: 'Đang hoạt động', value: users.value.filter(user => user.status === 'active').length, icon: 'check' },
  { label: 'Quản trị viên', value: users.value.filter(user => user.role === 'admin').length, icon: 'shield' },
  { label: 'Giọng đang dùng', value: activeVoices.value.length, icon: 'mic' }
]);
const initials = name => (name || '?').trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase();
const statusLabel = status => ({ active: 'Hoạt động', inactive: 'Tạm khóa', banned: 'Bị cấm' }[status] || status);
const isSelf = user => user._id === session.value?.user?._id;

async function fetchData() {
  loading.value = true;
  try {
    const [usersRes, voicesRes, providersRes] = await Promise.all([
      api.get('/api/auth/users'),
      api.get('/api/voices', { params: { include_locked: true } }),
      api.get('/api/voices/providers', { params: { include_locked: true } }),
    ]);
    users.value = usersRes.data;
    voices.value = voicesRes.data;
    ttsProviders.value = Array.isArray(providersRes.data) ? providersRes.data : [];
    hasLoaded.value = true;
    return true;
  } catch (error) {
    errorMessage.value = error.response?.data?.error || 'Không thể tải dữ liệu quản trị. Vui lòng thử lại.';
    return false;
  } finally { loading.value = false; }
}
async function reload() { errorMessage.value = ''; successMessage.value = ''; if (await fetchData()) notify('Đã làm mới dữ liệu quản trị.', { kind: 'success' }); }
onMounted(fetchData);

async function changeUser(user, field, value) {
  if (user[field] === value && !user.authSyncPending) return;
  if (field === 'role' && !await confirmAction(value === 'admin'
    ? 'Bạn có chắc muốn cấp quyền quản trị viên cho tài khoản này?'
    : 'Bạn có chắc muốn chuyển tài khoản này về người dùng?', { title: 'Thay đổi quyền truy cập', confirmLabel: 'Lưu thay đổi' })) return;
  busy.value = user._id;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await api.put('/api/auth/users/' + user._id + '/' + field, { [field]: value });
    if (await fetchData()) successMessage.value = 'Thông tin tài khoản đã được cập nhật.';
  } catch (error) {
    errorMessage.value = error.response?.data?.error || 'Không thể cập nhật tài khoản. Vui lòng thử lại.';
    await fetchData();
  } finally { busy.value = ''; }
}
async function onUserChange(user, field, event) {
  const value = event.target.value;
  // Keep the displayed value tied to the saved account until the request completes.
  event.target.value = user[field];
  await changeUser(user, field, value);
}
async function changeTier(user,event){
  const account_class=event.target.value;event.target.value=user.account_class||'free';
  const durationKey = grantDays.value === 30 ? 'Cấp 30 ngày' : grantDays.value === 365 ? 'Cấp 365 ngày' : 'Cấp vĩnh viễn';
  if(!await confirmAction({
    key: 'Đổi hạng tài khoản {0} sang {1} ({2})?',
    params: [user.fullName || user.email, account_class.toUpperCase(), { key: durationKey }],
  },{title:'Thay đổi gói tài khoản',confirmLabel:'Lưu thay đổi'}))return;
  busy.value=user._id;
  try{await api.put(`/api/auth/users/${user._id}/account-class`,{account_class,duration_days:grantDays.value});await fetchData();notify('Đã cập nhật gói tài khoản.',{kind:'success'});}
  catch(error){errorMessage.value=error.response?.data?.error||'Không thể cập nhật tài khoản. Vui lòng thử lại.';}finally{busy.value='';}
}
function handleFileUpload(event) { audioFile.value = event.target.files[0] || null; }
async function addVoice() {
  if (busy.value) return;
  errorMessage.value = '';
  successMessage.value = '';
  voiceFormError.value = '';
  if (!newVoice.value.name.trim() || !audioFile.value) {
    voiceFormError.value = 'Vui lòng nhập đầy đủ thông tin và chọn file âm thanh mẫu.';
    return;
  }
  busy.value = 'new-voice';
  const body = new FormData();
  body.append('name', newVoice.value.name.trim());
  body.append('gender', newVoice.value.gender);
  body.append('nation', newVoice.value.nation || 'vi');
  body.append('class',newVoice.value.class);body.append('description',newVoice.value.description);
  body.append('audio_file', audioFile.value);
  try {
    voiceCode ||= `voice_${crypto.randomUUID().replaceAll('-', '')}`;
    body.append('voice_id', voiceCode);
    await api.post('/api/voices', body);
    voiceCode = undefined;
    newVoice.value = { name: '', gender: 'male', nation: 'vi', class:'free',description:'' };
    audioFile.value = null;
    if (audioInput.value) audioInput.value.value = '';
    showVoiceForm.value = false;
    voiceSearch.value = '';
    if (await fetchData()) successMessage.value = 'Giọng mẫu mới đã được thêm vào thư viện chung.';
  } catch (error) {
    voiceFormError.value = error.response?.data?.error || 'Không thể thêm giọng mẫu. Vui lòng kiểm tra kết nối và thử lại.';
  } finally { busy.value = ''; }
}
async function toggleVoiceLock(voice) {
  if (busy.value) return;
  const lock = voice.is_active;
  if (!await confirmAction({
    key: lock ? 'Khóa giọng “{0}” để người dùng không còn thấy hoặc chọn giọng này?' : 'Mở khóa giọng “{0}” để người dùng có thể chọn lại?',
    params: [voice.name]
  }, {
    title: lock ? 'Khóa giọng đọc' : 'Mở khóa giọng đọc',
    confirmLabel: lock ? 'Khóa' : 'Mở khóa',
    danger: lock
  })) return;
  busy.value = voice._id;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const { data } = await api.put('/api/voices/' + voice._id, { is_active: !lock });
    voices.value = voices.value.map(row => row._id === voice._id ? data.data : row);
    successMessage.value = lock ? 'Đã khóa giọng đọc.' : 'Đã mở khóa giọng đọc.';
  } catch (error) { errorMessage.value = error.response?.data?.error || 'Không thể đổi trạng thái giọng đọc.'; }
  finally { busy.value = ''; }
}
async function toggleProviderLock(provider) {
  if (busy.value) return;
  const lock = provider.is_active;
  if (!await confirmAction({
    key: lock
      ? 'Khóa bộ tạo giọng “{0}” để người dùng tạm thời không thể chọn hoặc tạo âm thanh bằng bộ này?'
      : 'Mở khóa bộ tạo giọng “{0}” để người dùng có thể sử dụng lại?',
    params: [provider.name]
  }, {
    title: lock ? 'Khóa bộ tạo giọng' : 'Mở khóa bộ tạo giọng',
    confirmLabel: lock ? 'Khóa' : 'Mở khóa',
    danger: lock
  })) return;
  busy.value = `provider:${provider.provider_id}`;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const { data } = await api.put(`/api/voices/providers/${provider._id || provider.provider_id}`, { is_active: !lock });
    ttsProviders.value = ttsProviders.value.map(row => row.provider_id === provider.provider_id ? data.data : row);
    successMessage.value = lock ? 'Đã khóa bộ tạo giọng.' : 'Đã mở khóa bộ tạo giọng.';
  } catch (error) { errorMessage.value = error.response?.data?.error || 'Không thể đổi trạng thái bộ tạo giọng.'; }
  finally { busy.value = ''; }
}
</script>

<template>
  <StudioBanner :title="$t('Tổng quan quản trị')" icon="shield" :eyebrow="$t('Quản trị viên')" :description="$t('Theo dõi tài khoản, phân quyền truy cập và xây dựng thư viện giọng đọc cho không gian Text2Speech.')">
    <button type="button" class="btn" :disabled="loading || !!busy" @click="reload"><UiIcon name="refresh" />{{ $t("Làm mới dữ liệu") }}</button>
  </StudioBanner>
  <button v-if="errorMessage && !loading" type="button" class="btn small" @click="reload"><UiIcon name="refresh" />{{ $t('Thử lại') }}</button>
  <div v-if="loading" class="notice" role="status"><span class="spinner" aria-hidden="true"></span>{{ $t("Đang tải dữ liệu quản trị…") }}</div>
  <template v-else-if="hasLoaded">
    <div class="stat-grid"><section v-for="stat in stats" :key="stat.label" class="panel stat-card"><div><p>{{ $t(stat.label) }}</p><strong>{{ stat.value }}</strong></div><span class="stat-icon"><UiIcon :name="stat.icon" /></span></section></div>
    <div class="section-tabs" :aria-label="$t('Danh mục quản trị')">
      <button type="button" :class="{ active: activeTab === 'users' }" :aria-pressed="activeTab === 'users'" @click="activeTab = 'users'"><UiIcon name="users" />{{ $t("Tài khoản") }}<span class="tab-count">{{ users.length }}</span></button>
      <button type="button" :class="{ active: activeTab === 'voices' }" :aria-pressed="activeTab === 'voices'" @click="activeTab = 'voices'"><UiIcon name="mic" />{{ $t("Giọng đọc") }}<span class="tab-count">{{ voices.length }}</span></button>
      <button type="button" :class="{ active: activeTab === 'providers' }" :aria-pressed="activeTab === 'providers'" @click="activeTab = 'providers'"><UiIcon name="wave" />{{ $t('Bộ tạo giọng') }}<span class="tab-count">{{ ttsProviders.length }}</span></button>
      <button type="button" :class="{active:activeTab==='payments'}" :aria-pressed="activeTab==='payments'" @click="activeTab='payments'">{{ $t('Giao dịch nạp tiền') }}</button>
    </div>
    <PaymentHistory v-if="activeTab==='payments'" :users="users" admin />
    <section v-if="activeTab === 'users'" class="panel flush" aria-labelledby="users-heading">
      <div class="panel-heading"><div><h2 id="users-heading">{{ $t("Danh sách tài khoản") }}</h2><p>{{ $t("Quyền truy cập và trạng thái hoạt động của người dùng.") }}</p></div><span class="pill">{{ users.length }} {{ $t("tài khoản") }}</span></div>
      <div class="toolbar table-toolbar admin-users-toolbar">
        <div class="field admin-toolbar-search">
          <label for="admin-user-search">{{ $t('Tìm kiếm') }}</label>
          <div class="search-field"><UiIcon name="search" /><input id="admin-user-search" v-model="search" type="search" class="input" :aria-label="$t('Tìm tài khoản')" :placeholder="$t('Tìm tên hoặc email…')" /></div>
        </div>
        <div class="field admin-toolbar-field">
          <label for="admin-role-filter">{{ $t('Vai trò') }}</label>
          <select id="admin-role-filter" v-model="roleFilter" class="input role-filter" :aria-label="$t('Lọc theo vai trò')"><option value="">{{ $t("Tất cả vai trò") }}</option><option value="user">{{ $t("Người dùng") }}</option><option value="admin">{{ $t("Quản trị viên") }}</option></select>
        </div>
        <div class="field admin-toolbar-field">
          <label for="admin-tier-filter">{{ $t('Hạng tài khoản') }}</label>
          <select id="admin-tier-filter" v-model="tierFilter" class="input role-filter" :aria-label="$t('Lọc hạng tài khoản')"><option value="">{{ $t('Tất cả hạng tài khoản') }}</option><option value="free">Free</option><option value="gold">Gold</option><option value="diamond">Diamond</option></select>
        </div>
      </div>
      <div class="admin-grant-bar">
        <label for="admin-grant-days">{{ $t('Thời hạn khi cấp gói') }}</label>
        <select id="admin-grant-days" v-model="grantDays" class="input role-filter" :aria-label="$t('Thời hạn cấp gói')"><option :value="30">{{ $t('Cấp 30 ngày') }}</option><option :value="365">{{ $t('Cấp 365 ngày') }}</option><option :value="null">{{ $t('Cấp vĩnh viễn') }}</option></select>
        <small class="text-muted">{{ $t('Áp dụng khi đổi hạng tài khoản trong bảng bên dưới.') }}</small>
      </div>
      <div v-if="!filteredUsers.length" class="empty-state"><div class="empty-icon"><UiIcon name="users" /></div><h2>{{ $t("Chưa có tài khoản phù hợp") }}</h2><p>{{ $t("Thử đổi từ khóa hoặc bộ lọc vai trò.") }}</p></div>
      <div v-else class="table-scroll" tabindex="0" role="region" :aria-label="$t('Bảng tài khoản — cuộn ngang để xem các cột')">
        <table class="data-table"><thead><tr><th scope="col">{{ $t("Tài khoản") }}</th><th scope="col">{{ $t("Giới tính") }}</th><th scope="col">{{ $t("Vai trò") }}</th><th scope="col">{{ $t("Trạng thái") }}</th><th scope="col">{{ $t("Hạng & Thời hạn") }}</th><th scope="col">{{ $t("Thiết lập") }}</th></tr></thead>
          <tbody><tr v-for="user in filteredUsers" :key="user._id">
            <td><div class="table-person"><span class="table-avatar" :class="(user.account_class === 'gold' || user.account_class === 'diamond') ? `avatar-tier-${user.account_class}` : ''">{{ initials(user.fullName || user.email) }}</span><div><strong :class="(user.account_class === 'gold' || user.account_class === 'diamond') ? `tier-text-${user.account_class}` : ''">{{ user.fullName || $t("Chưa có tên") }} <span v-if="isSelf(user)" class="self-label">{{ $t("Bạn") }}</span></strong><small>{{ user.email }}</small><small v-if="user.authSyncPending" class="pending-label">{{ $t("Chờ đồng bộ · Chọn lại quyền hoặc trạng thái mong muốn") }}</small></div></div></td>
            <td class="text-muted">{{ user.gender === 'male' ? $t("Nam") : user.gender === 'female' ? $t("Nữ") : $t("Khác") }}</td>
            <td><span class="pill" :class="{ purple: user.role === 'admin' }">{{ user.role === 'admin' ? $t("Quản trị viên") : $t("Người dùng") }}</span></td>
            <td><span class="pill" :class="{ green: user.status === 'active', amber: user.status === 'inactive', red: user.status === 'banned' }">{{ $t(statusLabel(user.status)) }}</span></td>
            <td><div class="admin-tier-cell"><select :value="user.account_class||'free'" class="input admin-table-select" :disabled="!!busy" :aria-label="$t('Gói tài khoản')" @change="changeTier(user,$event)"><option value="free">Free</option><option value="gold">Gold</option><option value="diamond">Diamond</option></select><small class="text-muted">{{ user.subscription_expires_at?new Date(user.subscription_expires_at).toLocaleDateString($locale):$t('Không giới hạn thời hạn') }}</small></div></td><td><div class="table-actions">
              <select :value="user.status" class="input" :disabled="!!busy || isSelf(user)" :aria-label="$t('Trạng thái của ')+user.email" @change="onUserChange(user, 'status', $event)"><option value="active">{{ $t("Hoạt động") }}</option><option value="inactive">{{ $t("Tạm khóa") }}</option><option value="banned">{{ $t("Bị cấm") }}</option></select>
              <select :value="user.role" class="input" :disabled="!!busy || isSelf(user)" :aria-label="$t('Vai trò của ')+user.email" @change="onUserChange(user, 'role', $event)"><option value="user">{{ $t("Người dùng") }}</option><option value="admin">{{ $t("Quản trị viên") }}</option></select>
            </div></td>
          </tr></tbody>
        </table>
      </div>
      <div class="table-footer">{{ $t("Hiển thị") }} {{ filteredUsers.length }} / {{ users.length }} {{ $t("tài khoản") }}</div>
    </section>
    <div v-else-if="activeTab==='voices'" class="studio-stack">
      <section v-if="showVoiceForm" class="panel">
        <div class="panel-heading"><div><h2><UiIcon name="mic" />{{ $t("Thêm giọng mẫu chung") }}</h2><p>{{ $t("Giọng mới sẽ xuất hiện trong thư viện của người dùng.") }}</p></div><button type="button" class="btn small" :disabled="!!busy" @click="showVoiceForm = false" :aria-label="$t('Đóng biểu mẫu giọng mẫu')"><UiIcon name="close" /></button></div>
        <form class="inline-form" @submit.prevent="addVoice">
          <div class="field"><label for="voice-name">{{ $t("Tên hiển thị") }}</label><input id="voice-name" v-model="newVoice.name" class="input" :placeholder="$t('VD: Giọng Nam Hà Nội')" maxlength="200" required :disabled="!!busy" /></div>
          <div class="field"><label for="voice-gender">{{ $t("Giới tính giọng đọc") }}</label><select id="voice-gender" v-model="newVoice.gender" class="input" :disabled="!!busy"><option value="male">{{ $t("Nam") }}</option><option value="female">{{ $t("Nữ") }}</option></select></div>
          <div class="field"><label for="voice-nation">{{ $t('Ngôn ngữ / Quốc gia') }}</label><select id="voice-nation" v-model="newVoice.nation" class="input" :disabled="!!busy"><option v-for="n in VOICE_NATIONS" :key="n.code" :value="n.code">{{ $t(n.label) }}</option></select></div>
          <div class="field"><label for="voice-class">{{ $t('Phân hạng giọng') }}</label><select id="voice-class" v-model="newVoice.class" class="input" :disabled="!!busy"><option value="free">Free</option><option value="gold">Gold</option><option value="diamond">Diamond</option></select></div>
          <div class="field form-wide"><label for="voice-description">{{ $t('Mô tả') }}</label><textarea id="voice-description" v-model="newVoice.description" class="input" maxlength="500" rows="2" :disabled="!!busy" /></div>
          <div class="field form-wide"><label for="voice-audio">{{ $t("File âm thanh mẫu") }}</label><input id="voice-audio" ref="audioInput" class="input" type="file" accept="audio/*" @change="handleFileUpload" required :disabled="!!busy" /></div>
          <div class="form-wide"><button type="submit" class="btn primary" :disabled="!!busy"><span v-if="busy === 'new-voice'" class="spinner" aria-hidden="true"></span><UiIcon v-else name="plus" />{{ busy === 'new-voice' ? $t("Đang thêm giọng…") : $t("Lưu giọng mẫu") }}</button></div>
        </form>
      </section>
      <section class="panel" aria-labelledby="voices-heading">
        <div class="panel-heading"><div><h2 id="voices-heading">{{ $t("Thư viện giọng đọc") }}</h2><p>{{ $t("Quản lý giọng mẫu chung và giọng cá nhân của bạn.") }}</p></div><button type="button" class="btn primary" :disabled="!!busy" @click="showVoiceForm = !showVoiceForm"><UiIcon name="plus" />{{ $t("Thêm giọng mẫu") }}</button></div>
        <div v-if="ttsProviders.some(p => !p.is_active)" class="notice provider-lock-notice">
          <span>{{ $t('Có bộ tạo giọng đang bị khóa.') }}</span>
          <button type="button" class="text-button" @click="activeTab = 'providers'">{{ $t('Quản lý bộ tạo giọng') }}</button>
        </div>
        <VoicePicker ref="voiceLibrary" v-model="librarySelected" :voices="voices" :loading="loading" :disabled="!!busy" manage admin inline @lock="toggleVoiceLock" @refresh="fetchData" />
      </section>
    </div>
    <section v-else-if="activeTab==='providers'" class="panel flush" aria-labelledby="providers-heading">
      <div class="panel-heading">
        <div>
          <h2 id="providers-heading">{{ $t('Quản lý bộ tạo giọng') }}</h2>
          <p>{{ $t('Khóa hoặc mở khóa các bộ tạo giọng (Edge-TTS + OpenVoice, VieNeu-TTS) trên toàn hệ thống.') }}</p>
        </div>
        <span class="pill">{{ ttsProviders.length }} {{ $t('bộ tạo giọng') }}</span>
      </div>
      <div class="table-scroll" tabindex="0" role="region" :aria-label="$t('Quản lý bộ tạo giọng')">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">{{ $t('Bộ tạo giọng') }}</th>
              <th scope="col">{{ $t('Mã định danh') }}</th>
              <th scope="col">{{ $t('Nhân xử lý') }}</th>
              <th scope="col">{{ $t('Giọng tiêu chuẩn') }}</th>
              <th scope="col">{{ $t('Trạng thái') }}</th>
              <th scope="col" class="voice-actions-column">{{ $t('Thao tác') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="provider in ttsProviders" :key="provider.provider_id">
              <td>
                <div class="provider-cell">
                  <strong>{{ provider.name }}</strong>
                  <small class="text-muted">{{ provider.description }}</small>
                </div>
              </td>
              <td><code class="provider-code">{{ provider.provider_id }}</code></td>
              <td class="text-muted">{{ provider.engine_label }}</td>
              <td>{{ provider.standard_voice_count }} {{ $t('giọng') }}</td>
              <td>
                <span class="pill" :class="provider.is_active ? 'green' : 'amber'">
                  {{ provider.is_active ? $t('Hoạt động') : $t('Đã khóa') }}
                </span>
              </td>
              <td class="voice-actions-column">
                <button
                  type="button"
                  class="btn small"
                  :class="{ danger: provider.is_active, primary: !provider.is_active }"
                  :disabled="!!busy"
                  @click="toggleProviderLock(provider)"
                >
                  <span v-if="busy === `provider:${provider.provider_id}`" class="spinner" aria-hidden="true"></span>
                  {{ provider.is_active ? $t('Khóa') : $t('Mở khóa') }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="table-footer">{{ $t('Hiển thị') }} {{ ttsProviders.filter(p => p.is_active).length }} / {{ ttsProviders.length }} {{ $t('bộ tạo giọng') }}</div>
    </section>
  </template>
</template>

<style scoped>
.admin-users-toolbar { display: grid; grid-template-columns: minmax(220px, 1.4fr) repeat(2, minmax(160px, 1fr)); gap: 12px; align-items: end; }
.admin-toolbar-search .search-field { max-width: none; min-width: 0; }
.admin-toolbar-field > label, .admin-toolbar-search > label { font-size: 12px; color: var(--muted); font-weight: 600; }
.admin-users-toolbar .role-filter { width: 100%; max-width: none; font-size: 13px; min-height: 40px; }
.admin-users-toolbar .search-field .input { min-height: 40px; font-size: 13px; }
.admin-users-toolbar .search-field > .ui-icon { top: 12px; }
.admin-grant-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px 24px; border-bottom: 1px solid var(--line); background: var(--surface-raised); }
.admin-grant-bar > label { font-size: 12px; font-weight: 600; color: var(--ink); }
.admin-grant-bar > select { width: auto; min-width: 160px; min-height: 36px; font-size: 12px; }
.admin-tier-cell { display: grid; gap: 8px; min-width: 124px; }
.admin-table-select { min-height: 36px; padding: 6px 28px 6px 10px; font-size: 12px; border-radius: 8px; }
.voice-code { min-width: 12ch; max-width: 26ch; overflow-wrap: anywhere; }
.provider-cell { display: grid; gap: 4px; max-width: 360px; }
.provider-cell small { line-height: 1.5; }
.provider-code { display: inline-block; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--surface-raised); font-family: var(--font-mono); font-size: 11px; color: var(--ink); }
.provider-lock-notice { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
.data-table .voice-actions-column { text-align: center; }
.admin-voice-actions { display: inline-grid; grid-template-columns: repeat(2, 1fr); gap: 8px; white-space: nowrap; }
.admin-feedback { margin-bottom: 16px; }
.role-filter { width: auto; max-width: 200px; font-size: 12px; }
.self-label { margin-left: 6px; color: var(--muted); font-size: 11px; font-weight: 500; }
.table-person .pending-label { color: var(--warning); }
@media (max-width: 950px) { .admin-users-toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); } .admin-grant-bar { padding: 12px 20px; } }
@media (max-width: 760px) {
  .admin-users-toolbar .role-filter,
  .admin-users-toolbar .search-field .input,
  .admin-grant-bar > select,
  .admin-table-select { min-height: 44px; font-size: 16px; }
  .admin-users-toolbar .search-field > .ui-icon { top: 14px; }
}
@media (max-width: 640px) {
  .admin-grant-bar { padding: 12px 18px; }
  .data-table th, .data-table td { padding: 12px 14px; }
}
@media (max-width: 560px) {
  .admin-users-toolbar { grid-template-columns: minmax(0, 1fr); }
  .admin-grant-bar > select { width: 100%; min-width: 0; }
}
</style>
