const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { createAdminClient, loadLocalConfig } = require('./lib/keycloak-local');

const admin = createAdminClient(loadLocalConfig());
const keycloakOrigin = new URL(admin.base).origin;
const issuer = `${admin.base}/realms/${encodeURIComponent(admin.realm)}`;
const vi = process.argv.includes('--vi');
const email = `pin-check-${randomUUID()}@tts.local`;
const username = vi ? email : email.split('@')[0];
let testId;
const password = () => `A1@${randomBytes(18).toString('hex')}`;

function browser() {
    const cookies = new Map();

    async function request(url, fields) {
        const target = new URL(url, issuer);
        assert.equal(target.origin, keycloakOrigin, 'Browser requests must stay on the local Keycloak origin.');
        const response = await fetch(target, {
            method: fields ? 'POST' : 'GET',
            body: fields && new URLSearchParams(fields),
            headers: { Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
            redirect: 'manual',
            signal: AbortSignal.timeout(15000)
        });
        for (const header of response.headers.getSetCookie()) {
            const [nameValue] = header.split(';');
            const separator = nameValue.indexOf('=');
            cookies.set(nameValue.slice(0, separator), nameValue.slice(separator + 1));
        }
        const redirect = response.headers.get('location');
        const html = await response.text();
        assert.ok(response.status < 500, `Keycloak returned HTTP ${response.status}.`);
        return { html, url: target, redirect: redirect && new URL(redirect, target) };
    }

    async function follow(page) {
        for (let count = 0; page.redirect?.origin === keycloakOrigin; count++) {
            assert.ok(count < 10, 'Keycloak exceeded the redirect limit.');
            page = await request(page.redirect);
        }
        return page;
    }

    function begin(endpoint = 'auth', extra = {}) {
        const query = new URLSearchParams({
            client_id: 'tts-frontend', redirect_uri: 'http://localhost:5173/', response_type: 'code',
            scope: 'openid', code_challenge_method: 'S256', kc_locale: vi ? 'vi' : 'en', state: randomUUID(),
            code_challenge: createHash('sha256').update(randomBytes(32)).digest('base64url'), ...extra
        });
        return request(`${issuer}/protocol/openid-connect/${endpoint}?${query}`).then(follow);
    }

    function submit(page, formId, fields) {
        const form = [...page.html.matchAll(/<form\b[^>]*>/gi)].map(([tag]) => tag)
            .find(tag => tag.includes(`id="${formId}"`));
        const shown = [...page.html.matchAll(/<form\b[^>]*\bid="([^"\s]+)"/gi)].map(([, id]) => id);
        assert.ok(form, `Expected Keycloak form ${formId}; visible form IDs: ${shown.join(', ') || '(none)'}.`);
        const action = form.match(/\baction="([^"]+)"/)?.[1];
        assert.ok(action, `Expected an action URL on ${formId}.`);
        return request(decodeLink(action), fields).then(follow);
    }

    function openReset(page) {
        const href = page.html.match(/\bhref="([^"]*\/login-actions\/reset-credentials\?[^"]+)"/)?.[1];
        assert.ok(href, 'Expected the forgot-password link.');
        return request(decodeLink(href)).then(follow);
    }

    return { begin, submit, openReset, visit: url => request(url).then(follow) };
}

function decodeLink(link) {
    return link.replaceAll('&amp;', '&').replaceAll('&#38;', '&');
}

async function getMailpit(path) {
    const origin = new URL(process.env.TTS_TEST_MAILPIT || "http://localhost:8025");
    assert.ok(["localhost","127.0.0.1"].includes(origin.hostname));
    const response = await fetch(`${origin.origin}/api/v1${path}`, { signal: AbortSignal.timeout(5000) });
    assert.ok(response.ok, `Mailpit returned HTTP ${response.status}.`);
    return response.json();
}

async function readMail(purpose, recipient=email) {
    for (let attempt = 0; attempt < 10; attempt++) {
        const { messages } = await getMailpit('/messages?limit=50');
        for (const summary of messages.filter(({ To }) => To?.some(({ Address }) => Address === recipient))) {
            const message = await getMailpit(`/message/${encodeURIComponent(summary.ID)}`);
            const match = message.Text?.match(purpose);
            if (match) {
                assert.ok(message.HTML?.includes('Text2Speech') && message.HTML.includes('role="presentation"'));
                assert.ok(!message.HTML.includes('localhost:8025'));
                assert.ok(message.HTML.includes(vi ? 'lang="vi"' : 'lang="en"'));
                if (match[1]?.startsWith('http')) {
                    const href = message.HTML.match(/href="([^"]+)"/)?.[1];
                    assert.ok(href && decodeLink(href) === match[1], 'Missing or broken action link in HTML');
                }
                return match[1];
            }
        }
        await delay(300);
    }
    throw new Error(`Mailpit did not receive the expected email for ${purpose}.`);
}

function expectRedirect(page) {
    if (!page.redirect?.searchParams.has('code')) console.log('forms',Array.from(page.html.matchAll(/<form[^>]+id="([^"]+)"/g),x=>x[1]),page.html.match(/<h1[^>]*>([^<]+)/)?.[1]?.trim(),page.redirect?.pathname);
    assert.ok(page.redirect?.searchParams.has('code'), 'Expected the authorization code after completing the flow.');
}

function expectPinForm(page) {
    assert.match(page.html, /id="tts-email-pin-form"/);
    assert.match(page.html, vi ? /Thư rác \(Spam\)/ : /spam or junk folder/);
    assert.doesNotMatch(page.html, /id="kc-passwd-update-form"/);
}

function submitPin(client, page, pin) {
    return client.submit(page, 'tts-email-pin-form', { pinAction: 'verify', pin });
}

function updatePassword(client, page, newPassword) {
    return client.submit(page, 'kc-passwd-update-form', { 'password-new': newPassword, 'password-confirm': newPassword });
}

async function findTestUser() {
    const query = new URLSearchParams({ username, exact: 'true' });
    return (await admin.request(`/users?${query}`)).body[0];
}

async function check() {
    const { body: realm } = await admin.request('');
    assert.equal(realm.smtpServer?.host, 'mailpit');
    assert.equal(realm.smtpServer?.port, '1025');
    await getMailpit('/messages?limit=1');

    assert.equal(realm.emailTheme,'text2speech');
    assert.equal(realm.verifyEmail,true);
    assert.equal((await admin.request('/authentication/required-actions/UPDATE_EMAIL')).body.enabled,true);
    const initialPassword = password();
    const newPassword = password();
    const recoveryPassword = password();
    const registration = browser();
    const form = await registration.begin('registrations');
    const pending = await registration.submit(form, 'kc-register-form', {
        username, email, firstName: 'PIN Check', lastName: 'Test', 'user.attributes.gender': 'other',
        password: initialPassword, 'password-confirm': initialPassword
    });
    expectPinForm(pending);
    const pendingUser = await findTestUser();
    testId = pendingUser.id;
    assert.equal(pendingUser.emailVerified, false);
    assert.ok(pendingUser.requiredActions.includes('VERIFY_EMAIL'), 'Verification must survive closing the registration tab.');
    const registerPin = await readMail(vi ? /Xác thực tài khoản[\s\S]*?\b(\d{6})\b/ : /Verify your account[\s\S]*?\b(\d{6})\b/);
    const wrongPin = registerPin === '000000' ? '000001' : '000000';
    if (process.argv.includes('--expiry')) {
        console.log("Waiting for real 5-minute PIN expiry");
        await delay(302000);
        const expired = await submitPin(registration,pending,registerPin);
        assert.ok(!expired.redirect?.searchParams.has('code'));
        assert.equal((await findTestUser()).emailVerified,false);
        console.log("OK: expired PIN rejected");
        return;
    }
    const otherSignIn = browser();
    const otherLogin = await otherSignIn.begin();
    const otherPinForm = await otherSignIn.submit(otherLogin, 'kc-form-login', { username, password: initialPassword });
    if(otherPinForm.html.includes('tts-email-pin-form')) {
        expectPinForm(await submitPin(otherSignIn, otherPinForm, registerPin));
    } else assert.ok(otherPinForm.html.includes("kc-form-login"));
    const rejected = await submitPin(registration, pending, wrongPin);
    expectPinForm(rejected);
    const verified = await submitPin(registration, rejected, registerPin);
    expectRedirect(verified.html.includes('kc-passwd-update-form') ? await updatePassword(registration,verified,initialPassword) : verified);
    assert.equal((await findTestUser()).emailVerified, true);
    console.log('OK: registration requires a valid email PIN.');

    // Starting from the existing SSO session must still show the login form.
    await delay(1100);
    const reauth = await registration.begin('auth', { kc_action: 'UPDATE_PASSWORD' });
    const change = await registration.submit(reauth, 'kc-form-login', { username, password: initialPassword });
    expectPinForm(change);
    const changePin = await readMail(vi ? /Xác nhận đổi mật khẩu[\s\S]*?\b(\d{6})\b/ : /Confirm password change[\s\S]*?\b(\d{6})\b/);
    const forged = await registration.submit(change, 'tts-email-pin-form', {
        'password-new': newPassword, 'password-confirm': newPassword
    });
    expectPinForm(forged);
    const changeForm = await submitPin(registration, forged, changePin);
    expectRedirect(await updatePassword(registration, changeForm, newPassword));
    await readMail(vi ? /Đã đổi mật khẩu/ : /Password changed/);
    console.log('OK: signed-in password change requires reauthentication and a valid PIN.');

    const recovery = browser();
    const reset = await recovery.openReset(await recovery.begin());
    const recover = await recovery.submit(reset, 'kc-reset-password-form', { username: email });
    assert.ok(!recover.html.includes('tts-email-pin-form'));
    const link = await readMail(vi ? /Đặt mật khẩu mới\s+(https?:\/\/\S+)/ : /Choose a new password\s+(https?:\/\/\S+)/);
    assert.equal(new URL(link).origin,keycloakOrigin);
    const twice = browser();
    await twice.submit(await twice.openReset(await twice.begin()),'kc-reset-password-form',{username:email});
    const mail = (await getMailpit('/messages?limit=50')).messages.filter(m=>m.To.some(t=>t.Address===email));
    assert.equal(mail.filter(m=>m.Subject.includes(vi ? 'Đặt lại mật khẩu' : 'Reset your')).length,1);
    const recoveryForm = await recovery.visit(link);
    await updatePassword(recovery, recoveryForm, recoveryPassword);
    const signIn = browser();
    const login = await signIn.begin();
    expectRedirect(await signIn.submit(login, 'kc-form-login', { username, password: recoveryPassword }));
    console.log('OK: recovery uses a reset link and the new password works at normal sign-in.');

    await delay(1100);
    const retryLogin = await signIn.begin('auth', { kc_action: 'UPDATE_PASSWORD' });
    const retryChange = await signIn.submit(retryLogin, 'kc-form-login', { username, password: recoveryPassword });
    const replayRejected = await submitPin(signIn, retryChange, changePin);
    expectPinForm(replayRejected);
    console.log('OK: an earlier PIN cannot be reused in a new password change.');

    if (!process.argv.includes('--cooldown')) {
        const client = browser();
        const update = await client.begin('auth', {kc_action:'UPDATE_EMAIL'});
        const emailForm = await client.submit(update, 'kc-form-login', {username,password:recoveryPassword});
        const next = 'new-'+email;
        await client.submit(emailForm,'kc-update-email-form',{email:next});
        assert.equal((await findTestUser()).email,email);
        const verification = await readMail(vi ? /Xác nhận thay đổi\s+(https?:\/\/\S+)/ : /Confirm new email\s+(https?:\/\/\S+)/, next);
        await client.visit(verification);
        const target = (await admin.request('/users/'+testId)).body;
        assert.equal(target.email,next);
        assert.equal(target.emailVerified,true);
        assert.equal(target.username,vi ? next : username);
        console.log('OK: email pending until confirmation, username synced only for email logins.');
    }
    if (process.argv.includes('--cooldown')) {
        const earlyResend = await signIn.submit(replayRejected, 'tts-email-pin-form', { pinAction: 'resend' });
        assert.match(earlyResend.html, /Please wait before requesting another code/);
        console.log('OK: early resend is blocked. Waiting for the 60-second cooldown to expire.');
        await delay(61000);
        let page = await signIn.submit(earlyResend, 'tts-email-pin-form', { pinAction: 'resend' });
        const newPin = await readMail(vi ? /Xác nhận đổi mật khẩu[\s\S]*?\b(\d{6})\b/ : /Confirm password change[\s\S]*?\b(\d{6})\b/);
        assert.ok(newPin !== changePin, 'Resend must deliver a new code.');
        const invalidPin = newPin === '000000' ? '000001' : '000000';
        for (let attempt = 0; attempt < 5; attempt++) {
            page = await submitPin(signIn, page, invalidPin);
            expectPinForm(page);
        }
        expectPinForm(await submitPin(signIn, page, newPin));
        console.log('OK: resend delivers a fresh code, and the attempt limit blocks further verification.');
    }
}

async function main() {
    try {
        await check();
    } finally {
        const user = testId ? {id:testId} : await findTestUser();
        if (user) await admin.request(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
    }
}

main().catch(error => { console.error(error.message.slice(0,100),error.stack.split('\n').filter(l=>l.includes('check_keycloak_email_pin.js:')).slice(-3)); process.exitCode = 1; });
