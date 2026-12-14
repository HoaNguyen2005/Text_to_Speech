# Triển khai Text2Speech

Frontend trên [Cloudflare Pages](https://text2speech-main.pages.dev) lấy mã từ nhánh `main`.
Backend Render dùng thư mục `backend`, build bằng `npm ci`, chạy `node server.js`
và kiểm tra tại `/api/health`. Xem [trạm VieNeu-TTS](PC_AGENT_SETUP.md) cho phần GPU.

## Tạo project Pages cho main

Trong Cloudflare: **Workers & Pages → Create application → Pages → Connect to Git**.
Chọn repository `HoaNguyen2005/Text_to_Speech` và cấu hình:

| Thiết lập | Giá trị |
| --- | --- |
| Project name | `text2speech-main` nếu tên còn trống |
| Production branch | `main` |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node.js | `24.12.0` hoặc mới hơn tương thích package.json |

Thiết lập các biến **Production** trước khi build:

```dotenv
VITE_API_URL=https://<backend-cho-main>
VITE_KEYCLOAK_URL=https://text2speech-keycloak.onrender.com
VITE_KEYCLOAK_REALM=tts-local
VITE_KEYCLOAK_CLIENT_ID=tts-frontend
NODE_VERSION=24.12.0
```

Các biến VITE là cấu hình public được đóng vào bản build. Không đặt API key
Gemini, secret Keycloak, R2 hay token Cloudflare vào đây. Giữ nguyên project
Pages cũ; không đổi production branch của nó sang main.

## Đăng nhập và gọi API từ domain mới

Sau khi Cloudflare cấp domain, dùng đúng origin thực tế, chẳng hạn
`https://text2speech-main.pages.dev`:

1. Thêm origin vào `FRONTEND_ORIGINS` của backend phù hợp, giữ các origin cũ.
2. Trong Keycloak, realm `tts-local`, client `tts-frontend`, thêm
   `https://text2speech-main.pages.dev/*` vào Valid redirect URIs và Valid post
   logout redirect URIs; thêm origin không có `/*` vào Web origins. Giữ cấu hình cũ.
3. Kiểm tra trang mới, đăng nhập/đăng xuất, tải danh sách giọng của VieNeu-TTS.

## API và worker riêng cho main

Áp dụng migration `013-main-book-queue` với `npm --prefix backend run db:migrate`.
Đặt `BOOK_QUEUE=main`, `HOST=0.0.0.0` và `FRONTEND_ORIGINS=https://text2speech-main.pages.dev`
trên API mới. Dùng cấu hình production cho PostgreSQL, Keycloak, R2, Gemini
và khóa Engine. Đặt `PUBLIC_BACKEND_URL` bằng URL HTTPS của API mới. Cấu hình
SePay ở backend, dùng `BILLING_DEMO_PRICES=false` cho bảng giá chính thức.
Webhook SePay của bản main nhận tiền tại `/api/billing/webhook/sepay` trên API mới.

Trên máy bàn, mở checkout riêng của nhánh `main` và nạp các biến production
của worker từ file riêng. Ví dụ từ thư mục gốc với Node.js 24:

```powershell
npm.cmd --prefix backend ci
node --env-file=deploy/main-worker.env backend/workers/main-queue.js
```

File `deploy/main-worker.env` được Git bỏ qua. Worker cần `DATABASE_URL`,
`KEYCLOAK_URL`, `KEYCLOAK_INTERNAL_URL` (URL HTTPS online), realm, audience,
ID và secret của service client, Gemini, R2, `PUBLIC_BACKEND_URL`,
`BOOK_ENGINE_SECRET` và `ENGINE_URL` của máy bàn. Worker dùng cùng tài khoản
và lịch sử với API. Hai hàng đợi, bản nghe thử và khóa xử lý độc lập.
Mã công việc cũ vẫn thuộc hàng đợi cũ. API main có thể đọc địa chỉ GPU đã
đăng ký của máy bàn khi chưa đăng ký GPU riêng.

Kiểm tra `GET /api/health`, `GET /api/billing/plans` (401 khi chưa đăng nhập)
và thời hạn khóa `book-audio` trong `main_worker_leases` khi worker đang xử lý.
Đổi `VITE_API_URL` trong Production của project Pages `text2speech-main` rồi
build lại khi API và worker đã sẵn sàng.

## Chạy main trên CPU hoặc GPU

Engine Docker trên laptop tự đăng ký với backend main dưới vai trò `cpu`.
Engine Docker hoặc Windows native trên máy bàn tự đăng ký dưới vai trò `gpu`.
Hai máy cần dùng cùng `BOOK_ENGINE_SECRET` với backend main. Khi Cloudflare
cấp lại URL tunnel, tiến trình Engine tự gửi URL mới. Backend ưu tiên GPU
đang sẵn sàng và chuyển sang CPU khi GPU mất kết nối.

Trước khi chuyển nhánh trên máy đang chạy dịch vụ, dừng dịch vụ bằng script của
nhánh cũ. Không xóa volume hoặc thư mục dữ liệu/model.

```powershell
git switch main
git pull --ff-only origin main

# Laptop CPU với Docker
.\deploy\stack.ps1 build
.\deploy\stack.ps1 up

# Máy bàn CUDA, Docker hoặc Windows trực tiếp
.\deploy\gpu-node.ps1 -Action all
```

Chỉ chạy bộ lệnh cho máy tương ứng.
