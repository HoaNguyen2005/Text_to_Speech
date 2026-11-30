<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useRoute } from 'vue-router';
import UiIcon from '@/components/UiIcon.vue';
import ThemeToggle from '@/components/ThemeToggle.vue';
import LocaleSelector from '@/components/LocaleSelector.vue';
import ShellSidebar from '@/components/ShellSidebar.vue';
import DesktopEngineBar from '@/components/DesktopEngineBar.vue';

const props = defineProps({ user: { type: Object, required: true }, tier: { type: String, default: '' } });
defineEmits(['logout']);

const route = useRoute();
const accountMenuId = useId();
const drawer = ref(null);
const accountMenu = ref(null);
const mobileOpen = ref(false);

const isAdmin = computed(() => props.user.role === 'admin');
const tierClass = computed(() => props.tier || (isAdmin.value ? 'diamond' : props.user.account_class || 'free'));
const tierLabel = computed(() => ({ free: 'Free', gold: 'Gold', diamond: 'Diamond' })[tierClass.value] || 'Free');
const displayName = computed(() => props.user.fullName || props.user.email || 'Tài khoản');
const initials = computed(() => displayName.value.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase() || 'T');

const navItems = computed(() => isAdmin.value
  ? [{ to: '/admin', label: 'Tổng quan quản trị' }, { to: '/profile', label: 'Hồ sơ' }]
  : [{ to: '/', label: 'Tạo giọng nói' }, { to: '/book', label: 'Sách nói AI' }, { to: '/voices', label: 'Giọng của bạn' }, { to: '/history', label: 'Lịch sử' }]);

const closeMobile = () => { drawer.value?.close(); mobileOpen.value = false; };
const openMobile = async () => { mobileOpen.value = true; await nextTick(); drawer.value?.showModal(); };
const closeAccountMenu = () => { try { accountMenu.value?.hidePopover(); } catch {} };

let screenQuery;
const updateScreen = () => {
  closeAccountMenu();
  if (!screenQuery.matches) closeMobile();
};
onMounted(() => {
  screenQuery = matchMedia('(max-width: 950px)');
  screenQuery.addEventListener('change', updateScreen);
});
watch(() => route.fullPath, () => { closeMobile(); closeAccountMenu(); });
onBeforeUnmount(() => { screenQuery?.removeEventListener('change', updateScreen); closeMobile(); closeAccountMenu(); });
</script>

<template>
  <div class="app-shell">
    <a href="#main-content" class="skip-link">{{ $t("Đến nội dung chính") }}</a>
    <dialog id="mobile-navigation" ref="drawer" class="sidebar-drawer" :aria-label="$t('Điều hướng chính')"
      @close="mobileOpen = false" @click="event => { if (event.target === drawer) closeMobile(); }">
      <ShellSidebar :user="user" :tier="tier" mobile @toggle="closeMobile" @navigate="closeMobile" @logout="closeMobile(); $emit('logout')" />
    </dialog>

    <div class="shell-workspace">
      <header class="editorial-navbar">
        <div class="editorial-navbar-inner">
          <div class="navbar-leading">
            <button type="button" class="shell-menu-button" :aria-label="$t('Mở menu')" :aria-expanded="mobileOpen" aria-controls="mobile-navigation" @click="openMobile">
              <UiIcon name="menu" />
            </button>
            <router-link :to="isAdmin ? '/admin' : '/'" class="navbar-brand" :aria-label="$t('Text2Speech — Trang chủ')">
              <img src="/favicon.svg" alt="" width="24" height="24" />
              <span>Text2Speech</span>
            </router-link>
            <nav class="navbar-links" :aria-label="$t('Điều hướng chính')">
              <router-link v-for="item in navItems" :key="item.to" :to="item.to" class="navbar-link" exact-active-class="is-active">
                {{ $t(item.label) }}
              </router-link>
            </nav>
          </div>

          <div class="navbar-actions">
            <DesktopEngineBar compact />
            <LocaleSelector />
            <ThemeToggle />
            <button type="button" class="navbar-account-trigger" :popovertarget="accountMenuId" :aria-label="$t('Menu tài khoản')" :title="displayName">
              <span class="navbar-avatar" :class="tierClass !== 'free' ? `avatar-tier-${tierClass}` : ''">{{ initials }}</span>
              <span class="navbar-account-label">{{ displayName }}</span>
              <UiIcon name="chevron" class="navbar-chevron" />
            </button>
            <div :id="accountMenuId" ref="accountMenu" popover="auto" class="navbar-account-popover">
              <div class="popover-user-head">
                <div class="popover-user-title">
                  <strong>{{ displayName }}</strong>
                  <span class="pill" :class="tierClass !== 'free' ? tierClass : ''">{{ isAdmin ? $t('Quản trị viên') : tierLabel }}</span>
                </div>
                <small>{{ user.email }}</small>
              </div>
              <router-link to="/profile" class="popover-action" @click="closeAccountMenu">
                <UiIcon name="user" />{{ $t('Hồ sơ') }}
              </router-link>
              <button type="button" class="popover-action is-danger" @click="closeAccountMenu(); $emit('logout')">
                <UiIcon name="logout" />{{ $t('Đăng xuất') }}
              </button>
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" class="shell-content" tabindex="-1"><slot /></main>
      <footer class="shell-footer">
        <span>Text2Speech</span>
        <span>{{ $t("Bài giảng & sách nói tiếng Việt") }}</span>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.app-shell { position: relative; isolation: isolate; min-height: 100vh; }
.shell-workspace { margin-left: 0; min-width: 0; min-height: 100vh; display: flex; flex-direction: column; }

.editorial-navbar {
  position: sticky;
  top: 0;
  z-index: 30;
  background: var(--topbar);
  border-bottom: 1px solid var(--line);
}
.editorial-navbar-inner {
  width: 100%;
  max-width: 1440px;
  min-height: 56px;
  margin: 0 auto;
  padding: 0 36px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.navbar-leading, .navbar-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.navbar-leading { gap: 24px; }
.navbar-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  color: var(--ink);
  text-decoration: none;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.02em;
  flex-shrink: 0;
}
.navbar-brand img { display: block; width: 24px; height: 24px; }
.navbar-links {
  display: flex;
  align-items: stretch;
  gap: 20px;
  min-width: 0;
  overflow-x: auto;
}
.navbar-link {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 56px;
  padding: 0 2px;
  color: var(--muted);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  border-bottom: 2px solid transparent;
  transition: color .15s, border-color .15s;
}
.navbar-link:hover { color: var(--ink); }
.navbar-link.is-active {
  color: var(--ink);
  font-weight: 600;
  border-bottom-color: var(--ink);
}

.navbar-account-trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 3px 10px 3px 4px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface-raised);
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  transition: border-color .15s, background-color .15s;
}
.navbar-account-trigger:hover { border-color: var(--line-strong); background: var(--surface); }
.navbar-avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--action);
  color: var(--on-action);
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}
.navbar-account-label {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.navbar-chevron {
  width: 14px;
  height: 14px;
  color: var(--muted);
  transform: rotate(90deg);
}

.navbar-account-popover {
  position: fixed;
  inset: 60px 36px auto auto;
  width: 248px;
  margin: 0;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-float);
  font: inherit;
}
.popover-user-head {
  padding: 10px 10px 12px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--line);
}
.popover-user-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.popover-user-head strong { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.popover-user-head small { display: block; margin-top: 4px; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
.popover-action {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 38px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-body);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
}
.popover-action:hover { background: var(--surface-raised); color: var(--ink); }
.popover-action .ui-icon { width: 16px; height: 16px; }
.popover-action.is-danger { color: var(--danger); }

.shell-menu-button {
  display: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--ink);
}
.sidebar-drawer {
  position: fixed;
  inset: 12px auto 12px 12px;
  width: min(292px, calc(100vw - 24px));
  height: calc(100dvh - 24px);
  max-height: none;
  max-width: none;
  margin: 0;
  padding: 0;
  overflow: visible;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-float);
}
.sidebar-drawer::backdrop { background: rgb(17 17 17 / 48%); backdrop-filter: blur(4px); }
:global(body:has(.sidebar-drawer[open])) { overflow: hidden; }

@media (max-width: 1150px) {
  .editorial-navbar-inner { padding: 0 24px; }
  .navbar-account-label { display: none; }
  .navbar-account-trigger { padding: 3px; }
  .navbar-chevron { display: none; }
  .navbar-account-popover { inset: 60px 24px auto auto; }
}
@media (max-width: 950px) {
  .navbar-links { display: none; }
  .navbar-leading { gap: 12px; }
  .shell-menu-button { display: flex; flex-shrink: 0; }
}
@media (max-width: 480px) {
  .editorial-navbar-inner { padding: 0 14px; gap: 8px; }
  .navbar-actions { gap: 6px; }
  .navbar-account-popover { inset: 60px 14px auto auto; }
}
</style>
