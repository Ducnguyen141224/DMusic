# DMusic

Mã nguồn 0.3.1 đang được kiểm tra, chưa đóng gói theo yêu cầu người dùng: widget kính Acrylic thu gọn trên Windows và trình phát YouTube chính thức riêng cho Android. Cách phát nhạc trên máy tính giữ nguyên. Android phát nền nhạc trên máy/Audius; YouTube dừng khi rời màn hình trình phát. Chưa xác nhận phát video thật trên Android bằng trình phát mới. Có đăng nhập Google lưu phiên theo thiết bị, nhập kênh đăng ký và trang chủ từ kênh theo dõi. Xem [cài đặt, cấu hình Google Cloud và dựng EXE/APK](./RELEASE.md). Các file phát hành hiện có trong `releases/` vẫn là 0.3.0.

DMusic ghép giao diện React với backend Rust trong Tauri 2. SQLite lưu thư viện và tùy chọn trên từng thiết bị. Giao diện dùng các component của Liquid Glass UI.

```powershell
npm install
npm run dev -- --port 1420 --strictPort
```

Mở [frontend DMusic](http://127.0.0.1:1420) để xem chế độ web có dữ liệu mẫu. Để chạy ứng dụng local có Rust và SQLite, đóng dev server nếu đang chiếm cổng 1420 rồi chạy:

```powershell
npm run tauri -- dev
```

Máy Windows có thể dùng Rust MSVC cùng Visual Studio C++ Build Tools theo [hướng dẫn Tauri](https://v2.tauri.app/start/prerequisites/). Nếu dùng LLVM MinGW với target `x86_64-pc-windows-gnullvm` như máy phát triển hiện tại, RustyPipe cần `libclang` để tạo binding. Trỏ `LIBCLANG_PATH` tới thư mục libclang và thêm `--target=x86_64-w64-windows-gnu -isystem <LLVM-MinGW>/include` vào `BINDGEN_EXTRA_CLANG_ARGS`. Chạy kiểm thử SQLite bằng `cargo test --manifest-path src-tauri/Cargo.toml --lib`.

Để chỉ kiểm tra bundle frontend:

```powershell
npm run build
npm run preview -- --port 1420 --strictPort
```

Chạy kiểm tra UI tự động bằng Chrome đã cài:

```powershell
npm run test:ui
npm run check:ui
```

Giữ dev server chạy ở port 1420 khi kiểm tra. `test:ui` kiểm tra tìm kiếm, yêu thích/playlist sau reload, hàng đợi, phát/pause/seek/âm lượng với WAV im lặng tự tạo, bàn phím, giảm hiệu ứng và responsive. `check:ui` chụp giao diện vào `.impeccable/review/`. Build kiểm tra TypeScript và bundle, không xác nhận tích hợp native.

Trong ứng dụng Tauri, mục **Nhạc trên thiết bị** mở file người dùng chọn. Windows lưu đường dẫn do hộp thoại chọn file trả về. Yêu thích, playlist, lịch sử nghe và thiết lập giao diện nằm trong `dmusic.sqlite3` thuộc thư mục dữ liệu DMusic. Bản sao lưu JSON giữ dữ liệu thư viện có thể chuyển máy. Các tệp âm thanh và đường dẫn cục bộ được xử lý riêng.

Mục **Nghe trực tiếp** ở Trang chủ và bộ lọc **Nghe trong DMusic** tìm nhạc công khai từ [Audius](https://docs.audius.co/api/). Rust kiểm tra quyền phát công khai tại lúc mở bài. Trình phát trong DMusic nhận luồng chính thức của Audius và hỗ trợ tạm dừng, tua, hàng đợi và lịch sử. DMusic không chèn quảng cáo vào luồng.

Tab **YouTube Music** dùng RustyPipe để lấy metadata; nguồn phát trực tuyến phụ thuộc khả năng truy cập của nhà cung cấp. Danh mục Audius và YouTube Music độc lập. Bản native tìm dữ liệu thật cho các bộ sưu tập theo chủ đề; bản xem trước web vẫn có dữ liệu mẫu. Xem [RustyPipe](https://github.com/TeamPiped/rustypipe) và [mã tìm kiếm ytmusicapi](https://github.com/sigma67/ytmusicapi/blob/main/ytmusicapi/mixins/search.py) để đối chiếu cách lấy và phân nhóm metadata.

### Kiểm tra backend qua giao diện Windows

Chạy bản dev với thư mục dữ liệu thử nghiệm mới bằng `DMUSIC_TEST_DATA_DIR` và cổng WebView2 nội bộ bằng `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9228`. Đặt `DMUSIC_CDP_URL=http://127.0.0.1:9228` trong phiên chạy kiểm thử.

- `node scripts/test-catalog.mjs` gọi YouTube Music thật qua Rust, kiểm tra bốn bộ lọc, tải thêm, chi tiết, yêu thích và playlist.
- `node scripts/test-audius.mjs` tìm và phát bài công khai từ Audius ngay trong WebView, kiểm tra tín hiệu âm thanh, tua, tiếp tục phát, lịch sử và bản sao lưu bài yêu thích.
- Mở lại bản dev với cùng thư mục dữ liệu và `DMUSIC_TEST_CATALOG_OFFLINE=1`, rồi chạy `node scripts/test-catalog.mjs --offline`. Bản dev mô phỏng provider mất kết nối để kiểm tra cache SQLite, nút thử lại và dữ liệu thư viện sau khi mở lại app.

Lỗi nguồn giả lập chỉ có trong bản debug desktop khi dùng thư mục dữ liệu thử nghiệm. Bỏ các biến thử nghiệm khi mở DMusic để sử dụng thư viện thường ngày.

Tài liệu: [sản phẩm](./PRODUCT.md), [kiến trúc mục tiêu](./ARCHITECTURE.md), [thiết kế](./DESIGN.md), [trạng thái UI](./UI_DESIGN.md).

Nguồn và giấy phép: [Liquid Glass UI](https://liquidglass.onemorethink.dev/), [upstream](https://github.com/bilalgursen/liquid-glass), [MIT notice giữ trong source](./src/components/liquid-glass/LICENSE), [Unsplash](https://unsplash.com/), [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro), [Lucide](https://lucide.dev/).
