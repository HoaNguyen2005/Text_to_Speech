const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const secret = randomBytes(32).toString('hex');
const cache = new Map();
const sent = [];
let quota = 1;
const server = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => secret }) },
    Utilities: {
        Charset: { UTF_8: 'UTF-8' },
        computeHmacSha256Signature: (data, key) => [...createHmac('sha256', key).update(data).digest()]
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value) }) },
    MailApp: { getRemainingDailyQuota: () => quota, sendEmail: (...args) => sent.push(args) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: output => ({ setMimeType: () => output }) }
});
vm.runInContext(readFileSync(require('node:path').join(__dirname, 'Code.gs'), 'utf8'), server);
const message = {
    id: randomUUID(), time: Math.floor(Date.now() / 1000), to: 'test@example.org',
    subject: 'Đặt lại mật khẩu Text2Speech', text: 'Xin chào', html: '<p>Xin chào</p>'
};
function send(overrides = {}, key = secret) {
    const data = JSON.stringify({ ...message, ...overrides });
    const signature = createHmac('sha256', key).update(data).digest('hex');
    return JSON.parse(server.doPost({ postData: { contents: JSON.stringify({ data, signature }) } }));
}

assert.equal(send({}, 'wrong').error, 'auth');
assert.equal(send({ time: message.time - 100 }).error, 'request');
assert.equal(send({ to: 'one@example.org,two@example.org' }).error, 'request');
assert.deepEqual(send(), { ok: true, id: message.id });
assert.equal(sent[0][1], message.subject);
assert.equal(sent[0][2], message.text);
assert.equal(sent[0][3].htmlBody, message.html);
assert.equal(send().error, 'replay');
quota = 0;
assert.equal(send({ id: randomUUID() }).error, 'quota');
assert.equal(sent.length, 1);
console.log('PASS: signed request, UTF-8 templates, replay, expired request, recipient validation and quota');
