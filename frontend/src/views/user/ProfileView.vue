<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '@/services/api';
import { session, manageAccount, refreshSession } from '@/services/auth';
import {useAccountTier} from '@/composables/useAccountTier';
import AccountUsage from '@/components/AccountUsage.vue';
import PaymentHistory from '@/components/PaymentHistory.vue';
import { notify } from '@/composables/useNotifications';
import StudioBanner from '@/components/StudioBanner.vue';
import UiIcon from '@/components/UiIcon.vue';
const form = ref({ fullName: '', gender: 'other', profile_version: 0 });
let loadedProfile;
const loading = ref(true);
const saving = ref(false);
const failed = ref(false);
const {tier,openUpgrade}=useAccountTier();

const tierClass = computed(() => tier.value?.effective_class || session.value?.user?.account_class || 'free');
const tierLabel = computed(() => ({ free: 'Free', gold: 'Gold', diamond: 'Diamond' })[tierClass.value] || 'Free');
const initials = computed(() => {
  const source = form.value.fullName || session.value?.user?.email || 'T';
  return source.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase() || 'T';
});
const tierTextClass = computed(() => (tierClass.value === 'gold' || tierClass.value === 'diamond') ? `tier-text-${tierClass.value}` : '');
const avatarTierClass = computed(() => (tierClass.value === 'gold' || tierClass.value === 'diamond') ? `avatar-tier-${tierClass.value}` : '');

function applyProfile(user) {
  loadedProfile={fullName:user.fullName||'',gender:user.gender||'other'};
  form.value = {
    fullName: user.fullName || '',
    gender: user.gender || 'other',
    profile_version: user.profile_version || 0,
  };
  session.value = { ...session.value, user };
}
watch(()=>session.value?.user?.profile_version,version=>{
  const user=session.value?.user;
  // A plan update changes the shared version without changing profile fields.
  if(user&&loadedProfile&&user.fullName===loadedProfile.fullName&&user.gender===loadedProfile.gender)form.value.profile_version=version||0;
});

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    const { data } = await api.get('/api/auth/me');
    applyProfile(data.user);
    session.value.tier_info=data.tier_info;
  } catch (error) {
    failed.value = true;
    notify(error.response?.data?.error || 'Không tải được thông tin cá nhân.', { kind: 'error' });
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    const { data } = await api.patch('/api/auth/me', { ...form.value, fullName: form.value.fullName.trim() });
    applyProfile(data.user);
    notify('Đã cập nhật thông tin cá nhân.', { kind: 'success' });
    await refreshSession().catch(()=>{});
  } catch (error) {
    notify(error.response?.data?.error || 'Không lưu được thông tin cá nhân.', { kind: 'error' });
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>
<template>
  <StudioBanner :title="$t('Thông tin cá nhân')" icon="user" :eyebrow="$t('Tài khoản của bạn')" :description="$t('Cập nhật hồ sơ và quản lý tài khoản của bạn.')" />
  <div v-if="loading" class="notice" role="status"><LoadingRing />{{ $t('Đang tải…') }}</div>
  <button v-else-if="failed" type="button" class="btn" @click="load">{{ $t('Tải lại') }}</button>
  <div v-else class="profile-grid">
    <section class="panel"><div class="panel-heading"><h2><UiIcon name="user" />{{ $t('Hồ sơ của tôi') }}</h2></div>
      <div class="profile-hero" :class="'hero-' + tierClass">
        <div class="profile-avatar-hero" :class="avatarTierClass" aria-hidden="true">
          <span>{{ initials }}</span>
          <span v-if="tierClass !== 'free'" class="avatar-tier-spark">{{ tierClass === 'diamond' ? '◆' : '✦' }}</span>
        </div>
        <div class="profile-hero-meta">
          <div class="profile-hero-title">
            <strong class="profile-hero-name" :class="tierTextClass">{{ form.fullName || session.user.email }}</strong>
            <span class="pill" :class="tierClass !== 'free' ? tierClass : ''">
              <span class="tier-sparkle-wrap" :class="tierClass !== 'free' ? 'is-' + tierClass : ''">
                <span :class="tierTextClass">{{ tierLabel }}</span>
              </span>
            </span>
          </div>
          <small class="text-muted">{{ session.user.email }}</small>
        </div>
      </div>
      <form class="profile-form" @submit.prevent="save"><fieldset :disabled="saving">
        <div class="field"><label for="profile-name">{{ $t('Họ và tên') }}</label><input id="profile-name" v-model="form.fullName" class="input" required maxlength="200" autocomplete="name" /></div>
        <div class="field"><label for="profile-gender">{{ $t('Giới tính') }}</label><select id="profile-gender" v-model="form.gender" class="input"><option value="male">{{ $t('Nam') }}</option><option value="female">{{ $t('Nữ') }}</option><option value="other">{{ $t('Khác') }}</option></select></div>
        <div class="field"><label for="profile-email">Email</label><input id="profile-email" :value="session.user.email" class="input" readonly type="email" /></div>
      </fieldset><button type="submit" class="btn primary" :disabled="saving||!form.fullName.trim()"><LoadingRing v-if="saving" /><UiIcon v-else name="check" />{{ $t(saving?'Đang lưu…':'Lưu thay đổi') }}</button></form>
    </section>
    <div class="studio-stack">
      <section class="panel" :class="'tier-panel-' + tierClass">
        <h2>{{ $t('Tài khoản của bạn') }}</h2>
        <div class="profile-plan-wrap">
          <span class="tier-sparkle-wrap" :class="tierClass !== 'free' ? 'is-' + tierClass : ''">
            <span class="profile-plan" :class="tierTextClass">{{ tierLabel }}</span>
          </span>
        </div>
        <p v-if="tier?.subscription_expires_at" class="text-muted">{{ $t('Có hiệu lực đến {0}',[new Date(tier.subscription_expires_at).toLocaleDateString($locale)]) }}</p>
        <p v-else-if="tierClass!=='free'" class="text-muted">{{ $t('Không giới hạn thời hạn') }}</p>
        <button type="button" class="btn primary full profile-upgrade" @click="openUpgrade()"><UiIcon name="arrow" />{{ $t('Nâng cấp / Gia hạn gói') }}</button>
        <AccountUsage :show-upgrade="false" />
      </section>
      <section class="panel"><h2>{{ $t('Bảo mật tài khoản') }}</h2><p class="text-muted">{{ $t('Quản lý email, mật khẩu và các phiên đăng nhập.') }}</p><button class="btn" type="button" @click="manageAccount"><UiIcon name="shield" />{{ $t('Quản lý tài khoản') }}</button></section>
    </div>
  </div>
  <section v-if="tier" class="panel plan-comparison"><h2>{{ $t('So sánh quyền lợi') }}</h2><div class="table-scroll" tabindex="0" role="region" :aria-label="$t('So sánh quyền lợi')"><table class="data-table"><thead><tr><th>{{ $t('Gói tài khoản') }}</th><th>{{ $t('Bài giảng / ngày') }}</th><th>{{ $t('Ký tự / bài') }}</th><th>{{ $t('Sách / ngày') }}</th><th>{{ $t('Phút / sách') }}</th><th>{{ $t('Giọng riêng') }}</th><th>{{ $t('AI chỉnh sửa / sách') }}</th></tr></thead><tbody><tr v-for="(item,key) in tier.catalog" :key="key" :class="{ 'is-current-plan': key === tierClass }"><td><span class="pill" :class="key !== 'free' ? key : ''"><span :class="key !== 'free' ? `tier-text-${key}` : ''">{{ ({free:'Free',gold:'Gold',diamond:'Diamond'})[key] }}</span></span></td><td>{{ item.lecturesPerDay }}</td><td>{{ item.lectureChars.toLocaleString($locale) }}</td><td>{{ item.booksPerDay }}</td><td>{{ item.bookMinutes }}</td><td>{{ item.maxVoices }}</td><td>{{ item.maxRevisions??$t('Không giới hạn') }}</td></tr></tbody></table></div><button class="btn primary" type="button" @click="openUpgrade()">{{ $t('Xem bảng giá và nâng cấp') }}</button></section>
  <PaymentHistory v-if="!loading && !failed && session?.user?.role !== 'admin'" />
</template>
<style scoped>
.profile-grid{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(240px,1fr);align-items:start;gap:24px}
.profile-hero{position:relative;display:flex;align-items:center;gap:16px;padding:16px 18px;margin-bottom:22px;border:1px solid var(--line);border-radius:12px;background:var(--surface-raised);transition:border-color .2s,box-shadow .2s}
.profile-hero.hero-gold{border:1px solid transparent;background-origin:border-box;background-clip:padding-box,border-box;background-image:linear-gradient(135deg,var(--gold-surface),var(--surface-raised) 74%),linear-gradient(130deg,var(--gold-edge-1),var(--gold-edge-2) 48%,var(--gold-edge-3));box-shadow:inset 0 1px 0 rgb(255 255 255 / 45%),0 6px 20px -12px var(--gold-glow)}
.profile-hero.hero-diamond{border:1px solid transparent;background-origin:border-box;background-clip:padding-box,border-box;background-image:linear-gradient(135deg,var(--diamond-surface),var(--surface-raised) 74%),linear-gradient(130deg,var(--diamond-edge-1),var(--diamond-edge-2) 48%,var(--diamond-edge-3));box-shadow:inset 0 1px 0 rgb(255 255 255 / 45%),0 6px 20px -12px var(--diamond-glow)}
:global(:root[data-theme='dark']) .profile-hero.hero-gold{box-shadow:inset 0 1px 0 rgb(255 255 255 / 8%),0 6px 20px -12px var(--gold-glow)}
:global(:root[data-theme='dark']) .profile-hero.hero-diamond{box-shadow:inset 0 1px 0 rgb(255 255 255 / 8%),0 6px 20px -12px var(--diamond-glow)}
@media(hover:hover){.profile-hero.hero-gold:hover{box-shadow:inset 0 1px 0 rgb(255 255 255 / 55%),0 10px 26px -12px var(--gold-glow)}.profile-hero.hero-diamond:hover{box-shadow:inset 0 1px 0 rgb(255 255 255 / 55%),0 10px 26px -12px var(--diamond-glow)}:global(:root[data-theme='dark']) .profile-hero.hero-gold:hover{box-shadow:inset 0 1px 0 rgb(255 255 255 / 12%),0 10px 26px -12px var(--gold-glow)}:global(:root[data-theme='dark']) .profile-hero.hero-diamond:hover{box-shadow:inset 0 1px 0 rgb(255 255 255 / 12%),0 10px 26px -12px var(--diamond-glow)}}
.profile-avatar-hero{display:grid;place-items:center;flex-shrink:0;width:56px;height:56px;border-radius:14px;background:var(--accent-soft);border:1px solid var(--accent-line);color:var(--accent);font-size:18px;font-weight:600}
.profile-hero-meta{min-width:0;display:grid;gap:4px}
.profile-hero-title{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.profile-hero-name{font-size:17px;font-weight:600;line-height:1.35;color:var(--ink);overflow-wrap:anywhere}
.profile-hero-meta small{font-size:12px;overflow-wrap:anywhere}
.profile-form fieldset{border:0;padding:0;margin:0 0 24px;display:grid;gap:20px;min-width:0}
.profile-form .input[readonly]{color:var(--muted);background:var(--surface-raised);border-color:var(--line);cursor:default}
.tier-panel-gold{border-color:var(--gold-border);background:linear-gradient(165deg,var(--gold-surface),var(--surface) 44%);box-shadow:0 8px 24px -16px var(--gold-glow)}
.tier-panel-diamond{border-color:var(--diamond-border);background:linear-gradient(165deg,var(--diamond-surface),var(--surface) 44%);box-shadow:0 8px 24px -16px var(--diamond-glow)}
.profile-plan-wrap{margin:10px 0 8px}
.profile-plan{display:inline-block;font-size:30px;font-weight:700;line-height:1.2;letter-spacing:-0.02em;color:var(--accent)}
.profile-upgrade{margin:12px 0 22px}
.plan-comparison{margin:24px 0}
.plan-comparison h2{margin:0 0 16px}
.plan-comparison tr.is-current-plan{background:var(--accent-soft)}
.plan-comparison>.btn{margin-top:18px}
@container workspace (max-width:720px){.profile-grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:900px){.profile-grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:420px){.profile-hero{padding:14px;gap:12px}.profile-avatar-hero{width:44px;height:44px;font-size:15px}}
</style>
