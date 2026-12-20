<p align="center">
  <img src="public/dmusic-icon.png" width="112" height="112" alt="Biểu tượng DMusic">
</p>

<h1 align="center">DMusic</h1>

<p align="center">
  <strong>Không gian nghe nhạc và xem video trên Windows &amp; Android</strong><br>
  Tìm bài hát, tạo playlist, xem YouTube và điều khiển nhạc từ widget trong giao diện Liquid Glass.
</p>

<p align="center">
  <img src="docs/assets/badges/rust.svg" alt="Backend Rust">
  <img src="docs/assets/badges/tauri.svg" alt="Tauri 2">
  <img src="docs/assets/badges/react.svg" alt="React 19 và TypeScript">
  <img src="docs/assets/badges/sqlite.svg" alt="SQLite cục bộ">
</p>

<p align="center">
  <a href="https://github.com/Ducnguyen141224/DMusic/releases/download/v0.4.8/DMusic_0.4.8_x64-setup.exe"><img src="docs/assets/badges/download-windows.svg" alt="Tải DMusic 0.4.8 cho Windows x64"></a>
  <a href="https://github.com/Ducnguyen141224/DMusic/releases/download/v0.4.8/DMusic_0.4.8_universal.apk"><img src="docs/assets/badges/download-android.svg" alt="Tải APK DMusic 0.4.8 cho Android"></a>
</p>

<p align="center">Windows x64 · Android 7.0 trở lên · APK universal ARM64 / x86_64</p>

<p align="center">
  <a href="https://github.com/Ducnguyen141224/DMusic/releases/latest">Trang phát hành</a> ·
  <a href="#tính-năng">Tính năng</a> ·
  <a href="#rust-mang-lại-điều-gì-cho-dmusic">Vì sao dùng Rust?</a> ·
  <a href="#khởi-động-nhanh">Khởi động nhanh</a> ·
  <a href="#tài-liệu">Tài liệu</a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/windows-home.png" width="100%" alt="Trang chủ DMusic trên Windows với đề xuất nhạc, hàng đợi và điều khiển nhanh">
</p>
<p align="center"><sub>Giao diện Windows: thư viện, trình phát và hàng đợi trong cùng một cửa sổ.</sub></p>

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/assets/screenshots/android-home.png" width="100%" alt="Trang chủ DMusic trên Android"><br><strong>Trang chủ Android</strong></td>
    <td width="33%" align="center"><img src="docs/assets/screenshots/android-player.png" width="100%" alt="Trình phát toàn màn hình trên Android"><br><strong>Trình phát nhạc</strong></td>
    <td width="33%" align="center"><img src="docs/assets/screenshots/android-widgets.png" width="100%" alt="Trang Widget Liquid Glass trên Android"><br><strong>Widget Studio</strong></td>
  </tr>
</table>
<p align="center"><sub>Ảnh chụp ứng dụng Windows và máy ảo Android Pixel 7. Bìa nhạc, tên bài và danh mục đến từ các nguồn nội dung tương ứng.</sub></p>

## Tính năng

| | Bạn có thể làm gì? |
| --- | --- |
| **Nghe nhạc trong DMusic** | Mở tệp âm thanh trên thiết bị; tìm và phát nguồn trực tuyến được hỗ trợ từ Audius, YouTube Music. DMusic không chèn quảng cáo của ứng dụng. |
| **Trang chủ dành cho bạn** | Chọn nhanh bài hát, bật Mix, nghe lại gần đây và khám phá đề xuất theo lịch sử nghe. Radio bổ sung các bài liên quan vào hàng đợi. |
| **YouTube & livestream** | Tìm video, xem trong app, chọn chất lượng, phụ đề khi có, xem toàn màn hình; tua trong phạm vi livestream cho phép và quay về thời điểm trực tiếp. |
| **Thư viện cá nhân** | Lưu yêu thích, tạo và sắp xếp playlist, quản lý hàng đợi, phát ngẫu nhiên hoặc lặp lại. Dữ liệu thư viện được lưu bằng SQLite trên từng thiết bị. |
| **Widget Windows & Android** | Ghim widget ra desktop hoặc màn hình chính, xem bài đang chọn, phát/tạm dừng, chuyển bài và chọn nhanh bài hát. Trang Widget Studio cho phép xem trước và tùy chỉnh giao diện. |
| **Âm thanh & hẹn giờ** | Điều chỉnh bass, mid, treble bằng EQ và preset; hẹn giờ dừng nhạc. Android dùng Media3 cho phát nhạc native, thông báo điều khiển và phát nền với nguồn hỗ trợ. |
| **Lời bài hát & giao diện** | Hiển thị lời bài hát khi tìm được nguồn; đổi màu không gian nghe nhạc, hiệu ứng kính và chế độ giảm hiệu ứng. |
| **Google & sao lưu** | Đăng nhập Google để nhập kênh đăng ký YouTube. Xuất/nhập thư viện JSON để chuyển dữ liệu; các tệp nhạc cục bộ được chuyển riêng. |
| **Cập nhật trong ứng dụng** | Kiểm tra phiên bản từ GitHub Releases; tải APK trên Android hoặc cập nhật và khởi động lại trên Windows. |

Nội dung trực tuyến phụ thuộc nhà cung cấp, kết nối mạng, vùng và yêu cầu đăng nhập. Không phải mọi bài hát hoặc video đều có nguồn phát khả dụng. Thư viện lưu cục bộ không đồng nghĩa với việc tự tải nhạc/video để nghe offline.

<details>
<summary><strong>Xem thêm Widget Studio và widget desktop</strong></summary>

<p align="center"><img src="docs/assets/screenshots/windows-widget-studio.png" width="100%" alt="Widget Studio trên Windows với các kiểu đĩa nhạc và trình phát"></p>
<p align="center"><img src="docs/assets/screenshots/windows-desktop-widget.png" width="436" alt="Cửa sổ widget Windows độc lập với ảnh bìa, tiến độ và các bài chọn nhanh"></p>
<p align="center"><sub>Widget Windows là cửa sổ riêng, tiếp tục điều khiển nhạc khi cửa sổ chính được ẩn xuống khay hệ thống.</sub></p>

</details>

## Rust mang lại điều gì cho DMusic?

Rust đảm nhiệm phần xử lý phía sau giao diện, còn React và TypeScript tổ chức trải nghiệm người dùng. Tauri 2 kết nối hai phần bằng lệnh native; Android bổ sung Kotlin và Media3 cho các chức năng hệ thống và phát nhạc.

| Điểm nổi bật | Cách DMusic sử dụng |
| --- | --- |
| **Biên dịch thành mã native** | Backend Rust chạy trực tiếp trên Windows và Android. [Tauri dùng WebView của hệ điều hành](https://v2.tauri.app/concept/architecture/) để hiển thị giao diện và kết nối với phần xử lý native. |
| **An toàn bộ nhớ và kiểu dữ liệu** | Cơ chế [ownership](https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html), borrowing và hệ thống kiểu của Rust hỗ trợ kiểm soát vòng đời dữ liệu; `Result` giúp biểu diễn và xử lý lỗi ở các lớp lưu trữ, nguồn nội dung và cập nhật. |
| **Xử lý mạng bất đồng bộ** | Tokio và Reqwest thực hiện yêu cầu mạng, truy vấn danh mục và truyền dữ liệu theo luồng. Bộ nhớ đệm metadata giúp tái sử dụng kết quả đã lấy. |
| **Thư viện ngay trên thiết bị** | Rust làm việc với SQLite qua `rusqlite` để lưu playlist, yêu thích, lịch sử và tùy chọn; không cần vận hành máy chủ cơ sở dữ liệu riêng. |
| **Một lõi xử lý dùng chung** | Các module danh mục, dữ liệu thư viện, nguồn phát và cập nhật được chia sẻ giữa hai nền tảng; phần giao tiếp hệ điều hành nằm ở các module/plugin riêng. |

Có thể xem trực tiếp phần [lưu trữ SQLite](src-tauri/src/store.rs), [danh mục và cache](src-tauri/src/catalog.rs), [xử lý luồng phát](src-tauri/src/stream.rs) và [cập nhật ứng dụng](src-tauri/src/updater.rs).

## Khởi động nhanh

### Cài ứng dụng

1. Mở [DMusic Releases](https://github.com/Ducnguyen141224/DMusic/releases/latest).
2. **Windows:** tải `DMusic_0.4.8_x64-setup.exe`, chạy bộ cài rồi mở DMusic.
3. **Android:** tải `DMusic_0.4.8_universal.apk`, mở trên điện thoại và xác nhận cài đặt. Hệ thống có thể yêu cầu cho phép ứng dụng đang mở APK cài từ nguồn này.

Từ **0.4.8**, nguồn tự cập nhật nằm ngay trong repo này. Nếu đang dùng bản cũ còn trỏ tới kho `dmusic-releases` đã không còn truy cập được, hãy cài bản mới từ trang Releases một lần. Bộ cài tiếp tục dùng khóa ký hiện có; không cần gỡ ứng dụng để cập nhật.

### Chạy từ mã nguồn

Cần **Node.js, Rust** và [các thành phần phát triển Tauri](https://v2.tauri.app/start/prerequisites/). Để dựng APK cần thêm Android Studio, Android SDK/NDK và JDK.

```powershell
git clone https://github.com/Ducnguyen141224/DMusic.git
cd DMusic
npm ci
npm run tauri -- dev
```

Chỉ xem thử giao diện web với dữ liệu minh họa:

```powershell
npm run dev
```

Bản xem trước web không thay thế ứng dụng native: SQLite, widget hệ thống, trình chọn tệp và cập nhật cần chạy qua Tauri. Xem [hướng dẫn phát triển](docs/DEVELOPMENT.md) và [đóng gói bản phát hành](RELEASE.md) để thiết lập đầy đủ.

## Cấu trúc dự án

| Thư mục | Nội dung |
| --- | --- |
| [src/](src/) | Giao diện React/TypeScript, trình phát, trang YouTube và Widget Studio. |
| [src-tauri/src/](src-tauri/src/) | Backend Rust: danh mục, SQLite, nguồn phát, Google và cập nhật. |
| [src-tauri/gen/android/](src-tauri/gen/android/) | Ứng dụng Android, Kotlin plugin, Media3, widget và kiểm thử thiết bị. |
| [scripts/](scripts/) | Build Windows/Android, phát hành và các bài kiểm tra tích hợp. |
| [docs/](docs/) | Ảnh giao diện và hướng dẫn phát triển. |

## Tài liệu

- [Cài đặt, Google Cloud và đóng gói](RELEASE.md) · [Phát triển và kiểm thử](docs/DEVELOPMENT.md)
- [Widget: chức năng và hướng phát triển trong mã nguồn](docs/WIDGET_ROADMAP.md)
- [Sản phẩm](PRODUCT.md) · [Kiến trúc mục tiêu](ARCHITECTURE.md) · [Thiết kế](DESIGN.md) · [Ghi chú UI](UI_DESIGN.md)
- [Các phiên bản phát hành](https://github.com/Ducnguyen141224/DMusic/releases)

Một số tài liệu thiết kế mô tả định hướng hoặc trạng thái ở thời điểm viết; tính năng hiện có nên đối chiếu mã nguồn và ghi chú từng bản phát hành.

## Nguồn và ghi nhận

Giao diện sử dụng [Liquid Glass UI](https://liquidglass.onemorethink.dev/) và giữ [MIT notice của thành phần upstream](src/components/liquid-glass/LICENSE). Các thư viện và nguồn nội dung gồm [RustyPipe](https://github.com/TeamPiped/rustypipe), [Audius](https://docs.audius.co/api/), [Lucide](https://lucide.dev/), [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro) và [Unsplash](https://unsplash.com/). Nhạc, video, ảnh bìa và thương hiệu thuộc các chủ sở hữu tương ứng.

<p align="center"><sub>DMusic · Rust + Tauri · Windows &amp; Android</sub></p>
