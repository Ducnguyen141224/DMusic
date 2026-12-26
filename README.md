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
  <a href="https://github.com/Ducnguyen141224/DMusic/releases/download/v0.7.0/DMusic_0.7.0_x64-setup.exe"><img src="docs/assets/badges/download-windows.svg" alt="Tải DMusic 0.7.0 cho Windows x64"></a>
  <a href="https://github.com/Ducnguyen141224/DMusic/releases/download/v0.7.0/DMusic_0.7.0_universal.apk"><img src="docs/assets/badges/download-android.svg" alt="Tải APK DMusic 0.7.0 cho Android"></a>
</p>

<p align="center">Windows x64 · Android 7.0 trở lên · APK split ARM64 / x86_64 &amp; universal</p>

<p align="center">
  <a href="https://github.com/Ducnguyen141224/DMusic/releases/latest">Trang phát hành</a> ·
  <a href="#tính-năng">Tính năng</a> ·
  <a href="#nhanh-gọn-với-rust">Nhanh, gọn với Rust</a> ·
  <a href="#khởi-động-nhanh">Khởi động nhanh</a> ·
  <a href="#tài-liệu">Tài liệu</a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/windows-home.png" width="100%" alt="Trang chủ DMusic v0.7.0 trên Windows với Mix của bạn, hàng đợi và điều khiển nhanh">
</p>
<p align="center"><sub>Giao diện Windows v0.7.0: thư viện, trình phát, Mix của bạn và hàng đợi trong cùng một cửa sổ.</sub></p>

<table>
  <tr>
    <td width="25%" align="center"><img src="docs/assets/screenshots/android-home.png" width="100%" alt="Trang chủ DMusic v0.7.0 trên Android"><br><strong>Trang chủ Android</strong></td>
    <td width="25%" align="center"><img src="docs/assets/screenshots/android-player.png" width="100%" alt="Trình phát toàn màn hình v0.7.0 trên Android"><br><strong>Trình phát nhạc</strong></td>
    <td width="25%" align="center"><img src="docs/assets/screenshots/android-youtube.png" width="100%" alt="Tab YouTube đa tab v0.7.0 trên Android"><br><strong>YouTube đa tab</strong></td>
    <td width="25%" align="center"><img src="docs/assets/screenshots/android-widgets.png" width="100%" alt="Trang Widget Liquid Glass v0.7.0 trên Android"><br><strong>Widget Studio</strong></td>
  </tr>
</table>
<p align="center"><sub>Ảnh chụp bản phát hành v0.7.0 trên Windows và máy ảo Android Pixel 7. Bìa nhạc, tên bài và danh mục đến từ các nguồn nội dung tương ứng.</sub></p>

## Tính năng

| | Bạn có thể làm gì? |
| --- | --- |
| **Nghe nhạc & chuyển bài SoundCloud** | Mở tệp âm thanh trên thiết bị; tìm và phát nguồn trực tuyến từ YouTube Music, Audius và SoundCloud (hỗ trợ dán link bài hát/playlist). Bộ chuyển bài SoundCloud chuẩn hóa tên bài gốc (bỏ dấu tiếng Việt, xử lý `Nghệ sĩ - Tên bài`, lọc biến thể remix / speed up / slowed + reverb / lofi / vinahouse / cover / năm), chống trùng khác người đăng ở cả backend lẫn hàng đợi và tự mở rộng 2 chặng trên SoundCloud. DMusic không chèn quảng cáo của ứng dụng. |
| **Trang chủ & Mix của bạn** | Bấm **Phát Mix của bạn** để dựng ngay hàng đợi Mix 15–24 bài xen kẽ bài quen thuộc và đề xuất mới (hỗ trợ cả YouTube Music, SoundCloud và Audius), đa dạng hóa nghệ sĩ và nối tiếp Auto Radio cuối danh sách. Bảng xếp hạng và Mix động ở mục Khám phá lấy trực tiếp từ SQLite cache. |
| **YouTube & livestream** | Giao diện YouTube đa tab kiểu StreamTube mang phong cách Liquid Glass, chia 3 mục gọn **Trang chủ · Kênh đăng ký · Lịch sử**. Kết nối bằng **YouTube TV (device code tại `youtube.com/activate`)** để đồng bộ feed cá nhân, kênh đăng ký, lịch sử, ảnh đại diện, bình luận, storyboard, Live Chat, Return YouTube Dislike, DeArrow và SponsorBlock (11 danh mục). Sửa lỗi dừng/không tua được video VOD quanh `1:47` bằng `IOS` + `params="2AMB"`, deep-range probe chống URL bị giới hạn 1 MB, lấy `visitorData` qua `/visitor_id`, tự phục hồi VOD/Live và nâng cấp ổn định ExoPlayer Media3 trên Android kèm mini-player native `PopupWindow`. |
| **Thư viện cá nhân** | Lưu yêu thích, tạo và sắp xếp playlist, quản lý hàng đợi (ảo hóa mượt hàng nghìn bài), phát ngẫu nhiên hoặc lặp lại. Dữ liệu thư viện lưu bằng SQLite trên từng thiết bị. |
| **Widget Windows & Android** | Ghim widget ra desktop hoặc màn hình chính, xem bài đang chọn, phát/tạm dừng, chuyển bài và chọn nhanh bài hát. Trang Widget Studio cho phép xem trước và tùy chỉnh giao diện. |
| **Âm thanh & hẹn giờ** | Điều chỉnh bass, mid, treble bằng EQ và preset; hẹn giờ dừng nhạc (có hàng rào `sleepEpoch` chống tự phát lại). Android dùng Media3 cho phát nhạc native, thông báo điều khiển và phát nền với nguồn hỗ trợ. |
| **Lời bài hát & giao diện** | Hiển thị lời bài hát đồng bộ khi tìm được nguồn; đổi màu không gian nghe nhạc, hiệu ứng kính Liquid Glass và chế độ giảm hiệu ứng. |
| **YouTube TV & sao lưu** | Kết nối YouTube TV bằng mã thiết bị (`youtube.com/activate`); token lưu trong vùng bảo mật hệ điều hành. Xuất/nhập thư viện JSON nguyên tử (tối đa 16 MiB, không chứa token hay đường dẫn nhạc cục bộ). |
| **Cập nhật trong ứng dụng** | Kiểm tra phiên bản từ GitHub Releases; tải APK trên Android (tái sử dụng APK đã khớp SHA-256) hoặc cập nhật và khởi động lại trên Windows. Hỗ trợ so sánh SemVer 2.0 prerelease đầy đủ. |

**Điều hướng Android:** vuốt Back từ mép trái hoặc phải để đóng menu, màn hình phát hoặc quay lại trang trước. Ở Trang chủ, Back giữ ứng dụng mở. Android phát hành đồng thời APK split (`arm64-v8a`, `x86_64`) cho bộ cập nhật mới và APK `universal` cho các thiết bị/bộ cập nhật cũ.

Nội dung trực tuyến phụ thuộc nhà cung cấp, kết nối mạng, vùng và yêu cầu đăng nhập. Không phải mọi bài hát hoặc video đều có nguồn phát khả dụng. Thư viện lưu cục bộ không đồng nghĩa với việc tự tải nhạc/video để nghe offline.

<details>
<summary><strong>Xem thêm Widget Studio và widget desktop</strong></summary>

<p align="center"><img src="docs/assets/screenshots/windows-widget-studio.png" width="100%" alt="Widget Studio trên Windows v0.7.0 với các kiểu đĩa nhạc và trình phát"></p>
<p align="center"><img src="docs/assets/screenshots/windows-desktop-widget.png" width="436" alt="Cửa sổ widget Windows độc lập với ảnh bìa, tiến độ và các bài chọn nhanh"></p>
<p align="center"><sub>Widget Windows là cửa sổ riêng, tiếp tục điều khiển nhạc khi cửa sổ chính được ẩn xuống khay hệ thống.</sub></p>

</details>

## Nhanh, gọn với Rust

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/assets/icons/speed.svg" width="36" height="36" alt="Tốc độ"><br><strong>Xử lý native</strong><br><sub>Lõi Rust biên dịch thành mã máy. Tác vụ mạng chạy bất đồng bộ; cache tái sử dụng kết quả thay vì tải lại mỗi lần.</sub></td>
    <td width="33%" align="center"><img src="docs/assets/icons/memory.svg" width="36" height="36" alt="Bộ nhớ"><br><strong>Chủ động bộ nhớ</strong><br><sub>Ownership quản lý vòng đời dữ liệu trong mã Rust, giải phóng khi hết phạm vi sử dụng và hỗ trợ ngăn lỗi truy cập bộ nhớ ngay khi biên dịch.</sub></td>
    <td width="33%" align="center"><img src="docs/assets/icons/package.svg" width="36" height="36" alt="Dung lượng"><br><strong>Bộ cài Windows ~10,0 MB</strong><br><sub>Tauri dùng WebView của hệ điều hành. Bản Windows x64 0.7.0 khoảng 10,0 MB (9,53 MiB); APK Android split ~42,7 MB mỗi kiến trúc (universal ~80,1 MB gồm ARM64 và x86_64).</sub></td>
  </tr>
</table>

Rust đảm nhiệm xử lý dữ liệu, cache và thư viện SQLite; React hiển thị giao diện, Android dùng thêm Kotlin và Media3 để phát nhạc/video native. Tìm hiểu [kiến trúc Tauri](https://v2.tauri.app/concept/architecture/), [ownership của Rust](https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html) hoặc xem [phần cache trong DMusic](src-tauri/src/catalog.rs).

<sub>Dung lượng tính theo bộ cài phát hành 0.7.0 (MB thập phân), không phải lượng RAM sử dụng. RAM và tốc độ thực tế còn phụ thuộc WebView, hiệu ứng kính, nội dung phát và thiết bị; dự án chưa công bố benchmark so sánh RAM/CPU.</sub>

## Khởi động nhanh

### Cài ứng dụng

1. Mở [DMusic Releases](https://github.com/Ducnguyen141224/DMusic/releases/latest).
2. **Windows:** tải `DMusic_0.7.0_x64-setup.exe`, chạy bộ cài rồi mở DMusic.
3. **Android:** tải `DMusic_0.7.0_universal.apk` (hoặc bản split `arm64-v8a` / `x86_64` phù hợp thiết bị), mở trên điện thoại và xác nhận cài đặt. Hệ thống có thể yêu cầu cho phép ứng dụng đang mở APK cài từ nguồn này.

Từ **0.4.8**, nguồn tự cập nhật nằm ngay trong repo này. Bộ cài tiếp tục dùng khóa ký hiện có; không cần gỡ ứng dụng để cập nhật.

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
| [src/](src/) | Giao diện React/TypeScript, trình phát, YouTube đa tab, SoundCloud và Widget Studio. |
| [src-tauri/src/](src-tauri/src/) | Backend Rust: danh mục, SQLite, đề xuất Mix/Radio, nguồn phát, YouTube TV và cập nhật. |
| [src-tauri/gen/android/](src-tauri/gen/android/) | Ứng dụng Android, Kotlin plugin, Media3, mini-player native, widget và kiểm thử thiết bị. |
| [scripts/](scripts/) | Build Windows/Android, kiểm định phát hành và các bài kiểm tra hồi quy/tích hợp. |
| [docs/](docs/) | Ảnh giao diện và hướng dẫn phát triển. |

## Tài liệu

- [Cài đặt, YouTube TV và đóng gói](RELEASE.md) · [Phát triển và kiểm thử](docs/DEVELOPMENT.md)
- [Widget: chức năng và hướng phát triển trong mã nguồn](docs/WIDGET_ROADMAP.md)
- [Sản phẩm](PRODUCT.md) · [Kiến trúc mục tiêu](ARCHITECTURE.md) · [Thiết kế](DESIGN.md) · [Ghi chú UI](UI_DESIGN.md)
- [Các phiên bản phát hành](https://github.com/Ducnguyen141224/DMusic/releases)

Một số tài liệu thiết kế mô tả định hướng hoặc trạng thái ở thời điểm viết; tính năng hiện có nên đối chiếu mã nguồn và ghi chú từng bản phát hành.

## Nguồn và ghi nhận

Giao diện sử dụng [Liquid Glass UI](https://liquidglass.onemorethink.dev/) và giữ [MIT notice của thành phần upstream](src/components/liquid-glass/LICENSE). Các thư viện và nguồn nội dung gồm [RustyPipe](https://github.com/TeamPiped/rustypipe), [Audius](https://docs.audius.co/api/), [SoundCloud](https://soundcloud.com/), [Lucide](https://lucide.dev/), [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro) và [Unsplash](https://unsplash.com/). Nhạc, video, ảnh bìa và thương hiệu thuộc các chủ sở hữu tương ứng.

<p align="center"><sub>DMusic · Rust + Tauri · Windows &amp; Android</sub></p>
