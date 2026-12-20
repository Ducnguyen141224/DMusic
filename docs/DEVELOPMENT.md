# Phát triển DMusic

DMusic dùng React/TypeScript cho giao diện, Rust/Tauri cho backend và Kotlin/Media3 cho các tích hợp Android. Xem [README](../README.md) để tải bản cài và xem tính năng.

## Chạy ứng dụng native

Cài Node.js, Rust và [các thành phần Tauri yêu cầu](https://v2.tauri.app/start/prerequisites/), sau đó chạy:

```powershell
npm ci
npm run tauri -- dev
```

Windows dùng WebView2. Rust MSVC cần Visual Studio C++ Build Tools. Nếu dùng LLVM MinGW với target `x86_64-pc-windows-gnullvm`, RustyPipe cần `libclang`: đặt `LIBCLANG_PATH` và thêm target/include của LLVM MinGW vào `BINDGEN_EXTRA_CLANG_ARGS` theo toolchain đang dùng. Không sao chép đường dẫn riêng của máy khác.

Để dựng Android cần Android Studio, SDK/NDK, JDK và các Rust target tương ứng. Thông tin ký APK và updater nằm trong [RELEASE.md](../RELEASE.md).

## Xem riêng giao diện web

```powershell
npm run dev
```

Mở địa chỉ Vite in ra, mặc định là `http://127.0.0.1:1420`. Chế độ web dùng dữ liệu minh họa và không thay thế kiểm tra SQLite, widget hệ thống, chọn tệp hoặc cập nhật native.

```powershell
npm run build
npm run preview -- --port 1420 --strictPort
```

## Kiểm tra

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
npm run build
```

Giữ dev server ở cổng 1420 khi chạy các bài kiểm tra giao diện:

```powershell
npm run test:ui
node scripts/test-home-mobile.mjs
node scripts/test-back-navigation.mjs
```

`test-home-mobile.mjs` kiểm tra khung chào và độ rộng thẻ Điều khiển nhanh ở 320, 360, 393 và 430 px. Kiểm tra native, khả năng kéo/chạm và chất lượng giải mã vẫn cần ứng dụng thật hoặc máy ảo.

`test-back-navigation.mjs` gửi cùng sự kiện `dmusic-back` mà Android gọi qua `OnBackPressedCallback`, kiểm tra lịch sử trang, bộ sưu tập, playlist, tìm kiếm, hàng đợi, menu, trình phát và video toàn màn hình. Back từ hai mép dùng cùng callback hệ thống, không bắt vuốt ngang toàn màn hình để tránh ảnh hưởng thanh tua và carousel. Bài thử web không thay thế kiểm tra cử chỉ hệ thống trên APK; cần dựng và cài APK khi được phép phát hành bản mới.

Các script `test-catalog.mjs`, `test-audius.mjs`, `test-native-features.mjs` và `test-widget-sync.mjs` dùng CDP của một bản debug. Chuẩn bị thư viện dữ liệu thử riêng theo phần đầu từng script; không chạy trên dữ liệu cá nhân. Có thể đặt `DMUSIC_TEST_DATA_DIR`, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9228` và `DMUSIC_CDP_URL=http://127.0.0.1:9228` khi chạy thử. Không bật cổng debug khi phân phối ứng dụng.

Các bài Android nằm trong [androidTest](../src-tauri/gen/android/app/src/androidTest/java/vn/dmusic/app/). Chạy trên thiết bị giả lập riêng: các bài này có thể nhập tệp thử, thay đổi hàng đợi và tạo AppWidgetHost. Bài livestream thực tế cần mạng; ảnh chụp cần được kiểm tra bằng mắt, vì thời gian video chạy không chứng minh khung hình được giải mã đúng. Cấu hình máy ảo dùng cho lượt kiểm tra được ghi trong bài thử.

## Dữ liệu và thông tin riêng

- SQLite lưu thư viện, lịch sử và tùy chọn theo thiết bị; metadata trực tuyến có bộ nhớ đệm.
- Windows lưu đường dẫn tệp do người dùng chọn. Android sao chép tệp được chọn vào vùng dữ liệu ứng dụng.
- Bản xuất JSON chuyển dữ liệu thư viện; không đóng gói tệp âm thanh, refresh token hoặc client secret.
- Giữ cấu hình OAuth, keystore Android, khóa ký updater và mật khẩu ở các tệp local/biến môi trường đã được bỏ qua trong Git.

## Đóng gói và phát hành

```powershell
pwsh -NoProfile -File scripts/build-android.ps1
pwsh -NoProfile -File scripts/build-windows.ps1
```

Sau khi kiểm tra bản cài và ghi chú thay đổi, `scripts/publish-release.ps1` đăng các gói và manifest lên `Ducnguyen141224/DMusic`. Script này ghi vào GitHub Releases; chỉ chạy khi thực sự muốn phát hành. Từ 0.4.8, cả Android và Windows dùng nguồn cập nhật trong repo DMusic.
