# DMusic 0.6.3 — cài đặt và phát hành

Tải EXE Windows hoặc APK Android tại [DMusic Releases](https://github.com/Ducnguyen141224/DMusic/releases/latest). Bản **0.6.3** (sau PR #16) bổ sung avatar kênh cho feed YouTube TV, đổi `Cài đặt phát` thành bottom sheet trên mobile, thêm chọn độ phân giải video trên Android (Media3/ExoPlayer), làm mượt cử chỉ vuốt xuống thu nhỏ và giữ sáng màn hình khi xem video/live nội tuyến.

## Thay đổi nổi bật trong 0.6.3

- **Avatar kênh & thông tin chủ kênh trên YouTube TV:** trích xuất `channelId`/`channelAvatar` lồng sâu trong `tileRenderer`, đối chiếu danh sách kênh đăng ký nội bộ, thêm cache gọn `yt:avatar_map` (1 dòng SQLite, tối đa 300 mục) và truy vấn song song InnerTube `WEB /youtubei/v1/next` có giới hạn để lấy ảnh đại diện và sửa các mục bị fallback `"YouTube"`. Đổi khóa cache sang `yt:home:tv:v2`, `yt:subs:tv:v2`, `yt:music:tv:v2`.
- **Bottom sheet `Cài đặt phát` & bố cục mobile:** đưa bảng cài đặt phát ra portal bottom sheet ở đáy màn hình dọc (`!isFullscreen && (android || <= 760px)`), không còn đè lên khung video hay nút điều khiển; giữ dòng số người đăng ký trên 1 hàng cạnh `Đã đăng ký`, cắt tiêu đề overlay gọn bằng `...` và dời thông báo tạm lên `top: 48px`.
- **Chọn độ phân giải video trên Android:** trích xuất các mức độ phân giải được hỗ trợ từ `Media3 / ExoPlayer` (khử trùng theo cạnh ngắn cho cả video ngang/dọc), hỗ trợ chuyển `Tự động` hoặc mức cụ thể qua `TrackSelectionOverride` (`video_control` `"quality"`), tự đặt lại về `Tự động` khi mở video/nhạc mới.
- **Vuốt xuống thu nhỏ mượt hơn:** bỏ re-render React mỗi frame khi kéo; cập nhật trực tiếp `translate3d`/`scale` theo `requestAnimationFrame` đồng bộ với `inlineVideoSurface`, dùng listener `touchmove` non-passive để tránh xung đột cuộn/pull-to-refresh và tính vận tốc mượt cho cú vuốt nhanh.
- **Giữ sáng màn hình khi xem video/live trên Android:** thêm lệnh `set_keep_screen_on` và đồng bộ `FLAG_KEEP_SCREEN_ON` theo trạng thái phát thực tế của ExoPlayer (`onIsPlayingChanged` / `onPlaybackStateChanged`); khi đang ở chế độ **toàn màn hình trong foreground**, màn hình được giữ sáng kể cả lúc tạm dừng/kết thúc (chủ đích để đọc phụ đề/tua lại), còn khi thoát toàn màn hình sẽ tự tắt cờ sáng lúc tạm dừng, thu nhỏ, kết thúc, chuyển sang nhạc hoặc rời ứng dụng.
- **Kế thừa từ 0.6.2:** sửa đăng nhập YouTube TV theo chuẩn RFC 8628, sửa lệch/mất khung mini-player Android khi kéo, gỡ `Chế độ Khám phá` khỏi chuyển bài, sửa ảnh bìa `429` (`no-referrer` + retry), ô tìm kiếm YouTube cạnh `← Quay lại` trên desktop và toàn bộ bản sửa PR #10–#15.

- **Ảnh bìa & màn xem YouTube desktop:** bổ sung `referrerPolicy="no-referrer"` (chống `HTTP 429` từ `yt3.googleusercontent.com`) và tự retry ngầm tối đa 2 lần trong `Artwork.tsx`; đồng bộ `no-referrer` cho Liquid Glass `dom-snapshot.ts` và các thẻ `<img>` còn thiếu. Rút gọn nút quay lại màn xem desktop thành `← Quay lại` (giữ lại khi thu hẹp cửa sổ `<= 760px`) và đặt ô tìm kiếm YouTube ngay kế bên trên desktop (giữ nguyên mobile).
- **YouTube TV, InnerTube & stream:** tích hợp feed YouTube TV thật, tab Nhạc, gợi ý tìm kiếm, bình luận, storyboard, DeArrow, Return YouTube Dislike, SponsorBlock 11 danh mục (đồng bộ cả Android), fallback stream `yt-dlp`/TV+JSC, sửa race khi đổi video/tài khoản, đóng `channelPage` khi tìm kiếm từ Watch và ngăn `subscriptions` xóa kết quả tìm kiếm khi bấm đăng ký/hủy đăng ký.
- **Android inline Media3 & hẹn giờ:** dùng chung `PlaybackService` cho video/nhạc/widget, khóa `sleepEpoch` cho `startVideo`/`video_control` (`play`/`live_edge`), khôi phục `.catch(() => null)` khi đọc `backend.player("state")` trong `launchNativeVideo`, gỡ field thừa ở `installApk` và đặt lại tốc độ phát `1.0x` khi quay về nhạc.
- **Hàng đợi & chuyển bài:** gỡ bỏ **Chế độ Khám phá** khỏi phần chuyển bài, hàng đợi (`FullPlayerModal` + thanh bên phải) và Cài đặt (ép `discoveryMode: false` để ghi đè cấu hình cũ), tránh tự xen các bài gợi ý lạc gu khi đang nghe playlist; giữ nguyên **Auto Radio cuối danh sách** và tab duyệt **Khám phá**.
- **Sao lưu, lịch sử & crossfade:** ghi sao lưu JSON nguyên tử (`fsync` + `rename`) tối đa **16 MiB**, lọc metadata chỉ-lịch-sử khi xuất, siết giới hạn `subscriptions.len() <= 2000` / `handle` / `avatar.len() <= 2048`, dùng `GLOB 'home_rec:*'` khi xóa lịch sử, ngăn `DiscoverView` gọi `loadHomeRec(false)` ghi đè `loadHomeRec(true)` và bảo vệ `desktopPlayIntent` trong `swapToPreloadedDeck`.
- **Phát hành & kiểm tra APK:** kiểm tra chính xác `libdmusic_core.so` theo từng ABI (chặn file 0 byte/trùng/thiếu/lẫn ABI), so khớp chính xác URL release bằng `-cne` (chặn `../`/thư mục con/`?query`), và kiểm tra `Get-Command gh` trước khi tạo release mới (create-only, không ghi đè bản đã phát hành).

## Nguồn cập nhật tự động

- Nguồn cập nhật Windows: `https://github.com/Ducnguyen141224/DMusic/releases/latest/download/latest.json`.
- Nguồn cập nhật Android: `https://github.com/Ducnguyen141224/DMusic/releases/latest/download/android-latest.json`.
- Android xuất đồng thời APK split (`arm64-v8a`, `x86_64`) cho trường `artifacts` và APK `universal` cho trường `url`/`sha256` tương thích ngược với bản cũ.
- Script build tạo manifest với đường tải trong repo DMusic; script phát hành mặc định cũng dùng repo này (chỉ tạo release mới, không sửa release cũ).
- Giữ khóa ký Android và khóa ký updater hiện có để cập nhật đè lên ứng dụng đã cài.

Các bản cũ còn trỏ tới kho `dmusic-releases` hiện không truy cập được sẽ không tự tìm thấy bản mới. Cài APK/EXE mới từ Releases một lần, không cần gỡ ứng dụng. Những lần sau dùng **Cài đặt → Kiểm tra cập nhật**; Android vẫn yêu cầu xác nhận cài APK.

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

`test-results` lưu log kiểm tra. Bản mã nguồn **0.6.3** (sau PR #16) đã qua `npm run build` (`tsc -b && vite build`), `cargo test --lib` (**94 passed, 0 failed, 1 ignored** — gồm unit test `tile_renderer` và `apply_cached_owners`), `test-mobile-player-sheet-and-quality` (**8/8** trên `393×852`), `test-youtube-tv-ui-races` (8/8), `test-android-playback-lifecycle` (8/8), `test-youtube-watch-requests` (6/6), `test-youtube-tv-upgrades`, `test-youtube-subscription-videos` (6/6), `test-youtube-session` (3/3), `test-youtube-account-search` (8/8), `test-youtube-watch-refresh-ui`, `test-android-sleep-surface-widget` (6/6), `test-back-navigation` (7/7) và `test-review-regressions` (3/3).

Script `test-native-features.mjs` cần bản debug dùng thư mục dữ liệu thử riêng, một tệp WAV đã đăng ký với tên `DMusic native test 2`, và CDP nội bộ; không dùng trên thư viện thật. Không bật cổng debug khi phân phối. `./scripts/test-android.ps1` chạy bài tích hợp trên máy ảo riêng sau khi đã build APK; không chạy bài này trên thiết bị cá nhân.

Nguồn nhạc và video trực tuyến phụ thuộc nhà cung cấp. Một số nội dung có thể không phát được do vùng, yêu cầu tài khoản hoặc thay đổi phía dịch vụ. Feed kênh hiện lấy tối đa 90 video từ 120 kênh trong mỗi lần tải. Widget Windows là cửa sổ luôn nổi và cần DMusic đang chạy; chưa tích hợp bảng Widgets của Windows hay gắn phía sau icon desktop.

Trên Android, video ở tab YouTube dùng chung Media3 `PlaybackService` với widget và thông báo điều khiển. `MainActivity` giữ bề mặt hình ảnh inline; Back, khóa màn hình hoặc rời màn hình không giải phóng bộ phát đang chạy. Trình phát YouTube chính thức dự phòng trong WebView vẫn dừng khi rời màn hình đó; hỗ trợ phát nền cần nguồn có thể phát bằng Media3.

Kiểm thử bổ sung: `node scripts/test-youtube-session.mjs` kiểm tra desktop và hợp đồng điều khiển Android; `YouTubeBackgroundIntegrationTest` kiểm tra video mạng thật, widget RemoteViews, Home, khóa màn hình, xóa tác vụ và mở lại trên AVD Pixel 7. Có thể truyền instrumentation argument `videoId` để chọn video kiểm tra. Các bài này chỉ chạy trên máy ảo dành cho thử nghiệm, không dùng thiết bị cá nhân.

Windows installer chưa có chứng thư ký mã Windows công khai. APK dùng khóa release riêng của dự án. Kiểm thử emulator và Windows phát triển không thay thế kiểm thử trên điện thoại thật và Windows sạch.
