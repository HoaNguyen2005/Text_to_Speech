// Build the committed demo clips for the VieNeu preset voices.
// Needs an online Engine (registered GPU/CPU node or ENGINE_URL), BOOK_ENGINE_SECRET and DATABASE_URL, e.g.
//   node --env-file=../deploy/main-worker.env scripts/build_preset_demos.js
// Then commit backend/public/audio/presets/*.mp3 so the deployed API serves them without the Engine.
require('../app/config/env');
const fs = require('fs/promises');
const path = require('path');
const db = require('../app/db/postgres');
const config = require('../app/config/book');
const demos = require('../app/services/voice_demo.service');

async function main() {
    await db.connect();
    await fs.mkdir(demos.presetDirectory, { recursive: true });
    const existing = await fs.readdir(demos.presetDirectory);
    let failed = 0;
    for (const voice of config.standardVoices) {
        const { stored } = demos.demo(voice.provider, voice.voice_id);
        const name = path.basename(stored);
        try {
            const file = await demos.sample(voice.provider, voice.voice_id);
            if (path.resolve(file) !== path.resolve(stored)) await fs.copyFile(file, stored);
            for (const old of existing) {
                if (old.startsWith(`${voice.voice_id}-`) && old !== name) await fs.unlink(path.join(demos.presetDirectory, old));
            }
            console.log(`[OK] ${voice.name} -> ${name} (${(await fs.stat(stored)).size} B)`);
        } catch (error) {
            failed += 1;
            console.error(`[LỖI] ${voice.name}: ${error.message}`);
        }
    }
    if (failed) throw new Error(`${failed} giọng chưa tạo được tệp nghe mẫu. Kiểm tra Engine đã trực tuyến chưa.`);
    console.log('Xong. Hãy commit thư mục backend/public/audio/presets.');
}

main()
    .then(() => db.close())
    .then(() => process.exit(0))
    .catch(async error => { console.error(error.message); await db.close().catch(() => {}); process.exit(1); });
