const crypto = require('node:crypto');
const { updateLocal } = require('./lib/local-env');

updateLocal({ BOOK_ENGINE_SECRET: crypto.randomBytes(32).toString('hex') });
console.log('Khóa Engine trong backend/.env đã sẵn sàng. Giữ nguyên khóa nếu đã cấu hình.');
