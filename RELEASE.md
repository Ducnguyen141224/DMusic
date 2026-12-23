# DMusic 0.4.8 — cài đặt và phát hành

Tải EXE Windows hoặc APK Android tại [DMusic Releases](https://github.com/Ducnguyen141224/DMusic/releases/latest). Bản 0.4.8 chuyển nguồn cập nhật về chính repo DMusic; không đổi giao diện và các sửa lỗi phát nhạc/widget của 0.4.7.

## Thay đổi hiện tại

- Nguồn cập nhật Windows: `https://github.com/Ducnguyen141224/DMusic/releases/latest/download/latest.json`.
- Nguồn cập nhật Android: `https://github.com/Ducnguyen141224/DMusic/releases/latest/download/android-latest.json`.
- Script build tạo manifest với đường tải trong repo DMusic; script phát hành mặc định cũng dùng repo này.
- Giữ khóa ký Android và khóa ký updater hiện có để cập nhật đè lên ứng dụng đã cài.

Các bản cũ còn trỏ tới kho `dmusic-releases` hiện không truy cập được sẽ không tự tìm thấy bản mới. Cài APK/EXE mới từ Releases một lần, không cần gỡ ứng dụng. Những lần sau dùng **Cài đặt → Kiểm tra cập nhật**; Android vẫn yêu cầu xác nhận cài APK.

Bản 0.4.7 trước đó đã thu gọn trang chủ mobile, sửa thẻ Điều khiển nhanh bị cắt, xử lý lệnh chọn bài liên tiếp trên widget Android, đồng bộ widget Windows và ưu tiên H.264/AAC-LC cho livestream Android. Đã kiểm tra widget trên Windows cài thực tế, thao tác widget trên máy ảo Android 17/16 KB và livestream 480p; chưa xác nhận trên điện thoại thật.

## Cài đặt và sử dụng

- Windows: chạy EXE cài đặt trong `releases/windows`. Đóng cửa sổ sẽ ẩn xuống khay hệ thống và nhạc tiếp tục phát. Nhấp phải biểu tượng DMusic để mở lại, ghim widget hoặc thoát hoàn toàn.
- Bộ cài Windows đã được sửa để cài `WebView2Loader.dll` cạnh `dmusic.exe`. Script build lấy loader có chữ ký Microsoft từ dependency đã khóa trong Cargo.lock và kiểm tra bộ cài có chứa file này.
- Android: cài APK trong `releases/android`. Phát nhạc native dùng Media3, có thông báo điều khiển, điều khiển màn hình khóa/tai nghe và phát nền với nguồn hỗ trợ. Video YouTube nằm trong trang YouTube của DMusic; có phương án mở trình phát YouTube khi cần. Khả năng truy cập nguồn trực tuyến phụ thuộc nhà cung cấp. Buộc dừng ứng dụng trong Cài đặt Android sẽ dừng nhạc.
- Widget: vào **Widget → Ghim ra desktop / màn hình chính**. Windows mở cửa sổ độc lập luôn nổi, kéo thanh DMusic để di chuyển. Android yêu cầu launcher xác nhận ghim; cũng có thể nhấn giữ màn hình chính → Widgets → DMusic. Đây là widget màn hình chính, không phải lớp phủ đè lên ứng dụng khác.
- YouTube: **Đăng nhập Google**, chọn tài khoản, cấp quyền đọc YouTube. **Đồng bộ Google** tải lại kênh bằng phiên đã lưu. Có **Đổi tài khoản** và **Ngắt kết nối**. Khi đổi tài khoản, kênh do lần đồng bộ trước nhập vào được thay thế; kênh thêm thủ công được giữ lại.
- Trang chủ YouTube hiển thị video mới từ các kênh đã theo dõi; khi chưa có kênh, hiển thị thịnh hành. Đây không phải bản sao thuật toán đề xuất cá nhân của YouTube. Google đã ngừng cung cấp home feed qua [YouTube Data API](https://developers.google.com/youtube/v3/docs/activities/list).
- Đồng bộ Google hiện là nhập kênh về DMusic. Thao tác thêm/bỏ kênh trong DMusic chỉ thay đổi danh sách cục bộ, không sửa tài khoản Google. Quyền yêu cầu là `youtube.readonly`.
- Sao lưu thư viện bằng hộp thoại lưu file hệ thống. File JSON không chứa token OAuth, Client Secret hay đường dẫn file nhạc để chuyển máy. Tệp âm thanh cục bộ phải được chuyển riêng.

## Google Cloud: điều kiện để mọi tài khoản dùng được

Đã lấy cấu hình Desktop của DMusic đang dùng trên máy phát triển vào `config/google-oauth.local.json`. Bản Windows được nhúng cấu hình ứng dụng lúc biên dịch; người dùng không cần nhập Client ID. Mỗi tài khoản cần tự cấp quyền trên từng thiết bị. Không có một token chung đăng nhập được mọi tài khoản.

Windows lưu refresh token trong Windows Credential Manager của người dùng hiện tại và xin access token mới khi đồng bộ. Android dùng AuthorizationClient của Google Play Services, với tài khoản đã chọn; SDK quản lý cache token. Token không được lưu vào SQLite hoặc sao lưu JSON. Ngắt kết nối thu hồi quyền Google; danh sách kênh offline vẫn được giữ.

Trên [Google Cloud Console](https://console.cloud.google.com/auth/overview), chủ dự án cần kiểm tra:

1. Bật **YouTube Data API v3**.
2. Cấu hình OAuth Audience **External**. Khi dự án còn **Testing**, chỉ các test user đã khai báo được dùng. Muốn phân phối cho tài khoản khác cần hoàn tất trạng thái phát hành/xác minh mà Google yêu cầu; ứng dụng không thể tự bỏ qua giới hạn này.
3. Giữ OAuth Client loại **Desktop app** cho Windows. Luồng trình duyệt dùng loopback `127.0.0.1` và PKCE theo [tài liệu Google](https://developers.google.com/identity/protocols/oauth2/native-app).
4. Tạo OAuth Client loại **Android** trong cùng dự án, package **`vn.dmusic.app`**, SHA-1 của khóa ký release trong `releases/android/signing-certificate.txt`. Android dùng [Google AuthorizationClient](https://developer.android.com/identity/authorization), không dùng loopback Desktop. Thiết bị cần Google Play Services.

Chưa kiểm chứng cấu hình Audience, Android client hay đăng nhập tài khoản thật trong Cloud Console của chủ dự án. Bản build thành công không chứng minh các bước Cloud đã hoàn tất.

## Dựng lại

```powershell
npm ci
npm run build:windows
npm run build:android
```

Script Android mặc định dựng APK riêng cho ARM64 và x86_64, kèm APK universal cho updater cũ. Chỉ dựng ARM64 để thử bằng `./scripts/build-android.ps1 -Targets aarch64`, không dùng nó thay APK universal. Mỗi ABI phải có đúng `lib/<abi>/libdmusic_core.so`. Chạy `./scripts/test-apk-release.ps1` để thử bằng ZIP giả lập và `./scripts/publish-release.ps1 -ValidateOnly` để kiểm tra bộ file thật mà không phát hành. Khi phát hành bản sửa, dùng phiên bản/tag mới: script chỉ tạo release mới trong repo đã tồn tại, không ghi đè asset của bản cũ. Cần Android SDK/NDK, JDK của Android Studio, Rust targets tương ứng và libclang. Script Windows hiện dành cho toolchain LLVM MinGW đang sử dụng; xem README nếu dùng MSVC.

Các file sau phải được giữ riêng và sao lưu an toàn để phát hành bản cập nhật cùng chữ ký:

- `config/google-oauth.local.json`: `clientId`, `clientSecret` của installed Desktop client. Có thể dùng biến môi trường `DMUSIC_GOOGLE_CLIENT_ID`, `DMUSIC_GOOGLE_CLIENT_SECRET` khi build.
- `config/dmusic-release.jks`: khóa ký Android.
- `config/android-signing.local.properties`: `storeFile`, `storePassword`, `keyAlias`, `keyPassword`. `storeFile` là đường dẫn đến keystore; cập nhật khi chuyển máy build.

Các file này đã được thêm vào `.gitignore`. Không đưa refresh/access token của người dùng vào cấu hình build. Không xóa hoặc tạo lại keystore khi cập nhật app đã cài.

## Kiểm tra và giới hạn

`test-results` lưu log kiểm tra. Bản mã nguồn 0.4.8 đã qua 26 kiểm thử Rust và build Windows/Android. Các lượt kiểm tra giao diện và bản cài trước đó đã kiểm tra widget Windows, đóng xuống khay và bố cục mobile. Bài kiểm tra release trên máy ảo Android 17/API 37 dùng trang nhớ 16 KB đã kiểm tra chọn/nhập tệp WAV, phát/tua/chuyển bài, phát nền, đăng ký widget và phát/tạm dừng từ receiver widget, cùng hẹn giờ native. Bài này không đăng nhập tài khoản Google thật và không kiểm chứng thao tác xác nhận ghim trên launcher điện thoại thật.

Script `test-native-features.mjs` cần bản debug dùng thư mục dữ liệu thử riêng, một tệp WAV đã đăng ký với tên `DMusic native test 2`, và CDP nội bộ; không dùng trên thư viện thật. Không bật cổng debug khi phân phối. `./scripts/test-android.ps1` chạy bài tích hợp trên máy ảo riêng sau khi đã build APK; không chạy bài này trên thiết bị cá nhân.

Nguồn nhạc và video trực tuyến phụ thuộc nhà cung cấp. Một số nội dung có thể không phát được do vùng, yêu cầu tài khoản hoặc thay đổi phía dịch vụ. Feed kênh hiện lấy tối đa 90 video từ 120 kênh trong mỗi lần tải. Widget Windows là cửa sổ luôn nổi và cần DMusic đang chạy; chưa tích hợp bảng Widgets của Windows hay gắn phía sau icon desktop.

Trong nhánh sửa Android chưa phát hành, video ở tab YouTube dùng chung Media3 `PlaybackService` với widget và thông báo điều khiển. `NativeVideoActivity` chỉ giữ bề mặt hình ảnh; Back, khóa màn hình hoặc xóa tác vụ khỏi danh sách gần đây không giải phóng bộ phát đang chạy. Vòng lặp Tauri được giữ lại và xử lý `ActivityRequested` để mở lại giao diện mà không mất phiên phát. Trình phát YouTube chính thức dự phòng trong WebView vẫn dừng khi rời màn hình đó; hỗ trợ phát nền cần nguồn có thể phát bằng Media3.

Kiểm thử bổ sung: `node scripts/test-youtube-session.mjs` kiểm tra desktop và hợp đồng điều khiển Android; `YouTubeBackgroundIntegrationTest` kiểm tra video mạng thật, widget RemoteViews, Home, khóa màn hình, xóa tác vụ và mở lại trên AVD Pixel 7. Có thể truyền instrumentation argument `videoId` để chọn video kiểm tra. Các bài này chỉ chạy trên máy ảo dành cho thử nghiệm, không dùng thiết bị cá nhân.

Windows installer chưa có chứng thư ký mã Windows công khai. APK dùng khóa release riêng của dự án. Kiểm thử emulator và Windows phát triển không thay thế kiểm thử trên điện thoại thật và Windows sạch.
