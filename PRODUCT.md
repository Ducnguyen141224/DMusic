# PRODUCT.md — DMusic

> **Loại tài liệu:** Product Requirements Document (PRD)  
> **Phiên bản:** 1.1 — 19/12/2026 (Spotify-inspired Liquid Glass UI)  
> **Trạng thái:** Luồng local và YouTube Music đã kiểm tra trên bản phát triển Windows chạy Tauri, Rust và SQLite. Android và các gói cài còn chờ kiểm tra.  
> **Phạm vi:** Android APK + Windows EXE; sử dụng cá nhân / chia sẻ bản cài với người quen.

## 1. Tóm tắt sản phẩm

**DMusic** là ứng dụng quản lý và nghe nhạc đa nền tảng với giao diện hiện đại, hoạt động theo mô hình **local-first**. Người dùng tải APK trên Android hoặc trình cài đặt EXE trên Windows và sử dụng mà **không cần máy chủ do nhà phát triển vận hành**. Mỗi thiết bị có SQLite riêng cho playlist, yêu thích, lịch sử, tùy chọn và cache metadata.

Ứng dụng tìm kiếm và hiển thị nhạc bằng kiến trúc **music provider**. Audius cung cấp nhạc phát công khai trong DMusic, bên cạnh tệp nhạc cá nhân. Tab YouTube Music dùng RustyPipe/InnerTube để tìm metadata và mở bài trên dịch vụ gốc. Bộ phát tách khỏi nguồn dữ liệu để cập nhật từng provider độc lập.

**Định nghĩa quan trọng về “không quảng cáo”:** DMusic **không chèn quảng cáo của chính ứng dụng**. Ứng dụng có thể phát không quảng cáo các tệp âm thanh cá nhân hoặc nguồn có cấp phép phù hợp. **Không cam kết** loại bỏ quảng cáo hoặc phát nền từ YouTube/Spotify bằng các API không chính thức; những hành vi đó có thể vi phạm điều khoản nhà cung cấp, thiếu ổn định hoặc không được cấp phép. Không dùng cơ chế phá DRM, đánh cắp phiên đăng nhập hay vô hiệu hóa cơ chế quảng cáo.

## 2. Bối cảnh và vấn đề

Người dùng muốn:

1. Có một trải nghiệm giống app streaming hiện đại trên **Android và Windows**, không phải dùng nhiều ứng dụng.
2. Tìm bài hát, album, nghệ sĩ, playlist thuận tiện; ưu tiên phạm vi tìm kiếm rộng.
3. Tự quản lý playlist, bài yêu thích, lịch sử mà không tạo tài khoản DMusic.
4. Cài app trên nhiều máy mà không phụ thuộc VPS/backend tự host.
5. Nghe nhạc cá nhân offline và không có quảng cáo do DMusic chèn.

Giới hạn thực tế:

- SQLite chỉ lưu **dữ liệu ứng dụng**, không cung cấp kho nhạc hay tự biến ID bài hát thành stream.
- API không chính thức có thể thay đổi hoặc bị ngừng phục vụ bất cứ lúc nào.
- Nguồn phát có thể yêu cầu player chính thức, giấy phép, tài khoản trả phí hoặc quyền khác; không bảo đảm phát được mọi kết quả tìm kiếm.
- Android và Windows cần tích hợp phần phát media khác nhau, dù dùng chung phần lớn giao diện và logic.

## 3. Mục tiêu, phi mục tiêu và nguyên tắc

### 3.1. Mục tiêu v1

- Một codebase **Tauri 2 + React + TypeScript + Rust** build ra APK và Windows installer EXE.
- Hoạt động **không có backend trung gian do dự án quản lý**; các request Internet được phát từ ứng dụng đến nguồn dữ liệu.
- SQLite lưu trữ vĩnh viễn playlist, yêu thích, lịch sử và cấu hình trên từng máy.
- Tìm kiếm bài hát/album/nghệ sĩ, xem chi tiết và playlist; định dạng thống nhất dù nhiều nguồn dữ liệu.
- Bộ phát hỗ trợ các nguồn được quyền phát; trường hợp YouTube sử dụng trình phát chính thức/đường mở ứng dụng gốc khi cần.
- UI responsive: sidebar trên Windows; navigation dưới trên Android; mini-player.
- Export/import JSON để chuyển thư viện giữa hai máy mà không cần cloud.
- Có thông báo lỗi dễ hiểu, trạng thái offline và phương án dự phòng khi provider không hoạt động.

### 3.2. Phi mục tiêu v1

- Không xây máy chủ streaming, proxy phát nhạc, CDN, hệ thống tài khoản, đăng nhập bằng số điện thoại.
- Không triển khai đồng bộ thời gian thực giữa Android/Windows.
- Không phát hành iOS/macOS/Linux trong v1.
- Không quảng bá rằng app có thể phát toàn bộ Spotify Premium hay mọi nhạc YouTube không quảng cáo.
- Không thu thập dữ liệu cá nhân về máy chủ của nhóm phát triển.
- Không tự động tải/copy nội dung bản quyền để lưu offline nếu chưa được phép.

### 3.3. Nguyên tắc thiết kế

**Local-first · Offline-tolerant · Provider-agnostic · Privacy-friendly · Graceful degradation.**

## 4. Người dùng mục tiêu

| Nhóm | Nhu cầu | Thiết bị |
|---|---|---|
| Người dùng cá nhân | Tìm nhạc nhanh, nghe, tạo playlist | Android |
| Người dùng desktop | Tìm kiếm bằng bàn phím, phát nhạc khi làm việc | Windows 10/11 |
| Người dùng nhiều thiết bị | Xuất/nhập danh sách nhạc | Android + Windows |

Không yêu cầu tài khoản DMusic. Chức năng liên kết dịch vụ bên thứ ba, nếu được bổ sung, tuân thủ OAuth/chính sách riêng.

## 5. Phạm vi chức năng và ưu tiên

**P0 = phải có trước bản dùng thử; P1 = bản ổn định; P2 = nâng cấp.**

| ID | Chức năng | Mức | Tiêu chí nghiệm thu |
|---|---|---|---|
| F01 | Giao diện Home/Search/Library/Player | P0 | Chạy trên Android & Windows, layout thích ứng |
| F02 | Tìm bài hát qua provider dữ liệu | P0 | Có loading, empty, lỗi, phân trang khi được hỗ trợ |
| F03 | Kết quả nhạc chuẩn hóa | P0 | Hiện tên, nghệ sĩ, bìa, thời lượng, nguồn, ID |
| F04 | Trang chi tiết bài hát/album/nghệ sĩ | P1 | Có thể vào từ kết quả tìm kiếm |
| F05 | Phát nhạc qua playback adapter hợp lệ | P0 | Play/pause, seek nếu nguồn hỗ trợ, lỗi rõ ràng |
| F06 | Hàng đợi phát | P1 | Next/previous, thêm/xóa mục, lưu tạm trạng thái |
| F07 | Favorite và Library | P0 | Dữ liệu tồn tại sau khởi động lại |
| F08 | Playlist cá nhân | P0 | Tạo, sửa, xóa, thêm/bớt/sắp thứ tự bài |
| F09 | Lịch sử nghe | P1 | Không ghi trùng vô hạn; có xóa lịch sử |
| F10 | Tìm kiếm nhanh + cache metadata | P1 | Có TTL, làm mới dữ liệu khi cần |
| F11 | Export/import backup | P1 | Khôi phục playlist/favorite giữa hai máy |
| F12 | Nhạc cá nhân từ file được cấp phép | P1 | Hỗ trợ phát offline, không có quảng cáo của app |
| F13 | Hỗ trợ phím media, MediaSession | P1 | Test riêng Windows và Android |
| F14 | Chế độ tối/sáng | P1 | Lưu tùy chọn vào SQLite |
| F15 | Spotify integration | P2 | Tách module; chỉ khi có phương án tuân thủ điều khoản |
| F16 | Lời bài hát, radio, gợi ý | P2 | Chỉ với nguồn cho phép và có attribution cần thiết |

### 5.1. Quy tắc nguồn dữ liệu và phát nhạc

- **Metadata provider**: trả về thông tin bài hát, nghệ sĩ, album, playlist, thumbnails, ID.
- **Playback provider**: xác định **cách phát được hỗ trợ** cho một mục nhạc, có thể là nguồn tệp riêng được cấp phép, player chính thức, hoặc yêu cầu mở nhà cung cấp.
- `searchable` **không đồng nghĩa** với `playable`; mọi bản ghi phải có trạng thái khả năng phát.
- Provider thử nghiệm không chính thức phải có công tắc tắt/bật, timeout, rate limit và fallback. Không yêu cầu user nhập cookie/session nhạy cảm để vượt hạn chế.
- Không đưa secrets, khóa API private, token người dùng vào code chia sẻ hoặc log.
- Không dùng kết quả truy xuất API không chính thức như bằng chứng được nhà cung cấp cho phép tái phân phối/phát lại.

## 6. User journey chính

### 6.1. Khởi chạy lần đầu

1. Người dùng cài APK/EXE và mở ứng dụng.
2. App tạo SQLite và chạy migration; không yêu cầu đăng ký tài khoản.
3. App hiển thị Home và giải thích ngắn về nguồn nhạc/giới hạn phát.
4. Người dùng chọn ngôn ngữ, theme và quyền truy cập tệp (chỉ khi cần nhạc cục bộ).

### 6.2. Tìm kiếm → phát

1. Nhập tên bài hát hoặc nghệ sĩ.
2. `MusicService` hỏi provider dữ liệu qua Rust command.
3. App hiển thị kết quả có tên nguồn và trạng thái phát.
4. Nhấn một bài → app xác định playback adapter phù hợp.
5. Nếu phát được: chuyển sang player, cập nhật queue, ghi history khi đạt ngưỡng nghe.
6. Nếu không được: hiển thị lý do và tùy chọn mở trong ứng dụng/trang chính thức.

### 6.3. Lưu playlist

1. Nhấn nút yêu thích hoặc Add to Playlist.
2. Lưu **snapshot metadata** và `provider + source_id` vào SQLite.
3. Sau khi đóng/mở app, bài hát vẫn hiện trong Library dù nguồn trực tuyến đang không khả dụng.
4. Khi cần phát, app kiểm tra lại khả năng phát của nguồn; không lưu URL stream tạm thành dữ liệu vĩnh viễn.

### 6.4. Chuyển thiết bị

1. Máy A tạo `dmusic-backup-v1.json`.
2. Người dùng gửi file sang máy B.
3. Máy B kiểm tra schema/version, hiển thị preview, cho chọn merge hoặc replace.
4. Import trong transaction; báo số mục đã thêm/bỏ qua/lỗi.

## 7. Giao diện và trải nghiệm — Spotify-inspired Liquid Glass

**Định hướng thị giác:** giữ cấu trúc khám phá nhạc quen thuộc (sidebar, danh sách album, mini-player, queue) nhưng **không sao chép logo, artwork, icon thương hiệu hoặc toàn bộ bố cục pixel-perfect của Spotify**. Theo yêu cầu cập nhật, DMusic dùng kính mờ làm chất liệu chính trên nền đen–đỏ burgundy; ánh sáng và hình nền xuyên qua các panel thay cho các mảng nền đặc thông thường.

**Thư viện UI chính:** Liquid Glass UI (https://liquidglass.onemorethink.dev), React 19 / Tailwind v4, hiệu ứng WebGL2, giấy phép MIT. Dùng `GlassCard` thật cho sidebar, vùng nội dung, bảng đang chọn/hàng đợi và player; nội dung bên trong cuộn độc lập với lớp kính. `GlassButton` và `GlassTabs` phục vụ điều khiển. Thẻ album, mục thư viện và ô tìm kiếm cùng chất liệu frosted CSS; không tạo một canvas riêng cho từng hàng bài hát. Khi không có WebGL2 hoặc giảm hiệu ứng, giữ giao diện kính mờ bằng CSS fallback. Chi tiết triển khai: [UI_DESIGN.md](./UI_DESIGN.md).

### Android (APK)

- Navigation dưới dạng dock kính: **Trang chủ · Khám phá · Thư viện**; chuyển tab nhanh, thông báo rõ tab hiện tại.
- Mini-player kính nổi, cố định ngay phía trên dock; nhấn mở Now Playing toàn màn hình.
- Now Playing: artwork lớn; nền aurora lấy bảng màu album; nút điều khiển và thanh thời gian kiểu liquid-glass; tên bài và ca sĩ luôn rõ nét.
- Tối thiểu 44×44px cho thao tác chạm; xử lý safe areas, bàn phím ảo, tỉ lệ màn hình hẹp.
- Hiệu ứng giảm mức tự động trên máy yếu hoặc khi hệ thống bật Reduce Motion / tiết kiệm pin; tuyệt đối không ảnh hưởng âm thanh.

### Windows (EXE)

- Sidebar trái: Home, Search, Library, Playlist; bên phải tùy chọn **Now Playing/Queue**; giữa là grid album, kết quả tìm kiếm và bảng bài hát.
- Bottom player dạng thanh kính nổi: artwork, play/pause, skip, seek, volume; keyboard shortcuts Space (khi không focus ô nhập), Ctrl+F, Ctrl+L.
- Hiệu ứng micro-interaction trên nút phát, thanh thời lượng, tab lọc và ô tìm kiếm. Không phủ glass dày lên bảng bài hát dài.
- Windows dùng WebView2; phải kiểm tra WebGL2, hiển thị CSS fallback nếu GPU/driver hạn chế.

### Hệ thống visual & motion

- Dark-first palette: background `#090809`, surface `#141113`, text `#f2edef`, secondary `#a39b9f`, accent đỏ `#ef5c6e`; album artwork tạo màu thứ cấp một cách kiểm soát.
- Frosted panels: blur khoảng 22–24px, mép sáng mỏng, tint đen trung tính khoảng 0.48–0.65; chữ và dữ liệu luôn giữ nét trên bề mặt kính.
- Liquid refraction áp dụng cho các panel chính và điều khiển nổi bật; dùng engine chung của thư viện, không bật `live` trên nền tĩnh; chuyển động tắt/giảm theo `prefers-reduced-motion`.
- Có lựa chọn **Hiệu ứng: Đầy đủ / Cân bằng / Tiết kiệm**, lưu trong SQLite `settings`.
- Nền ảnh thành phố đã làm mờ, dải sáng đỏ và phản chiếu bạc nằm sau các panel để thể hiện độ xuyên sáng; không quay về nền đặc đơn giản khi mở trang khác.

### Trạng thái UI bắt buộc

Skeleton loading, kết quả rỗng, mất Internet, timeout, API thay đổi, bị giới hạn request, thiếu quyền phát, nguồn phát không hỗ trợ, database hỏng/đang nâng cấp. Mọi trạng thái phải có phiên bản high-contrast, không dựa vào độ trong suốt để truyền đạt lỗi.

## 8. Dữ liệu lưu cục bộ

**Bắt buộc:** `tracks`, `artists` (có thể denormalize ở v1), `playlists`, `playlist_tracks`, `favorites`, `play_history`, `settings`, `metadata_cache`, `schema_migrations`.

- SQLite trên **mỗi máy**; không đồng bộ mặc định.
- Ghi danh sách yêu thích/playlist offline được; thử lại làm mới metadata khi có mạng.
- Không lưu mật khẩu/cookie vào SQLite dạng rõ. Nếu có OAuth, dùng secure storage của hệ điều hành và chỉ lưu metadata không nhạy cảm trong SQLite.
- Không sao lưu token vào file export.
- Thư viện nhạc cục bộ chỉ lưu đường dẫn/URI và quyền truy cập được cấp; không sao chép dữ liệu không cần thiết.

## 9. Yêu cầu phi chức năng

| Nhóm | Yêu cầu / mục tiêu |
|---|---|
| Khả dụng | Không crash khi provider lỗi; màn hình Library vẫn mở offline |
| Khởi động | Mục tiêu < 3 giây trên máy tham chiếu; cần benchmark thực tế |
| Tìm kiếm | Mục tiêu phản hồi < 3 giây khi mạng tốt; hiển thị timeout sau 10 giây |
| Tốc độ request | Debounce 350–500 ms, hạn chế request đồng thời, backoff khi 429/5xx |
| Bảo mật | HTTPS, validate URL/input, quyền Tauri tối thiểu, không nhúng secrets |
| Riêng tư | Không telemetry mặc định, không thu thập PII về máy chủ riêng |
| Dung lượng | Cache metadata có giới hạn và cơ chế dọn dẹp; không tự cache audio bản quyền |
| Tương thích | Android APK, Windows 10/11 x64; kiểm tra ARM64 Android phổ biến |
| Hiệu năng UI | Tương tác chính mục tiêu 60 fps trên thiết bị tham chiếu; kính WebGL2 phải fallback CSS; không render animation liên tục khi idle |
| Accessibility | Keyboard focus rõ ràng, contrast văn bản chính >= 4.5:1 khi có thể, touch target >= 44px, hỗ trợ reduced motion |
| Nâng cấp | Migration SQLite có version, rollback/backup dữ liệu quan trọng |

Các mốc thời gian là **mục tiêu thử nghiệm**, không phải cam kết đã đo được.

## 10. Rủi ro và cách giảm thiểu

| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| API InnerTube/RustyPipe thay đổi | Cao | Adapter, integration tests, feature flag, fallback |
| Nhà cung cấp giới hạn/chặn client | Cao | Thông báo rõ, rate limit; không triển khai vượt CAPTCHA/DRM |
| Vi phạm điều khoản/giấy phép phát nội dung | Cao | Chỉ bật chế độ phát khi có quyền; không chặn quảng cáo nhà cung cấp |
| Spotify không cho scraping/trộn luồng | Cao | Không scrape Spotify; chỉ thêm integration được phép |
| Khác biệt WebView2 và Android WebView | Trung bình | Test player riêng theo nền tảng |
| Android background playback phức tạp | Trung bình | Native plugin MediaSession, triển khai sau P0 |
| SQLite hỏng hoặc import lỗi | Trung bình | WAL, transaction, migration, backup |
| Cài file lạ bị cảnh báo hệ điều hành | Trung bình | Ký ứng dụng khi phân phối; hướng dẫn nguồn cài |

## 11. Lộ trình phát triển

### Milestone M0 — Proof of concept
- Khởi tạo Tauri 2 React TS trên Windows và Android.
- Kiểm tra request Rust HTTP trực tiếp chạy được trên cả hai.
- Kiểm tra SQLite CRUD/migration.
- Kiểm tra player cho tệp audio thử nghiệm có giấy phép và chế độ phát hợp lệ.

### Milestone M1 — MVP
- Search với RustyPipe metadata adapter (experimental).
- Home, Search, Library, Player; local favorites và playlist.
- Trạng thái lỗi, retry, online/offline; build APK + EXE cài thử.

### Milestone M2 — Beta
- Queue, lịch sử, cache, export/import, phím tắt.
- MediaSession trên Windows/Android (nếu playback backend hỗ trợ).
- Viết bộ test đa nền tảng, kiểm tra cài mới và nâng cấp database.

### Milestone M3 — Stable
- Tối ưu UI/hiệu năng, logs tự kiểm tra với dữ liệu ẩn danh/không nhạy cảm.
- Quy trình phát hành version, ghi chú thay đổi, backup trước migration.
- Rà soát điều khoản và giấy phép của từng provider trước phân phối rộng.

## 12. Tiêu chí hoàn thành MVP

- [ ] Có APK Android cài lên thiết bị thật và Windows setup EXE cài trên máy sạch.
- [ ] Không cần ứng dụng Python/Spring/VPS chạy nền để tìm metadata.
- [ ] Tìm kiếm có kết quả và xử lý đầy đủ lỗi/offline.
- [ ] Playlist/favorite sống qua restart, không trùng khóa `provider + source_id`.
- [ ] Có playback hợp lệ cho ít nhất một nguồn được phép và fallback khi nguồn khác không phát được.
- [ ] Có màn hình Settings, xem nguồn dữ liệu và tuyên bố giới hạn.
- [ ] Đóng gói không chứa credential hoặc khóa bí mật hardcode.
- [ ] Có kịch bản kiểm thử Android/Windows tối thiểu.

## 13. Những quyết định cần xác nhận trong quá trình code

1. **Tên ứng dụng:** DMusic; logo sẽ được thiết kế trong quá trình phát triển.
2. **Phát từ nguồn không chính thức:** từng provider phải được kiểm tra riêng về kỹ thuật, pháp lý và quyền nội dung; không mặc định hỗ trợ nhạc không quảng cáo.
3. **Spotify:** hoãn đến khi có phạm vi chức năng phù hợp chính sách.
4. **Phát nền Android:** cần native integration; không mặc định WebView audio chạy nền.
5. **Phân phối:** phát APK và EXE trực tiếp trước; Play Store/Microsoft Store nằm ngoài v1.

## 14. Tài liệu tham khảo (đã kiểm tra 19/12/2026)

- Tauri 2: https://v2.tauri.app/
- Tauri SQL plugin: https://v2.tauri.app/plugin/sql/
- Android APK: https://v2.tauri.app/distribute/google-play/
- Windows installer: https://v2.tauri.app/distribute/windows-installer/
- RustyPipe / InnerTube client: https://github.com/TeamPiped/rustypipe
- RustyPipe API docs: https://docs.rs/rustypipe/latest/rustypipe/
- YouTube Developer Policies: https://developers.google.com/youtube/terms/developer-policies
- Spotify Developer Policy: https://developer.spotify.com/policy

> Tài liệu này mô tả **sản phẩm dự kiến**, không khẳng định đã kiểm thử truy cập API không chính thức, khả năng phát không quảng cáo hoặc build chạy trên mọi máy.


> **Bổ sung v1.1:** Thiết kế UI và thư viện Liquid Glass nằm tại [UI_DESIGN.md](./UI_DESIGN.md). Bản xem trước Vite dùng dữ liệu mẫu và localStorage. Bản native lưu thư viện trong SQLite, phát nhạc cục bộ bằng HTML Audio và tìm metadata YouTube Music qua Rust. Cách chạy và kiểm thử có trong [README.md](./README.md).

> **Cập nhật giao diện:** Đen graphite là màu chính, ánh đỏ nhẹ; kính bezel viền bạc, panel bo 28px, thẻ album 23px/ảnh 16px. Dùng thêm RangeSlider upstream cho âm lượng. Chi tiết hiện trạng: [UI_DESIGN.md](./UI_DESIGN.md).
