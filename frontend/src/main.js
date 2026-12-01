import { createApp } from 'vue';
import App from './App.vue';
import LoadingRing from './components/LoadingRing.vue';
import { initializeAuth, authLoading } from './services/auth';
import './assets/theme.css';
import './assets/workspace.css';
import './assets/studio-motion.css';
import './assets/interface-motion.css';
import { initializeTheme } from './composables/useTheme';
import { initializeLocale, getLocaleTag, translate } from './composables/useLocale';

initializeTheme();
initializeLocale();

let mounted = false;
let hintTimer;
async function mountApp() {
  if (mounted) return;
  mounted = true;
  clearTimeout(hintTimer);
  const { default: router } = await import('./router');
  const app = createApp(App);
  app.component('LoadingRing', LoadingRing);
  app.config.globalProperties.$t = translate;
  Object.defineProperty(app.config.globalProperties, '$locale', { get: getLocaleTag });
  app.use(router).mount('#app');
}

function updateBootStatus(messageKey) {
  const statusEl = document.querySelector('#app [role="status"]');
  if (statusEl) statusEl.textContent = translate(messageKey);
}

// Process OIDC callback before Vue Router reads the current URL.
updateBootStatus('Đang kết nối dịch vụ đăng nhập…');
hintTimer = setTimeout(() => {
  if (mounted) return;
  const hintEl = document.querySelector('#app #boot-hint');
  if (hintEl) {
    hintEl.textContent = translate('Máy chủ đang khởi động lại sau thời gian nghỉ, vui lòng đợi thêm một chút.');
    hintEl.hidden = false;
  }
}, 4000);
const redirecting = await initializeAuth(updateBootStatus);
if (!redirecting) {
  await mountApp();
} else {
  setTimeout(() => {
    authLoading.value = false;
    mountApp();
  }, 8000);
}
