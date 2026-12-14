# Dịch vụ âm thanh VieNeu-TTS

API và worker gọi cổng FastAPI ở cổng 8000. Dịch vụ riêng `vieneu` ở cổng 8001 nạp mô hình `pnnbao-ump/VieNeu-TTS-v3-Turbo` theo phiên bản trong `vieneu_service/app.py`. Cổng 8001 chỉ dùng trong mạng nội bộ. Cấu hình CPU chạy ONNX, cấu hình CUDA dùng PyTorch.

## Xử lý một yêu cầu

1. Backend kiểm tra quyền, giọng và phiên bản model, sau đó lập danh sách đoạn.
2. Cổng Engine kiểm tra khóa `BOOK_ENGINE_SECRET`, chuẩn hóa mẫu bằng FFmpeg nếu cần và gọi VieNeu. Các preset gồm Hải Đăng, Trúc Ly, Thiện Minh và Mai Anh.
3. Engine áp dụng tốc độ, thêm khoảng nghỉ, lưu WAV mono 24 kHz và thời lượng từng đoạn. API hoặc worker yêu cầu ghép file khi hoàn tất. Đoạn có cùng chữ ký có thể dùng lại.
4. Khi hủy, tác vụ đang ghi sẽ kết thúc an toàn trước khi dọn thư mục. Với công việc lưu từ phiên bản khác, hãy tạo yêu cầu mới nếu giọng hoặc phiên bản model không còn tương thích.

## Vận hành

Làm theo [hướng dẫn Docker](../README.md) hoặc [trạm GPU](../docs/PC_AGENT_SETUP.md). Trên Docker, gateway dùng `VIENEU_URL=http://vieneu:8001`. Hai dịch vụ cùng gắn `backend/data/book-audio` và nhận cùng khóa. Gateway cũng cần `backend/public/audio/samples`. Lệnh `prepare` tạo các thư mục này.

`GET /health/ready` trên cổng 8000 kiểm tra khóa đã được cấu hình, FFmpeg, FFprobe, quyền truy cập thư mục và phiên bản model mà dịch vụ riêng báo sẵn sàng. Khi có lỗi, xem log cả `vieneu` và `engine`.

## Kiểm thử cục bộ

Cài phụ thuộc Node.js theo hướng dẫn chung. Dùng Python 3.10 trở lên, FFmpeg và FFprobe trong PATH. Từ thư mục gốc dự án, chạy trong PowerShell.

```powershell
Set-Location engine
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe -B -m unittest discover -s tests -v
```

Bài thử ghép Node.js với FastAPI qua HTTP trên máy cục bộ, dùng WAV tổng hợp và FFmpeg thật, thay phản hồi mô hình bằng dữ liệu cục bộ. Thư viện mô hình được cài riêng trong image `vieneu_service`.
