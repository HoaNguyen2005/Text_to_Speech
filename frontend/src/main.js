import { createApp } from 'vue';
import App from './App.vue';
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
async function mountApp() {
  if (mounted) return;
  mounted = true;
  const { default: router } = await import('./router');
  const app = createApp(App);
  app.config.globalProperties.$t = translate;
  Object.defineProperty(app.config.globalProperties, '$locale', { get: getLocaleTag });
  app.use(router).mount('#app');
}

// Process OIDC callback before Vue Router reads the current URL.
const statusEl = document.querySelector('#app [role="status"]');
if (statusEl) statusEl.textContent = translate('Đang kết nối dịch vụ đăng nhập…');
const redirecting = await initializeAuth();
if (!redirecting) {
  await mountApp();
} else {
  setTimeout(() => {
    authLoading.value = false;
    mountApp();
  }, 8000);
}
