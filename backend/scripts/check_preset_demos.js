// Preset voice previews must play from the committed clip without calling the Engine.
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const providers = require('../app/services/tts_provider.service');
const artifact = require('../app/services/engine_artifact.service');

providers.ensureActive = async () => {};
let engineCalls = 0;
artifact.fetchWithFailover = async () => { engineCalls += 1; throw new Error('Engine offline'); };
const demos = require('../app/services/voice_demo.service');

(async () => {
    const voice = providers.voices[0];
    const { stored, hash } = demos.demo(voice.provider, voice.voice_id);
    assert.equal(path.dirname(stored), demos.presetDirectory);
    assert.ok(path.basename(stored).startsWith(`${voice.voice_id}-${hash.slice(0, 16)}`));
    await assert.rejects(() => demos.sample(voice.provider, 'khong-ton-tai'), error => error.status === 404);

    const created = !(await fs.access(stored).then(() => true, () => false));
    if (created) {
        await fs.mkdir(demos.presetDirectory, { recursive: true });
        await fs.writeFile(stored, 'test');
    }
    try {
        assert.equal(await demos.sample(voice.provider, voice.voice_id), stored);
        assert.equal(engineCalls, 0);
    } finally {
        if (created) await fs.unlink(stored);
    }
    console.log('Preset voice previews use the committed clip without the Engine.');
})().catch(error => { console.error(error); process.exit(1); });
