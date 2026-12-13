# Gửi thư Text2Speech bằng Gmail

Keycloak dựng nội dung thư theo ngôn ngữ người dùng và gửi qua HTTPS. Apps Script gọi MailApp dưới tài khoản Gmail sở hữu bản triển khai. Yêu cầu gửi phải có chữ ký HMAC, thời gian và mã yêu cầu duy nhất.

## Thiết lập

1. Mở Google Apps Script bằng Gmail gửi thư của Text2Speech. Tạo dự án, đưa nội dung `Code.gs` vào trình soạn thảo và dùng `appsscript.json` đi kèm để giới hạn quyền gửi thư.
2. Tạo một khóa ngẫu nhiên 32 byte dưới dạng 64 ký tự hex. Lưu khóa vào **Project Settings → Script Properties** với tên `TTS_APPS_SCRIPT_SECRET`. Lưu cùng giá trị vào biến môi trường `TTS_APPS_SCRIPT_SECRET` của dịch vụ Keycloak trên Render.
3. Chọn **Deploy → New deployment → Web app**. Chạy dưới tài khoản chủ sở hữu (**Execute as me**), chọn **Anyone** để Keycloak truy cập được và cấp quyền gửi thư khi Google hỏi. Script vẫn kiểm tra chữ ký trước khi nhận bất kỳ yêu cầu gửi nào.
4. Lưu URL `https://script.google.com/macros/s/…/exec` vào `TTS_APPS_SCRIPT_URL` trên Render và triển khai Keycloak. Không lưu khóa vào Git hoặc dán vào chat.

## Kiểm tra

- Chạy `node keycloak/apps-script/check.js` để kiểm tra mã xác thực yêu cầu và nội dung gửi.
- Trên web online, gửi một yêu cầu quên mật khẩu đến hộp thư thử đã thống nhất. Trong log Keycloak, `Text2Speech Gmail transport accepted an email.` xác nhận MailApp đã nhận lệnh gửi. Kiểm tra hộp thư để xác nhận đã nhận link. Link đặt lại mật khẩu do Keycloak phát hành.
- Nếu cần quay lại SMTP, gỡ cả hai biến môi trường cấu hình Apps Script rồi triển khai lại Keycloak. Khi thiếu một trong hai biến, trình gửi báo lỗi cấu hình. Docker local mặc định tiếp tục gửi qua Mailpit.
