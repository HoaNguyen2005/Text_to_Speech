// Local setup only. Do not read cloud overrides or copy secrets to stdout.
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const file = path.resolve(__dirname, '../../.env');

function readLocal() {
    return fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
}

function updateLocal(values, { replace = false } = {}) {
    const current = readLocal();
    let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    for (const [key, value] of Object.entries(values)) {
        if (!replace && current[key]) continue;
        if (!/^[A-Z][A-Z0-9_]*$/.test(key) || !value || /[\r\n#\0]/.test(value)) {
            throw new Error('Invalid local environment setting.');
        }
        const pattern = new RegExp('^[ \\t]*(?:export[ \\t]+)?' + key + '[ \\t]*=.*$', 'gm');
        const line = key + '=' + value;
        text = pattern.test(text) ? text.replace(pattern, () => line)
            : text + (text && !text.endsWith('\n') ? '\n' : '') + line + '\n';
    }
    const parsed = dotenv.parse(text);
    for (const [key, value] of Object.entries({ ...current, ...values })) {
        const expected = !replace && current[key] ? current[key] : value;
        if (parsed[key] !== expected) throw new Error('Cannot safely update backend/.env.');
    }
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, text, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
}

module.exports = { readLocal, updateLocal };
