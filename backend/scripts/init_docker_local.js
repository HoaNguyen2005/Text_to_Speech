// Generate runtime env files from this machine's private configuration, without
// printing secrets or changing the native Windows env files/database.
const fs = require('fs');
const path = require('path');
const { readLocal } = require('./lib/local-env');
const root = path.resolve(__dirname, '../..');
function main() {
    const refresh = process.argv.slice(2);
    if (refresh.some(arg => arg !== '--refresh')) throw new Error('Chỉ hỗ trợ tùy chọn --refresh.');
    const destination = path.join(root, 'deploy', 'backend.env');
    if (!refresh.length && fs.existsSync(destination)) {
        throw new Error('Đã có deploy/backend.env. Chỉ dùng --refresh khi muốn thay bằng cấu hình PostgreSQL local.');
    }
    const source = readLocal();
    const url = new URL(source.DATABASE_URL);
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== '5433' || url.pathname !== '/tts_app' || url.username !== 'tts_app') {
        throw new Error('Công cụ này chỉ chuyển cấu hình PostgreSQL local tts_app cổng 5433 sang mạng Compose.');
    }
    if (source.PG_SSL_CA_FILE) throw new Error('Cần cấu hình mount CA PostgreSQL trước khi dùng Docker.');
    if (!/^[a-f0-9]{64}$/.test(source.BOOK_ENGINE_SECRET || '') || !source.KEYCLOAK_SERVICE_CLIENT_SECRET) {
        throw new Error('Thiếu khóa Engine hoặc service account Keycloak trong cấu hình local.');
    }
    if (source.KEYCLOAK_REALM && source.KEYCLOAK_REALM !== 'tts-local') throw new Error('Cần realm local tts-local cho Compose này.');
    url.hostname = 'postgres'; url.port = '5432';
    const backend = {};
    for (const key of ['PG_ALLOW_EMPTY_DATABASE', 'BOOK_QUEUE', 'GEMINI_INPUT_TOKEN_BUDGET', 'BOOK_ANALYSIS_CHUNK_CHARS',
        'BILLING_ENABLED', 'BILLING_DEMO_PRICES', 'SEPAY_BANK_CODE', 'SEPAY_BANK_GATEWAY', 'SEPAY_ACCOUNT_NUMBER',
        'SEPAY_ACCOUNT_NAME', 'SEPAY_WEBHOOK_SECRET', 'SEPAY_API_TOKEN', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_MIN_INTERVAL_MS', 'GEMINI_MAX_AUTO_RETRIES', 'GEMINI_RETRY_WINDOW_MINUTES', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_PUBLIC_BASE_URL', 'R2_PRESIGN_EXPIRY', 'BOOK_ANALYSIS_CONCURRENCY', 'KEYCLOAK_AUDIENCE', 'KEYCLOAK_SERVICE_CLIENT_ID', 'KEYCLOAK_SERVICE_CLIENT_SECRET']) {
        if (source[key]) backend[key] = source[key];
    }
    Object.assign(backend, {
        HOST: '0.0.0.0', PORT: '3000', NODE_ENV: 'production', DATABASE_URL: url.href,
        KEYCLOAK_URL: 'http://localhost:8080', KEYCLOAK_INTERNAL_URL: 'http://keycloak:8080', KEYCLOAK_REALM: 'tts-local',
        FRONTEND_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173', ENGINE_URL: 'http://engine:8000',
        BOOK_ARTIFACT_ROOT: '/app/backend/data/book-audio', BOOK_ENGINE_SECRET: source.BOOK_ENGINE_SECRET,
        PUBLIC_BACKEND_URL: 'http://localhost:3000',
    });
    const contents = Object.entries(backend).map(([key, value]) => {
        if (/[\r\n\0]/.test(value)) throw new Error('Env Docker không hỗ trợ giá trị nhiều dòng.');
        return `${key}=${value}`;
    }).join('\n') + '\n';
    for (const directory of ['backend/data/book-audio', 'backend/public/audio/samples', 'backend/public/audio/generated']) {
        fs.mkdirSync(path.join(root, directory), { recursive: true });
    }
    // Compose env_file format: raw preserves literal $, # and quotes in secrets.
    fs.writeFileSync(destination, contents, { mode: 0o600, flag: refresh.length ? 'w' : 'wx' });
    console.log('Đã chuẩn bị deploy/backend.env cho Docker.');
}
try { main(); } catch (error) {
    // Never echo parser errors which could contain a connection string.
    const authored = /^(Đã có|Chỉ hỗ|Công cụ|Cần |Thiếu |Env Docker)/.test(error.message);
    console.error(authored ? error.message : 'Không tạo được env Docker. Kiểm tra backend/.env.');
    process.exitCode = 1;
}
