// Local regression check. No real identity, cloud services or billable jobs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const speech = require('../../backend/app/services/speech.service');
const { standardChoices } = require('../../backend/app/services/book_voice.service');
const { TIERS } = require('../../backend/app/services/account_tier.service');

const user = { _id: 'a'.repeat(24), fullName: 'Tester', email: 'test@example.invalid', role: 'user', gender: 'male' };
const standard = standardChoices('vieneu');
const clone = [{ name: 'Mẫu cá nhân', user_id: user._id, _id: 'c'.repeat(24), voice_id: 'personal',
  origin: 'user', choice_id: 'clone:personal', voice_mode: 'clone', required_class: 'gold', usable: false }];
const errors = [];
let job, held, generated = 0, locked = false;
const jobId = 'b'.repeat(24);
const audio = Buffer.alloc(1644);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28);
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36);
audio.writeUInt32LE(audio.length - 44, 40);

async function api(req, res, next) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname;
  if (!route.startsWith('/api/') && !route.startsWith('/realms/')) return next();
  try {
    let raw = '';
    for await (const part of req) raw += part;
    const body = raw && JSON.parse(raw);
    res.setHeader('Content-Type', 'application/json');
    const send = data => res.end(JSON.stringify(data));
    if (route.startsWith('/realms/')) return send({ issuer: 'local', authorization_endpoint: 'local' });
    if (route === '/api/health') return send({ status: 'ok' });
    if (route === '/api/auth/me') return send({ user, tier_info: { effective_class: 'free', limits: TIERS.free, catalog: TIERS, usage: {} } });
    if (route === '/api/book-jobs/voices') {
      assert.equal(url.searchParams.get('provider'), 'vieneu');
      return send({ provider: 'vieneu', provider_locked: locked, voices: locked ? [] : [...standard, ...clone] });
    }
    if (route === '/api/voices') return send([...standard, ...clone]);
    if (route === '/api/billing/plans') return send(require('../../backend/app/services/billing.service').getPlansCatalog());
    if (route === '/api/billing/orders') return send({ orders: [] });
    if (route === '/api/history') return send([]);
    if (route === '/api/book-jobs') {
      if (req.method === 'GET') return send({ jobs: job ? [job] : [], worker_online: true });
      assert.equal(body.tts_provider, 'vieneu');
      assert.equal(body.voice_id, standard[0].voice_id);
      job = { ...body, _id: jobId, status: 'processing', selected_voice: standard[0],
        createdAt: new Date().toISOString(), progress: { phase: 'synthesizing', percent: 65, message: 'Đang tạo từng đoạn' } };
      return send(job);
    }
    if (route === '/api/book-jobs/' + jobId) {
      if (req.method === 'DELETE') { job = null; return send({ pending_cleanup: true }); }
      return send(job);
    }
    if (route === '/api/speech/plan') return send(speech.plan(body));
    if (route === '/api/speech/lecture-preview' || route === '/api/generate-lecture') {
      assert.equal(body.tts_provider, 'vieneu');
      assert.ok(body.speech_plan_hash);
      if (route.endsWith('preview')) {
        res.setHeader('Content-Type', 'audio/wav');
        return res.end(audio);
      }
      if (++generated === 1) return send({ status: 'success', audio_url: 'data:audio/wav;base64,' + audio.toString('base64') });
      res.setHeader('Content-Type', 'application/x-ndjson');
      held = res;
      return res.write(JSON.stringify({ type: 'progress', progress: { job_id: jobId, stage: 'synthesizing', completed: 1, total: 3 } }) + '\n');
    }
    if (route === '/api/speech/lectures/' + jobId + '/cancel') {
      held.end('{"type":"cancelled"}\n');
      held = null;
      return send({});
    }
    throw Error('Unexpected request ' + route);
  } catch (error) {
    errors.push(error.message);
    res.statusCode = 500;
    res.end();
  }
}

async function check() {
  const root = path.resolve(__dirname, '..');
  const { createServer } = await import('vite');
  const vue = (await import('@vitejs/plugin-vue')).default;
  const server = await createServer({
    root, configFile: false, envDir: false, server: { host: '127.0.0.1', port: 0 },
    resolve: { alias: { '@': path.join(root, 'src'), 'keycloak-js': 'virtual:identity' } },
    define: { 'import.meta.env.VITE_API_URL': 'location.origin', 'import.meta.env.VITE_KEYCLOAK_URL': 'location.origin' },
    plugins: [vue(), {
      name: 'local-fixtures',
      configureServer(s) { s.middlewares.use(api); },
      resolveId(id) { if (id === 'virtual:identity') return '\0identity'; },
      load(id) {
        if (id === '\0identity') return 'export default class { async init(){this.token="fixture"; this.authenticated=true; return true} async updateToken(){return false} }';
      }
    }]
  });
  let browser, page;
  try {
    await server.listen();
    const base = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    page = await browser.newPage({ locale: 'vi-VN', viewport: { width: 1440, height: 920 } });
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await page.goto(base);
    await page.getByText('Bắt đầu sử dụng', { exact: true }).click();
    const button = name => page.getByRole('button', { name, exact: true });
    const navigate = to => page.locator('a[href="' + to + '"]:visible').first().click();
    const text = 'Hôm nay, chúng ta cùng học về âm thanh.';
    const input = page.locator('textarea:visible').first();
    await input.fill(text);
    await button('Nâng cấp / Gia hạn gói').first().click();
    await page.locator('.plan-card.free').getByText('Dùng giọng hệ thống hạng Free').waitFor();
    await page.locator('.plan-card.gold').getByText(/giọng riêng với VieNeu/).waitFor();
    await page.locator('.plan-card.diamond').getByText(/giọng riêng với VieNeu/).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.voice-picker-trigger').click();
    await page.locator('.voice-picker-surface').getByText('Hải Đăng', { exact: true }).first().waitFor();
    await page.locator('.voice-picker-surface').getByText('Giọng của bạn', { exact: false }).first().click();
    await page.locator('.is-upgrade').filter({ hasText: 'Gold' }).first().waitFor();
    await page.keyboard.press('Escape');
    await button('Nghe thử tối đa 30 giây').click();
    await page.waitForFunction(() => [...document.querySelectorAll('audio')].some(a => a.duration > 0));
    await button('Tạo âm thanh').click();
    await page.getByText('Đã hoàn thành', { exact: false }).first().waitFor();
    await button('Tạo âm thanh').click();
    await button('Hủy yêu cầu').click();
    await page.getByText('Đã hủy tạo âm thanh.', { exact: false }).first().waitFor();
    await navigate('/book');
    const book = page.locator('#book-source');
    await book.fill('Bản thảo sách thử nghiệm');
    await navigate('/history');
    await navigate('/voices');
    await page.getByText('Mẫu cá nhân').first().waitFor();
    await navigate('/profile');
    await page.getByText('Đổi mật khẩu', { exact: true }).first().waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /Bảo mật tài khoản|So sánh quyền lợi/);
    await navigate('/book');
    await book.waitFor();
    assert.equal(await book.inputValue(), 'Bản thảo sách thử nghiệm');
    await book.fill(text.repeat(30));
    await page.locator('#book-title').fill('Sách thử');
    await page.locator('.voice-picker-trigger').click();
    await page.locator('.voice-use-btn:visible').first().click();
    await button('Tạo bản tóm tắt').click();
    await page.locator('.book-progress[aria-valuenow="65"]').waitFor();
    await button('Hủy và xóa yêu cầu').click();
    await button('Hủy và xóa').click();
    await page.locator('.book-discard-action').waitFor({ state: 'hidden' });
    assert.equal(job, null);
    await navigate('/');
    await page.locator('.voice-picker-trigger').waitFor();
    assert.equal(await input.inputValue(), text);
    locked = true;
    await page.reload();
    await input.fill(text);
    await page.getByText(/tạm khóa/).first().waitFor();
    assert.ok(await button('Tạo âm thanh').isDisabled());
    assert.deepEqual(errors, []);
    console.log('PASS studio, membership, preview, generation, cancellation, audiobook submission and cancellation, navigation, drafts, profile, provider lock');
  } catch (error) {
    console.error(errors, (await page?.locator('body').innerText())?.slice(-750));
    throw error;
  } finally {
    held?.end();
    await browser?.close();
    await server.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
