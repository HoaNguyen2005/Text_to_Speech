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

### Yêu cầu

- Windows 10/11 với PowerShell. Mọi lệnh bên dưới chạy ở thư mục gốc của dự án.
- [Git](https://git-scm.com/download/win).
- [Node.js](https://nodejs.org/) 24.12 trở lên, hoặc nhánh 22 từ 22.18.
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) ở chế độ Linux containers, đã mở trước khi chạy lệnh. Khuyến nghị cấp cho Docker từ 8 GB RAM và chừa khoảng 15 GB ổ đĩa cho image và trọng số mô hình.
- Google Chrome nếu muốn chạy `npm test`.
- Internet trong lần đầu để cài thư viện, tải image và trọng số mô hình. Mã nguồn không chứa khóa dịch vụ, dữ liệu người dùng hoặc mô hình.

Lấy mã nguồn và cho phép PowerShell chạy script của dự án (chỉ cần làm một lần cho tài khoản Windows):

```powershell
git clone https://github.com/HoaNguyen2005/Text_to_Speech.git
cd Text_to_Speech
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### 1. Cài đặt và tạo cấu hình

```powershell
npm --prefix backend ci
npm --prefix frontend ci
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
npm --prefix backend run keycloak:init
npm --prefix backend run books:init
```

`keycloak:init` tạo `keycloak/.env` với mật khẩu ngẫu nhiên. `books:init` tạo khóa dùng chung giữa API, worker và Engine trong `backend/.env`.

Trước khi sang bước 2, mở `backend/.env` và sửa:

| Biến | Giá trị | Lý do |
| --- | --- | --- |
| `PG_ALLOW_EMPTY_DATABASE` | `true` | Bắt buộc với database mới. Nếu để `false`, backend dừng với lỗi "Chưa chuyển dữ liệu MongoDB". |
| `GEMINI_API_KEY` | Khóa từ [Google AI Studio](https://aistudio.google.com/apikey) | Bắt buộc cho **Sách nói AI**. Thiếu khóa này thì tạo giọng nói vẫn chạy nhưng mọi yêu cầu sách nói đều báo lỗi. |

Có thể giữ thanh toán tắt (`BILLING_ENABLED=false`) và để trống các khóa `R2_*`. Khi đó âm thanh được lưu trong `backend/public/audio` và `backend/data/book-audio` trên máy.

Hai giá trị này được sao sang cấu hình Docker ở cuối bước 2. Nếu sửa sau đó, xem [Đổi cấu hình sau khi cài](#đổi-cấu-hình-sau-khi-cài).

### 2. Khởi tạo tài khoản dịch vụ và cơ sở dữ liệu

Biến môi trường hệ thống và tệp `.env.local` ở thư mục gốc được ưu tiên hơn `backend/.env`. Trên máy mới không có `.env.local`. Nếu máy đã đặt sẵn `DATABASE_URL` trong biến môi trường hệ thống, xóa biến đó trước để migration không chạy vào database khác.

```powershell
docker compose --env-file keycloak/.env -f keycloak/compose.yaml up -d --build --wait postgres mailpit keycloak
npm --prefix backend run keycloak:phase3
npm --prefix backend run db:init
npm --prefix backend run db:migrate
.\deploy\stack.ps1 prepare
```

- Lệnh `docker compose` dựng PostgreSQL, Mailpit và Keycloak. Lần đầu có thể mất vài phút.
- `keycloak:phase3` tạo service account cho backend và ghi khóa vào `backend/.env`.
- `db:init` tạo database `tts_app` trong PostgreSQL cục bộ (cổng 5433). `db:migrate` tạo toàn bộ bảng.
- `prepare` tạo `deploy/backend.env` cho Docker từ `backend/.env`. Lệnh từ chối chạy nếu tệp này đã có, để không ghi đè cấu hình của máy đã cài.

### 3. Khởi động

```powershell
.\deploy\stack.ps1 build
.\deploy\stack.ps1 up -LocalOnly
.\deploy\stack.ps1 status
```

`build` mất khá lâu ở lần đầu. `up -LocalOnly` chờ đến khi mọi dịch vụ sẵn sàng. Lần đầu, dịch vụ `vieneu` tải trọng số mô hình và có thể mất tới 15 phút. Theo dõi bằng `.\deploy\stack.ps1 logs -Service vieneu`. Dừng toàn bộ bằng `.\deploy\stack.ps1 stop` và bật lại bằng `.\deploy\stack.ps1 up -LocalOnly`.

`-LocalOnly` tắt hai tunnel Cloudflare và bỏ bước đăng ký CPU lên bản online. Tham số này không thay đổi địa chỉ database hoặc dịch vụ ngoài đã điền trong cấu hình. Lệnh `up` không kèm `-LocalOnly` chỉ dành cho máy chủ đích phục vụ web online.

### Địa chỉ sau khi chạy

| Dịch vụ | Địa chỉ | Ghi chú |
| --- | --- | --- |
| Ứng dụng | http://localhost:5173 | Đăng ký tài khoản tại đây |
| Mailpit | http://localhost:8025 | Hộp thư thử, nhận mã PIN xác minh email và link đặt lại mật khẩu |
| API | http://localhost:3000/api/health | Kiểm tra backend |
| Engine | http://localhost:8000/health/ready | Kiểm tra dịch vụ âm thanh |
| Quản trị Keycloak | http://localhost:8080/admin | Tài khoản `local-admin`, mật khẩu là `KEYCLOAK_ADMIN_PASSWORD` trong `keycloak/.env` |
| PostgreSQL | `127.0.0.1:5433` | Dùng chung cho Keycloak và database `tts_app` |

Các cổng trên chỉ mở cho máy đang chạy. Nếu một cổng đã bị chương trình khác dùng, tắt chương trình đó trước khi chạy `up`.

### Tạo tài khoản quản trị

1. Đăng ký tài khoản trên ứng dụng và xác minh email bằng mã PIN trong Mailpit.
2. Mở [quản trị Keycloak](http://localhost:8080/admin), đăng nhập bằng `local-admin`.
3. Chọn realm **tts-local**, vào **Users**, mở tài khoản vừa tạo.
4. Ở tab **Role mapping**, chọn **Assign role**, lọc theo realm roles và gán role `admin`.
5. Đăng xuất khỏi ứng dụng rồi đăng nhập lại để nhận quyền mới.

Tài khoản `local-admin` chỉ dùng để quản trị Keycloak, không đăng nhập được vào ứng dụng.

### Đổi cấu hình sau khi cài

Docker đọc `deploy/backend.env`, không đọc trực tiếp `backend/.env`. Sau khi sửa `backend/.env` (ví dụ thêm `GEMINI_API_KEY`), tạo lại tệp Docker rồi khởi động lại:

```powershell
node backend/scripts/init_docker_local.js --refresh
.\deploy\stack.ps1 up -LocalOnly
```

Lệnh `--refresh` ghi đè `deploy/backend.env` bằng cấu hình PostgreSQL cục bộ. Không dùng lệnh này trên máy đã tự cấu hình `deploy/backend.env` cho bản online.

### Chạy ở chế độ phát triển

Khi sửa mã, có thể chạy frontend, API và worker trực tiếp bằng Node thay cho container, còn PostgreSQL, Keycloak, Mailpit, Engine và VieNeu vẫn chạy trong Docker. Dừng các container trùng cổng trước:

```powershell
.\deploy\stack.ps1 stop -Service worker
.\deploy\stack.ps1 stop -Service frontend
.\deploy\stack.ps1 stop -Service backend
```

Sau đó mở ba cửa sổ PowerShell riêng:

```powershell
npm start              # API, cổng 3000, đọc backend/.env
npm run worker:books   # worker sách nói
npm run dev            # Vite, cổng 5173, đọc frontend/.env nếu có
```

Chạy `.\deploy\stack.ps1 up -LocalOnly` để quay lại dùng container.

### Xử lý lỗi thường gặp

| Hiện tượng | Cách xử lý |
| --- | --- |
| `running scripts is disabled on this system` | Chạy `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` rồi mở lại PowerShell. |
| `Không tìm thấy Docker Desktop` hoặc lỗi kết nối Docker | Mở Docker Desktop, đợi trạng thái **Engine running** rồi chạy lại lệnh. |
| `Đã có deploy/backend.env` khi chạy `prepare` | Tệp đã được tạo. Bỏ qua bước này, hoặc xem [Đổi cấu hình sau khi cài](#đổi-cấu-hình-sau-khi-cài). |
| `Thiếu khóa Engine hoặc service account Keycloak` | Chạy lại `npm --prefix backend run books:init` và `npm --prefix backend run keycloak:phase3`. |
| Backend báo `Chưa chuyển dữ liệu MongoDB` | Đặt `PG_ALLOW_EMPTY_DATABASE=true` trong `backend/.env`, chạy lệnh `--refresh` ở mục trên. |
| Backend báo `Chưa áp dụng schema PostgreSQL` | Chạy `npm --prefix backend run db:migrate` rồi `up -LocalOnly` lại. |
| `up` chờ rất lâu ở `vieneu` | Lần đầu đang tải mô hình. Xem `.\deploy\stack.ps1 logs -Service vieneu`. Nếu hết giờ chờ, chạy lại `up -LocalOnly`; phần đã tải được giữ lại. |
| Sách nói báo cần `GEMINI_API_KEY` | Điền khóa vào `backend/.env`, chạy lệnh `--refresh` ở mục trên. |
| Không nhận được email | Mở [Mailpit](http://localhost:8025). Bản cục bộ không gửi thư ra ngoài. |

Khi gặp lỗi, không xóa volume Docker vì volume chứa database và tài khoản.

### Nâng cấp máy đã cài trước đây

Sao lưu database trước (`npm --prefix backend run backup:postgres`), lấy mã mới rồi chạy `npm --prefix backend run db:migrate`, `.\deploy\stack.ps1 build` và `.\deploy\stack.ps1 up -LocalOnly`. Backend chỉ khởi động khi database đã có migration mới nhất (hiện là `018`). Migration `016-retire-old-tts` chỉ xóa các bộ tạo giọng cũ khỏi danh mục và giữ lịch sử âm thanh. Giữ nguyên `deploy/backend.env` và các tệp cấu hình riêng của máy.

## Dùng ứng dụng

- **Tạo giọng nói**. Nhập nội dung hoặc tải TXT, DOCX, PDF. Chọn giọng, chỉnh tốc độ, nghe thử và tạo âm thanh. Theo dõi tiến độ hoặc hủy yêu cầu trong khi xử lý.
- **Sách nói AI**. Điền tên, nguồn, văn bản và thời lượng. Chọn giọng, gửi yêu cầu, kiểm tra bản thảo và duyệt trước khi xuất âm thanh. Cần `GEMINI_API_KEY`. Xem [quy trình chi tiết](docs/QUY_TRINH_TAO_SACH_NOI.md).
- **Giọng của bạn**. Gói Free lưu tối đa hai bản ghi riêng và nghe được mẫu. Gold và Diamond có thể dùng giọng riêng để tạo nội dung. Giọng hệ thống áp dụng hạng của từng giọng.
- **Hồ sơ**. Cập nhật thông tin, email và mật khẩu. Xem lại tệp đã tạo trong **Lịch sử**.

Bốn giọng có sẵn đi kèm mô hình VieNeu. Lệnh tùy chọn `npm --prefix backend run voices:seed` chỉ dùng để nhập thêm hai tệp `male.wav` và `female.wav` do quản trị viên chuẩn bị trong `backend/public/audio/samples/` sau khi có [tài khoản admin](#tạo-tài-khoản-quản-trị).

## Phạm vi cấu hình

| Tệp | Mục đích |
| --- | --- |
| `backend/.env` | Thiết lập chung trên máy cho API, worker, PostgreSQL, Keycloak và khóa Engine. Xem [mẫu](backend/.env.example). |
| `keycloak/.env` | Thông tin khởi tạo quản trị và database của Keycloak. |
| `deploy/backend.env` | Cấu hình API và worker khi chạy bằng Docker, tạo từ `backend/.env` bằng `prepare`. Compose chỉ truyền khóa Engine cần thiết cho hai dịch vụ âm thanh. |
| `frontend/.env` | Chỉ dùng khi chạy `npm run dev` hoặc `npm run build` trực tiếp, để đổi địa chỉ API hoặc Keycloak. Image Docker không đọc tệp này mà dùng giá trị mặc định cho `localhost`. Mọi giá trị `VITE_*` đều có thể đọc được từ trình duyệt. |
| `.env.local`, `deploy/*.env` khác | Ghi đè tùy máy hoặc triển khai riêng. Không cần cho bản demo mới. |

Không chia sẻ tệp chứa bí mật, dữ liệu cá nhân, bản sao lưu hay thư mục làm việc nguyên trạng. Khi triển khai, xem [Keycloak](keycloak/README.md), [bản online](docs/MAIN_DEPLOYMENT.md), [GPU](docs/PC_AGENT_SETUP.md), [Engine](engine/README.md) và [gói tài khoản](docs/TAI_KHOAN_VIP.md).

## Kiểm thử

```powershell
npm test
npm run build
```

`npm test` chạy kiểm thử backend, mô phỏng gửi thư qua Apps Script và kiểm tra frontend bằng Chrome cài trên máy. Các bài kiểm tra không cần Docker đang chạy. Bài kiểm tra Chrome mở Vite trên địa chỉ loopback, dùng bộ lập kế hoạch đọc thật, giả lập phiên đăng nhập và phản hồi các dịch vụ. Xem [kiểm thử âm thanh](engine/README.md) để kiểm tra FFmpeg. Các bài thử cục bộ này không xác nhận chất lượng giọng, gửi thư, thanh toán hay kết nối dịch vụ thật.
