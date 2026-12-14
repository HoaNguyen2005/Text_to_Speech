# Text2Speech

Ứng dụng chuyển văn bản tiếng Việt thành bài giảng và sách nói. VieNeu-TTS v3 Turbo tổng hợp tiếng nói. Gemini hỗ trợ phân tích tài liệu và tạo bản thảo sách nói để người dùng duyệt.

## Cấu trúc dự án

| Thư mục | Thành phần |
| --- | --- |
| `frontend/` | Vue 3, giao diện người dùng và quản trị, kiểm thử trình duyệt |
| `backend/app/` | API Express, phân quyền, hạn mức, xử lý văn bản và lược đồ PostgreSQL |
| `backend/workers/` | Hàng đợi sách nói, lưu tiến độ và ghép kết quả |
| `backend/scripts/` | Khởi tạo, kiểm thử, di chuyển và sao lưu dữ liệu |
| `engine/` | Cổng FastAPI và FFmpeg, dịch vụ mô hình riêng trong `vieneu_service/` |
| `keycloak/` | Realm, giao diện đăng nhập và xác minh email |
| `deploy/` | Docker Compose và các lệnh vận hành CPU/GPU |
| `docs/` | Hướng dẫn chuyên đề và [sơ đồ cơ sở dữ liệu](docs/database/DATABASE.mmd) |

## Chạy trên máy mới

Dùng PowerShell ở thư mục gốc, Node.js 24.12 trở lên và Docker Desktop với Linux containers. Lần đầu cần Internet để cài thư viện, tải image và trọng số mô hình. Bản mã nguồn không chứa khóa dịch vụ, dữ liệu người dùng hoặc mô hình.

### 1. Cài đặt và tạo cấu hình

```powershell
npm --prefix backend ci
npm --prefix frontend ci
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
npm --prefix backend run keycloak:init
npm --prefix backend run books:init
```

Với cơ sở dữ liệu mới, đặt `PG_ALLOW_EMPTY_DATABASE=true` trong `backend/.env`. Điền `GEMINI_API_KEY` để tạo bản tóm tắt AI. Có thể giữ thanh toán tắt và để trống khóa R2 khi dùng thư mục âm thanh chung trên một máy.

### 2. Khởi tạo tài khoản dịch vụ và cơ sở dữ liệu

Kiểm tra biến môi trường hệ thống và `.env.local` ở thư mục gốc trước khi chạy migration. Các giá trị này được ưu tiên hơn `backend/.env`. Trên máy mới chỉ cần cơ sở dữ liệu cục bộ do `db:init` tạo.

```powershell
docker compose --env-file keycloak/.env -f keycloak/compose.yaml up -d --build --wait postgres mailpit keycloak
npm --prefix backend run keycloak:phase3
npm --prefix backend run db:init
npm --prefix backend run db:migrate
.\deploy\stack.ps1 prepare
```

Với database đã chạy trước đây, migration `016-retire-old-tts` chỉ xóa mục bộ tạo cũ trong danh mục, giữ lịch sử âm thanh. Bản mới vẫn chạy được với schema 015 và chỉ liệt kê VieNeu-TTS. Sao lưu database trước khi áp dụng migration trên hệ thống có dữ liệu.

`prepare` chỉ dùng khi tạo mới `deploy/backend.env`. Giữ nguyên tệp riêng trên máy đã cấu hình. Khi đổi khóa sau bước này, cần cập nhật cả cấu hình Docker tương ứng.

### 3. Khởi động

```powershell
.\deploy\stack.ps1 build
.\deploy\stack.ps1 up -LocalOnly
.\deploy\stack.ps1 status
```

Mở [Text2Speech](http://localhost:5173), đăng ký tài khoản và xem thư thử trong [Mailpit](http://localhost:8025). Có thể kiểm tra [API](http://localhost:3000/api/health) và [Engine](http://localhost:8000/health/ready) riêng. Lần đầu tải mô hình có thể mất nhiều phút. Xem log bằng `.\deploy\stack.ps1 logs -Service vieneu`. Dừng bằng `.\deploy\stack.ps1 stop`.

`up -LocalOnly` tắt hai tunnel của cụm Compose và bỏ bước đăng ký CPU thủ công. Tham số này không thay đổi địa chỉ database hoặc dịch vụ ngoài đã điền trong cấu hình. Lệnh `up` thông thường dành cho máy có chủ đích chạy tunnel phục vụ web online.

## Dùng ứng dụng

- **Tạo giọng nói**. Nhập nội dung hoặc tải TXT, DOCX, PDF. Chọn giọng, chỉnh tốc độ, nghe thử và tạo âm thanh. Theo dõi tiến độ hoặc hủy yêu cầu trong khi xử lý.
- **Sách nói AI**. Điền tên, nguồn, văn bản và thời lượng. Chọn giọng, gửi yêu cầu, kiểm tra bản thảo và duyệt trước khi xuất âm thanh. Xem [quy trình chi tiết](docs/QUY_TRINH_TAO_SACH_NOI.md).
- **Giọng của bạn**. Gói Free lưu tối đa hai bản ghi riêng và nghe được mẫu. Gold và Diamond có thể dùng giọng riêng để tạo nội dung. Giọng hệ thống áp dụng hạng của từng giọng.
- **Hồ sơ**. Cập nhật thông tin, email và mật khẩu. Xem lại tệp đã tạo trong **Lịch sử**.

Bốn giọng có sẵn đi kèm mô hình VieNeu. Lệnh tùy chọn `npm --prefix backend run voices:seed` chỉ dùng để nhập thêm hai tệp `male.wav` và `female.wav` do quản trị viên chuẩn bị trong `backend/public/audio/samples/` sau khi có tài khoản admin.

## Phạm vi cấu hình

| Tệp | Mục đích |
| --- | --- |
| `backend/.env` | Thiết lập chung trên máy cho API, worker, PostgreSQL, Keycloak và khóa Engine. Xem [mẫu](backend/.env.example). |
| `keycloak/.env` | Thông tin khởi tạo quản trị và database của Keycloak. |
| `deploy/backend.env` | Cấu hình mạng Docker dùng chung cho API và worker. Compose chỉ truyền khóa Engine cần thiết cho hai dịch vụ âm thanh. |
| `frontend/.env` | Tùy chọn khi đổi địa chỉ công khai của API hoặc Keycloak. Mọi giá trị `VITE_*` đều có thể đọc được từ trình duyệt. |
| `.env.local`, `deploy/*.env` khác | Ghi đè tùy máy hoặc triển khai riêng. Không cần cho bản demo mới. |

Không chia sẻ tệp chứa bí mật, dữ liệu cá nhân, bản sao lưu hay thư mục làm việc nguyên trạng. Khi triển khai, xem [Keycloak](keycloak/README.md), [bản online](docs/MAIN_DEPLOYMENT.md), [GPU](docs/PC_AGENT_SETUP.md), [Engine](engine/README.md) và [gói tài khoản](docs/TAI_KHOAN_VIP.md).

## Kiểm thử

```powershell
npm test
npm run build
```

`npm test` chạy kiểm thử backend, mô phỏng gửi thư qua Apps Script và kiểm tra frontend bằng Chrome cài trên máy. Bài kiểm tra Chrome mở Vite trên địa chỉ loopback, dùng bộ lập kế hoạch đọc thật, giả lập phiên đăng nhập và phản hồi các dịch vụ. Xem [kiểm thử âm thanh](engine/README.md) để kiểm tra FFmpeg. Các bài thử cục bộ này không xác nhận chất lượng giọng, gửi thư, thanh toán hay kết nối dịch vụ thật.
