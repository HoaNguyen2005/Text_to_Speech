# Keycloak — Xác thực và Giao diện Text2Speech

Để bật web đã cấu hình local, dùng [hướng dẫn chạy dự án](../README.md#chạy-trên-máy-mới). Tài liệu này mô tả cách cấu hình realm, service account, theme giao diện và triển khai Keycloak.

## Triển khai Keycloak lên Render

Build image production từ thư mục gốc của repo:

```powershell
docker build -t text2speech-keycloak:26.8.0 ./keycloak
```

1. Chạy `./keycloak/backup.ps1` để sao lưu PostgreSQL của Keycloak. Phục hồi bản sao vào một PostgreSQL tạm trước, chuyển các bảng Keycloak sang schema `keycloak`, rồi sao lưu riêng schema này để nhập vào project Supabase dành cho Keycloak. Giữ schema `keycloak` ngoài danh sách schema của Data API. Kiểm tra các ID tài khoản vẫn khớp hồ sơ trong database ứng dụng.
2. Tạo Web Service Docker riêng trên Render. Để trống **Root Directory**, nhập `./keycloak/Dockerfile` vào **Dockerfile Path** và đặt **Docker Build Context Directory** là `.`. Image chạy `start --optimized` trên cổng `10000`. Dùng `/realms/tts-local/.well-known/openid-configuration` làm đường dẫn health check sau khi phục hồi realm.
3. Đặt các biến sau trong Environment của Web Service. Lấy hostname từ **Connect → Session pooler** và tải chứng chỉ CA từ **Database Settings → SSL Configuration** của project Supabase dành cho Keycloak. Thêm chứng chỉ vào Render dưới dạng Secret File có tên `supabase-prod-ca-2021.crt`.

| Biến | Giá trị |
| --- | --- |
| `KC_HOSTNAME` | URL HTTPS của dịch vụ Keycloak trên Render |
| `KC_DB_URL` | `jdbc:postgresql://<pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-prod-ca-2021.crt` |
| `KC_DB_USERNAME` | Tài khoản database dành riêng cho Keycloak theo dạng `keycloak_app.<project-ref>` |
| `KC_DB_PASSWORD` | Mật khẩu của tài khoản database Keycloak, nhập riêng trên Render |
| `KC_DB_SCHEMA` | `keycloak` |
| `KC_DB_POOL_MAX_SIZE` | `5` cho môi trường triển khai ban đầu |

4. Mở endpoint discovery và kiểm tra `issuer` là `<URL HTTPS>/realms/tts-local`. Kiểm tra đăng nhập và tài khoản quản trị với realm đã phục hồi. Image production gửi email qua Google Apps Script. Cấu hình `TTS_APPS_SCRIPT_URL` và `TTS_APPS_SCRIPT_SECRET` trong môi trường riêng của Keycloak. Xem [mã dịch vụ gửi thư](apps-script/).
5. Đặt `KEYCLOAK_URL` và `KEYCLOAK_INTERNAL_URL` trên Backend Render theo URL HTTPS đã xác minh. Đặt `VITE_KEYCLOAK_URL` trên Cloudflare Pages rồi build lại frontend. Thử đăng nhập, mở lịch sử của tài khoản cũ và kiểm tra quyền admin trước khi dừng Keycloak local.

## Cơ chế xác thực hiện tại

- Realm `tts-local` có roles `user`/`admin`, client SPA `tts-frontend` (Authorization Code + PKCE S256) và client API `tts-backend` (bearer-only). Access token được cấu hình audience `tts-backend` và claim `mongoUserId`.
- Hồ sơ dùng một trường **Họ tên** (`firstName`) và `gender`; `lastName` đã bỏ khỏi cấu hình User Profile và biểu mẫu đăng ký. API cập nhật hồ sơ gửi lại toàn bộ representation hiện có để không làm mất email khi đổi tên hoặc giới tính.
- Backend dùng `jose`/JWKS để xác thực RS256 access token, kiểm tra issuer, audience, trạng thái tài khoản và phiên SSO còn sống qua Keycloak Admin API (service account `tts-admin-service`).

## Khởi chạy và cấu hình local

Cần Docker Desktop ở chế độ Linux containers và Node.js 22 trở lên. Từ repo root:

```powershell
# Cài thư viện backend (nếu chưa cài)
npm ci --prefix backend

# Khởi tạo secrets local nếu dựng máy mới
node backend/scripts/init_keycloak_local.js

# Khởi động stack hạ tầng local (PostgreSQL Keycloak, Mailpit, Keycloak)
docker compose --env-file keycloak/.env -f keycloak/compose.yaml up -d --build --wait postgres mailpit keycloak

# Cấu hình service account tts-admin-service, User Profile và theme Text2Speech
node backend/scripts/configure_keycloak_phase3.js
```

Hai file cấu hình thật đều được Git bỏ qua:
- `keycloak/.env`: phiên bản image, mật khẩu PostgreSQL và administrator của realm `master`.
- `backend/.env`: cấu hình runtime/service account backend; script `configure_keycloak_phase3.js` tạo tự động.

| Mục đích | Địa chỉ | Tài khoản |
| --- | --- | --- |
| Dùng TTS | http://localhost:5173 | Email/username và mật khẩu Keycloak của realm `tts-local` |
| Hồ sơ Keycloak | http://localhost:8080/realms/tts-local/account/ | Cùng tài khoản dùng TTS |
| Quản trị Keycloak | http://localhost:8080/admin/ | Administrator `master` (mặc định `local-admin`, mật khẩu trong `keycloak/.env`) |
| Thư local (Mailpit) | http://localhost:8025 | Nhận link đặt/quên mật khẩu trong môi trường dev |

Role `admin` của ứng dụng thuộc realm `tts-local`, không cấp quyền đăng nhập quản trị realm `master`. Để gửi lại link đặt mật khẩu cho tài khoản active còn thiếu mật khẩu trên local, chạy `node backend/scripts/prepare_keycloak_account_links.js --execute`.

### Mã PIN qua email trên Docker

Keycloak local dùng `Dockerfile.local` để nạp module mã PIN vào realm `tts-local`. Email thử xuất hiện trong [Mailpit](http://localhost:8025). Mã có 6 số, dùng một lần, hết hạn sau 5 phút. Mỗi luồng đợi 60 giây trước khi gửi lại và giới hạn 5 lần nhập mã trong 5 phút cho một tài khoản.

- **Đăng ký**. Người dùng xác minh email bằng PIN trước khi được đăng nhập. Thoát khỏi trang vẫn cần xác minh ở lần đăng nhập tiếp theo.
- **Quên mật khẩu**. Nhập PIN để mở form đặt mật khẩu mới, sau đó đăng nhập lại. Form nhập mã vẫn xuất hiện khi địa chỉ đã điền chưa có tài khoản.
- **Đổi mật khẩu**. Mở **Thông tin cá nhân → Đổi mật khẩu**. Keycloak yêu cầu xác thực gần nhất trước khi gửi PIN tới email của tài khoản.

Chạy các lệnh sau khi Keycloak và Mailpit local đã sẵn sàng. Mỗi script tự tạo và xóa tài khoản thử.

```powershell
# Kiểm tra đường gửi thư SMTP của Keycloak
node backend/scripts/check_keycloak_mailpit.js

# Kiểm tra ba luồng PIN qua biểu mẫu của Keycloak và hộp thư Mailpit
node backend/scripts/check_keycloak_email_pin.js

# Kiểm tra thêm giới hạn gửi lại và nhập mã
node backend/scripts/check_keycloak_email_pin.js --cooldown
```

Khi đưa lên online, cần đóng gói module vào image Render, cấu hình Brevo làm SMTP của realm và gửi thử tới hộp thư thật trước khi bật `TTS_EMAIL_PIN_ENABLED`. Module dùng API nội bộ Keycloak 26.8.0, nên chạy lại kiểm thử khi đổi phiên bản Keycloak.

## Giao diện xác thực (Theme Text2Speech)

Theme `text2speech` nằm trong `keycloak/themes/text2speech/login/`, kế thừa `keycloak.v2` của Keycloak 26.8.0, đồng bộ bảng màu sáng/tối (`palette.css`), ngôn ngữ `vi`/`en` (qua tham số `kc_locale` và cookie `tts_locale`) và popup thông báo góc màn hình với giao diện Vue.

Áp dụng lại theme cho realm `tts-local` local đang chạy:

```powershell
node backend/scripts/configure_keycloak_theme.js
```

Khi đổi bảng màu trong `frontend/src/assets/theme.css`, đồng bộ sang theme trước khi build Frontend:

```powershell
Copy-Item frontend/src/assets/theme.css keycloak/themes/text2speech/login/resources/css/palette.css
.\deploy\stack.ps1 build -Service frontend
.\deploy\stack.ps1 up -Service frontend
```

## Lưu trữ và sao lưu

Các volume PostgreSQL và Mailpit giữ dữ liệu qua restart hoặc `docker compose down`. **Không dùng `down -v`** nếu cần giữ dữ liệu.

```powershell
# Backup PostgreSQL Keycloak dạng custom archive
./keycloak/backup.ps1
```

Backup nằm trong `keycloak/backups/keycloak-*.dump` (được Git bỏ qua). Khôi phục vào Keycloak cần dừng Keycloak, dùng `pg_restore -U keycloak -d keycloak --clean --if-exists <archive>` trong container PostgreSQL rồi khởi động lại Keycloak.
