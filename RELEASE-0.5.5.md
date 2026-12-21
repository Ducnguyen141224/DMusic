# DMusic 0.5.5

YouTube dùng chung thanh phát phía dưới: tên video, ảnh bìa, phát/tạm dừng, tua, âm lượng, chuyển video và mở lại màn hình đang xem.

- Gộp Quay lại / Thu nhỏ thành một nút; giữ video và vị trí phát khi quay về danh sách.
- Giữ nguyên phần tử video và phiên phát khi chuyển Trang chủ, YouTube, Widget hoặc tìm kiếm. Mở lại từ thanh phát không tải luồng mới.
- Khi chọn nhạc, video tạm dừng để tránh hai nguồn phát cùng lúc. Nút X của video thu nhỏ vẫn đóng phiên xem.
- Trạng thái trực tiếp hiển thị TRỰC TIẾP; phím Space, Media Session và lệnh điều khiển phát dùng nguồn đang được chọn.

## Kiểm tra

`scripts/test-youtube-session.mjs` dùng video WebM có âm thanh và mô phỏng phản hồi backend để kiểm tra luồng phát thực trong Chromium trên bố cục desktop và Android, cùng chế độ trực tiếp. Kiểm tra giữ nguyên DOM video, playhead tiếp tục tăng qua điều hướng, âm thanh không bị tắt, mở lại không gọi lại nguồn phát, thanh điều khiển và quyền phát duy nhất giữa nhạc/video.

Đã chạy thêm bộ kiểm tra Back, giao diện và hàng đợi. Bài kiểm tra nguồn giả lập xác nhận hành vi ứng dụng, không xác nhận mọi video YouTube hoặc mọi mạng đều phát được. Chưa kiểm thử thay đổi này trên điện thoại vật lý.

Gói cài đặt và mã SHA-256 nằm trong `releases/` sau khi hoàn tất build.
