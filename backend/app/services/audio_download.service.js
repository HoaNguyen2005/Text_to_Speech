const fs = require('fs');
const path = require('path');
const storage = require('./storage.service');

const MIME_BY_EXT = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
};

function safeFilename(title, fallback = 'text2speech', ext = 'mp3') {
    const clean = String(title || '')
        .normalize('NFC')
        .replace(/[\r\n\0\\/:*?"<>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90)
        .trim()
        .replace(/[. ]+$/g, '');
    const base = clean || fallback;
    const cleanExt = String(ext || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
    return `${base}.${cleanExt}`;
}

async function downloadAudio(res, value, title) {
    const problem = (status, message) => Object.assign(new Error(message), { status });
    if (typeof value !== 'string' || !value.trim()) {
        throw problem(404, 'Chưa có tệp âm thanh cho mục này.');
    }

    const namePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,160}\.(mp3|wav|ogg|m4a)$/i;
    const key = storage.isStorageKey(value) ? value : null;
    let localName = null;
    let ext = 'mp3';

    if (key) {
        if (!key.startsWith('generated/')) {
            throw problem(404, 'Không tìm thấy tệp âm thanh.');
        }
        const basename = key.slice('generated/'.length);
        const matched = basename.match(namePattern);
        if (!matched) {
            throw problem(404, 'Không tìm thấy tệp âm thanh.');
        }
        ext = matched[1].toLowerCase();
        const downloadName = safeFilename(title, 'text2speech', ext);
        if (storage.isR2Enabled()) {
            const url = await storage.resolveDownloadUrl(key, downloadName);
            return res.set('Cache-Control', 'private, no-store').json({ url, filename: downloadName });
        }
        localName = basename;
    } else {
        let parsed;
        if (value.startsWith('/public/audio/generated/')) {
            parsed = { protocol: 'http:', pathname: value.split('?')[0] };
        } else {
            try {
                parsed = new URL(value);
            } catch {
                throw problem(404, 'Không tìm thấy tệp âm thanh.');
            }
        }
        if (parsed.pathname.startsWith('/public/audio/generated/')) {
            const basename = parsed.pathname.slice('/public/audio/generated/'.length);
            const matched = basename.match(namePattern);
            if (!matched) {
                throw problem(404, 'Không tìm thấy tệp âm thanh.');
            }
            ext = matched[1].toLowerCase();
            localName = basename;
        } else if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            const downloadName = safeFilename(title, 'text2speech', 'mp3');
            return res.set('Cache-Control', 'private, no-store').json({ url: value, filename: downloadName });
        } else {
            throw problem(404, 'Không tìm thấy tệp âm thanh.');
        }
    }

    const root = path.resolve(__dirname, '../../public/audio/generated');
    const file = path.resolve(root, localName);
    if (path.dirname(file) !== root) {
        throw problem(404, 'Không tìm thấy tệp âm thanh.');
    }
    try {
        await fs.promises.stat(file);
    } catch (error) {
        if (error.code === 'ENOENT') throw problem(404, 'Không tìm thấy tệp âm thanh.');
        throw error;
    }

    const downloadName = safeFilename(title, 'text2speech', ext);
    res.attachment(downloadName)
        .set('Content-Type', MIME_BY_EXT[ext] || 'audio/mpeg')
        .set('Cache-Control', 'private, no-store');

    await new Promise((resolve, reject) => {
        const stream = fs.createReadStream(file);
        stream.on('error', reject);
        res.on('finish', resolve);
        res.on('error', reject);
        stream.pipe(res);
    });
}

downloadAudio.safeFilename = safeFilename;
module.exports = downloadAudio;
