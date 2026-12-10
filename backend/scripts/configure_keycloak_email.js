// Bật xác minh email khi đăng ký + cấu hình SMTP cho realm Keycloak (online hoặc local).
// Bí mật chỉ đọc từ biến môi trường, không ghi ra file:
//   KEYCLOAK_URL (mặc định https://text2speech-keycloak.onrender.com), KEYCLOAK_REALM (mặc định tts-local)
//   KEYCLOAK_ADMIN_USERNAME, KEYCLOAK_ADMIN_PASSWORD  (admin của realm master)
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, SMTP_FROM_NAME (tùy chọn)
// Cờ: --verify-existing  đánh dấu tài khoản hiện có là đã xác minh (tránh khóa người dùng cũ).
const env = process.env;
const base = (env.KEYCLOAK_URL || 'https://text2speech-keycloak.onrender.com').replace(/\/$/, '');
const realm = env.KEYCLOAK_REALM || 'tts-local';
const need = ['KEYCLOAK_ADMIN_USERNAME', 'KEYCLOAK_ADMIN_PASSWORD', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'];

async function call(url, options = {}, token) {
    const response = await fetch(url, {
        ...options, signal: AbortSignal.timeout(60000),
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) }
    });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
    if (!response.ok) throw new Error(`${options.method || 'GET'} ${url.replace(base, '')} -> ${response.status} ${body?.errorMessage || body?.error_description || text.slice(0, 200)}`);
    return body;
}

async function main() {
    const missing = need.filter((name) => !env[name]);
    if (missing.length) throw new Error(`Thiếu biến môi trường: ${missing.join(', ')}`);
    const { access_token: token } = await call(`${base}/realms/master/protocol/openid-connect/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: env.KEYCLOAK_ADMIN_USERNAME, password: env.KEYCLOAK_ADMIN_PASSWORD })
    });
    const admin = `${base}/admin/realms/${encodeURIComponent(realm)}`;
    const json = { 'Content-Type': 'application/json' };
    const smtpServer = {
        host: env.SMTP_HOST, port: env.SMTP_PORT || '2525', from: env.SMTP_FROM,
        fromDisplayName: env.SMTP_FROM_NAME || 'Text2Speech',
        auth: 'true', user: env.SMTP_USER, password: env.SMTP_PASSWORD, starttls: 'true', ssl: 'false'
    };
    const current = await call(admin, {}, token);
    await call(admin, {
        method: 'PUT', headers: json,
        body: JSON.stringify({ ...current, smtpServer, verifyEmail: true, resetPasswordAllowed: true, loginWithEmailAllowed: true, duplicateEmailsAllowed: false })
    }, token);
    console.log(`Realm ${realm}: đã bật Verify email, quên mật khẩu và SMTP ${smtpServer.host}:${smtpServer.port}.`);

    if (process.argv.includes('--verify-existing')) {
        const users = await call(`${admin}/users?max=1000`, {}, token);
        let changed = 0;
        for (const user of users.filter((item) => item.email && !item.emailVerified)) {
            await call(`${admin}/users/${user.id}`, { method: 'PUT', headers: json, body: JSON.stringify({ ...user, emailVerified: true }) }, token);
            changed += 1;
        }
        console.log(`Đã đánh dấu ${changed} tài khoản cũ là đã xác minh email.`);
    }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
