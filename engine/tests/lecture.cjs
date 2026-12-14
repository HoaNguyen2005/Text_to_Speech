// Invoked exclusively by test_audio.py with a temporary audio directory.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const address = process.argv[2];
assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(process.env.BOOK_ENGINE_SECRET, 'fixture');
const services = '../../backend/app/services/';
const speech = require(services + 'speech.service');
const tiers = require(services + 'account_tier.service');
const storage = require(services + 'storage.service');
const artifact = require(services + 'engine_artifact.service');
const history = require('../../backend/app/models/generated_lecture.model');
const lecture = require(services + 'speech_lecture.service');

// Keep the database, discovery and object storage outside this test.
tiers.currentUser = async user => user;
tiers.consume = async (user, kind, verify) => verify(user);
artifact.fetchWithFailover = async (route, params) => ({ response: await fetch(address + route, params()) });
const uploads = new Map();
storage.isR2Enabled = () => true;
storage.uploadFile = async (file, key) => uploads.set(key, await fs.readFile(file));
storage.resolveUrl = async key => key;
history.create = async record => {
  assert.equal(record.speech_config.provider, 'vieneu');
  return { _id: 'test' };
};

async function check() {
  const user = { _id: 'a'.repeat(24), role: 'user', account_class: 'free' };
  const text = 'Xin chào các bạn.\n\nHôm nay chúng ta cùng tìm hiểu về âm thanh.';
  const plan = speech.plan({ lecture: true, sections: [{ text, delivery: { markup: text } }] });
  const body = { text, teacher_id: 'vieneu-truc-ly', voice_mode: 'standard', speech_plan_hash: plan.hash };
  const preview = await lecture.render(user, body, true);
  assert.ok(preview.buffer.length && preview.duration_seconds <= 30);
  assert.equal(uploads.size, 0);
  const stages = [];
  const result = await lecture.render(user, body, false, event => stages.push(event.stage));
  assert.ok(stages.includes('synthesizing'));
  assert.deepEqual(stages.slice(-2), ['merging', 'saving']);
  assert.ok(uploads.get(result.audio_url).length > 0);
  assert.match(uploads.get(result.subtitle_url).toString(), /Xin chào/);
}
check().catch(error => { console.error(error); process.exitCode = 1; });
