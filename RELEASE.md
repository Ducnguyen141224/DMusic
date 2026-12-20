# DMusic 0.3.1 — mã nguồn đang kiểm tra, chưa đóng gói

Đã dừng tạo bộ cài 0.3.1 theo yêu cầu người dùng. Các gói trong `releases` và `validation.json` vẫn là bản 0.3.0 trước đó. Phần bên dưới mô tả thay đổi trong mã nguồn 0.3.1; chưa xác nhận phát video thật bằng trình phát Android mới.

## Thay đổi 0.3.1

- Widget Windows thu gọn còn 300 × 98, nền Acrylic tối, góc tròn, viền kính sáng, ảnh bìa và nút điều khiển nằm cùng hàng theo mẫu người dùng. Cách phát nhạc trên máy tính được giữ nguyên.
- Chỉ Android: bài hát tìm từ YouTube / YouTube Music và video trong trang YouTube mở bằng trình phát YouTube chính thức bên trong DMusic. Tự dừng khi rời màn hình trình phát; có nút quay lại và tải lại. Video giới hạn tài khoản, vùng hoặc cấm nhúng vẫn phụ thuộc YouTube.
- Nguyên nhân lỗi Android trước đây đã tái hiện: nguồn âm thanh trả HTTP 403, proxy trong app chuyển thành HTTP 502; Media3 không nhận được âm thanh. Đăng nhập Google để đồng bộ kênh không tự khắc phục quyền phát của nguồn này. Không thay đổi cơ chế phát YouTube của Windows.
- Phát nền, widget Android, EQ và hẹn giờ Media3 áp dụng cho tệp âm thanh trên máy và nguồn Audius hỗ trợ. Trình phát YouTube có điều khiển riêng trong màn hình YouTube.

Tích hợp WebView sử dụng app ID `vn.dmusic.app` làm HTTPS base URL theo [hướng dẫn YouTube](https://developers.google.com/youtube/terms/required-minimum-functionality), không nhúng token người dùng vào trình phát.

## Cài đặt và sử dụng

- Windows: chạy EXE cài đặt trong `releases/windows`. Đóng cửa sổ sẽ ẩn xuống khay hệ thống và nhạc tiếp tục phát. Nhấp phải biểu tượng DMusic để mở lại, ghim widget hoặc thoát hoàn toàn.
- Bộ cài Windows đã được sửa để cài `WebView2Loader.dll` cạnh `dmusic.exe`. Script build lấy loader có chữ ký Microsoft từ dependency đã khóa trong Cargo.lock và kiểm tra bộ cài có chứa file này.
- Android: cài APK trong `releases/android`. Nhạc trên máy/Audius dùng Media3, có thông báo điều khiển, điều khiển màn hình khóa/tai nghe và tiếp tục phát khi đưa app xuống nền. YouTube dùng màn hình trình phát riêng và dừng khi rời màn hình. Buộc dừng ứng dụng trong Cài đặt Android sẽ dừng nhạc.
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

Script Android mặc định dựng ARM64 và x86_64 trong cùng APK; có thể chỉ dựng ARM64 bằng `./scripts/build-android.ps1 -Targets aarch64`. Cần Android SDK/NDK, JDK của Android Studio, Rust targets tương ứng và libclang. Script Windows hiện dành cho toolchain LLVM MinGW đang sử dụng; xem README nếu dùng MSVC.

Các file sau phải được giữ riêng và sao lưu an toàn để phát hành bản cập nhật cùng chữ ký:

- `config/google-oauth.local.json`: `clientId`, `clientSecret` của installed Desktop client. Có thể dùng biến môi trường `DMUSIC_GOOGLE_CLIENT_ID`, `DMUSIC_GOOGLE_CLIENT_SECRET` khi build.
- `config/dmusic-release.jks`: khóa ký Android.
- `config/android-signing.local.properties`: `storeFile`, `storePassword`, `keyAlias`, `keyPassword`. `storeFile` là đường dẫn đến keystore; cập nhật khi chuyển máy build.

Các file này đã được thêm vào `.gitignore`. Không đưa refresh/access token của người dùng vào cấu hình build. Không xóa hoặc tạo lại keystore khi cập nhật app đã cài.

## Kiểm tra và giới hạn

`test-results` lưu log kiểm tra. Đã chạy qua 10 kiểm thử Rust, bộ kiểm tra UI, kiểm tra widget Windows và đóng xuống khay. Bài kiểm tra release trên máy ảo Android 17/API 37 dùng trang nhớ 16 KB đã kiểm tra chọn/nhập tệp WAV, phát/tua/chuyển bài, phát nền, đăng ký widget và phát/tạm dừng từ receiver widget, cùng hẹn giờ native. Bài này không đăng nhập tài khoản Google thật và không kiểm chứng thao tác xác nhận ghim trên launcher điện thoại thật.

Script `test-native-features.mjs` cần bản debug dùng thư mục dữ liệu thử riêng, một tệp WAV đã đăng ký với tên `DMusic native test 2`, và CDP nội bộ; không dùng trên thư viện thật. Không bật cổng debug khi phân phối. `./scripts/test-android.ps1` chạy bài tích hợp trên máy ảo riêng sau khi đã build APK; không chạy bài này trên thiết bị cá nhân.

Nguồn nhạc và video trực tuyến phụ thuộc nhà cung cấp. Một số nội dung có thể không phát được do vùng, yêu cầu tài khoản hoặc thay đổi phía dịch vụ. Feed kênh hiện lấy tối đa 90 video từ 120 kênh trong mỗi lần tải. Widget Windows là cửa sổ luôn nổi và cần DMusic đang chạy; chưa tích hợp bảng Widgets của Windows hay gắn phía sau icon desktop. Phát nền native Android áp dụng cho nhạc trên máy/Audius; YouTube trong WebView không phát nền.

Windows installer chưa có chứng thư ký mã Windows công khai. APK dùng khóa release riêng của dự án. Kiểm thử emulator và Windows phát triển không thay thế kiểm thử trên điện thoại thật và Windows sạch.
