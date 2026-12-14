require('../../app/config/env');
// Legacy fixtures must never target the application database.
if (process.env.DATABASE_URL) {
    throw new Error('Công cụ này dành cho giai đoạn MongoDB cũ và đã khóa khi cấu hình PostgreSQL tồn tại. Không chạy với database ứng dụng PostgreSQL; xem README.md.');
}
