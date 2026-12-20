# Widget DMusic: chức năng và hướng phát triển

Các thay đổi bên dưới mới ở mã nguồn, chưa đóng gói APK/EXE hay phát hành bản mới.

## Đã nối với trình phát

- Widget Studio dùng trạng thái bài hát, phát/tạm dừng, chuyển bài và thanh tua của trình phát chính.
- Hàng đợi hiển thị các bài sau bài đang chọn. Có thể phát một bài trong hàng đợi mà giữ danh sách hiện tại, hoặc xóa từng bài tiếp theo.
- EQ và hẹn giờ trong Studio dùng chung bộ điều khiển với Trang chủ: thay đổi tác động tới âm thanh đang phát, hẹn giờ có đếm ngược và có thể hủy.
- Hẹn giờ Windows/web tính theo mốc hết hạn thực thay vì đếm số lần timer chạy. Bấm lại cùng thời lượng sẽ đặt lại thời điểm kết thúc.
- Widget desktop Windows và widget màn hình chính Android đã có đường điều khiển native riêng. Nút Ghim gọi chức năng ghim trên nền tảng tương ứng.
- Bỏ câu chữ giả làm lời bài hát, nhãn chất lượng “Hi-Res” không có dữ liệu xác nhận và thẻ mô phỏng taskbar/lockscreen. Các điều chỉnh phông nền Studio chỉ áp dụng trong ứng dụng; không đại diện cho giao diện widget ngoài màn hình.

## Ưu tiên phát triển tiếp

| Ưu tiên | Chức năng | Công việc cần làm |
| --- | --- | --- |
| 1 | Chọn bố cục widget thật | Android: các layout RemoteViews theo kích thước, lưu tùy chọn theo appWidgetId. Windows: chế độ thu gọn/mở rộng đổi cả kích thước cửa sổ và nội dung. Studio cần gửi lựa chọn đến native thay vì chỉ đổi thẻ xem trước. |
| 2 | Chọn nguồn phát nhanh | Cho ghim một playlist hoặc nhóm yêu thích vào từng widget; lưu cấu hình, khôi phục hàng đợi và phát đúng danh sách ngay cả khi giao diện chính chưa mở. |
| 3 | Yêu thích trên widget Android | Windows đã có thao tác này. Bổ sung cho Android, nối tới thư viện SQLite và đồng bộ app/widget; kiểm tra khi app chạy nền hoặc tiến trình mới khởi động. |
| 4 | Báo trạng thái nguồn phát | Hiển thị đang tải, mất mạng và lỗi nguồn; nút thử lại chỉ phát bài mới nhất người dùng chọn. |
| 5 | Lời bài hát đồng bộ | Dùng dữ liệu lời thật khi có và vị trí phát; trạng thái trống rõ ràng. Cần thiết kế riêng cho giới hạn cập nhật của widget Android. |

Trước khi phát hành các tích hợp native tiếp theo, kiểm tra chọn bài liên tục, thay đổi hàng đợi, mất mạng, khóa màn hình, khôi phục tiến trình và các kích thước widget trên thiết bị thật. Thay đổi giao diện Studio có thể kiểm tra qua dev server; widget hệ thống cần APK/EXE mới để kiểm chứng đầy đủ.
