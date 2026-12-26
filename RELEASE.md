# DMusic 0.7.0 — cài đặt và phát hành

Tải EXE Windows hoặc APK Android tại [DMusic Releases](https://github.com/Ducnguyen141224/DMusic/releases/latest). Bản **0.7.0** chuẩn hóa hoàn toàn cơ chế chống trùng chuyển bài SoundCloud, làm lại **Mix của bạn** tạo hàng đợi đa dạng trực tiếp, hợp nhất giao diện YouTube đa tab kiểu StreamTube mang phong cách Liquid Glass, đồng bộ kéo mini-player native trên Android (`PopupWindow` + `Choreographer` vsync) và xử lý toàn bộ 42 mục rà soát chuyên sâu (`PR #17`).

## Thay đổi nổi bật trong 0.7.0

- **Chống trùng chuyển bài SoundCloud (`recommend.rs`, `soundcloud.rs`, `playbackQueue.ts`):**
  - Chuẩn hóa nhận diện bài hát gốc (`canonical_song_key` / `canonicalSongKey` và `is_same_song_key` / `isSameSong`) đồng bộ giữa Rust và TypeScript: gập dấu tiếng Việt/`đ`, bỏ ngoặc `()[]{}【】「」`, tách ký hiệu metadata `| // • · ~ — –`, phân giải định dạng `Nghệ sĩ - Tên bài` với `Tên bài - Remix/Cover`, cắt đuôi `x <remixer> remix`, loại cụm/từ khóa biến thể (`remix`, `speed up`, `slowed`, `reverb`, `lofi`, `vinahouse`, `vietmix`, `nightcore`, `cover`, `karaoke`, `8d`, `nonstop`, năm `2015–2029`), nhưng **giữ nguyên** tên ca sĩ `MONO`, chữ số đơn (`Bài hát 1` ≠ `Bài hát 2`) và ký tự CJK (`春` ≠ `夏`).
  - Loại trùng **không phụ thuộc người đăng/tác giả**, ưu tiên bản gốc sạch hơn bản remix khi hạt giống là bản gốc.
  - Tăng pool `/tracks/{id}/related` lên `40` bài (`sc:related:v2:{id}`) kèm mở rộng 2 chặng trên SoundCloud khi lọc còn dưới 8 bài; gửi kèm `excludeTitles` từ frontend và chủ động nạp thêm Radio ở gần cuối hàng đợi Android.
- **Chuẩn hóa cơ chế `Mix của bạn` (`store.rs`, `recommend.rs`, `discoverCatalog.ts`, `App.tsx`):**
  - Sửa `playPersonalMix()` dựng trọn hàng đợi Mix tối đa **24 bài** (`buildPersonalMixQueue`) xen kẽ `discover` : `shortcuts`, bổ sung `newReleases`, `favorites`, `history`, khử trùng biến thể/remix, đa dạng hóa nghệ sĩ và giữ chế độ Auto Radio (`keepRadioMode: true`). Mỗi lần bấm **Phát Mix của bạn** xoay bài mở đầu sang bài mới.
  - Sửa truy vấn SQLite `ranked_affinity_tracks` dùng `ORDER BY last_played DESC LIMIT 200` và tính khoảng cách khung giờ vòng tròn 24 giờ (`23h ↔ 01h`).
  - Đa dạng hóa hạt giống `pick_diverse_mix_seeds` (tối đa 1 seed/nghệ sĩ, bỏ qua video `yt:` dài >12 phút, xoay vòng khi bấm làm mới), đổi khóa cache sang `home_rec:v4`, bổ sung `soundcloud.home` khi có seed SoundCloud và mở rộng `familiarLibrary` trong `buildDynamicMixes` nhận cả `sc:` và `audius:`.
- **YouTube đa tab Liquid Glass & mini-player native Android (`PR #17`):**
  - Giao diện YouTube đa tab kiểu StreamTube với 3 mục gọn **Trang chủ · Kênh đăng ký · Lịch sử** trên nền Liquid Glass của DMusic; gỡ bỏ luồng Google OAuth cũ (`src-tauri/src/oauth.rs`), chuyển hẳn sang đăng nhập **YouTube TV (device code tại `youtube.com/activate`)**.
  - Mini-player Android dùng `PopupWindow` native đồng bộ `Choreographer` vsync, hỗ trợ kéo thả/snap 4 góc Euclid, chế độ PiP và sửa lỗi 42 mục rà soát `5445c0b` (`M01–M11`, `P01–P08`, `O01–O07`, `U01–U11`, `R01–R05`).
- **Phát hành & tự cập nhật:**
  - `scripts/build-windows.ps1` dọn file cũ và ghi `sha256` + `git_commit` vào `latest.json`.
  - `scripts/publish-release.ps1` kiểm định chéo Windows `latest.json` (`version`, `url`, `.sig`, `sha256`), gắn `--target HEAD` khi tạo release và kiểm tra SHA-256 + ABI của mọi APK.
  - `src-tauri/src/updater.rs` tái sử dụng APK đã khớp SHA-256 khi quay lại sau khi cấp quyền nguồn ngoài và hỗ trợ so sánh SemVer 2.0 prerelease đầy đủ.

## Nguồn cập nhật tự động

- Nguồn cập nhật Windows: `https://github.com/Ducnguyen141224/DMusic/releases/latest/download/latest.json`.
- Nguồn cập nhật Android: `https://github.com/Ducnguyen141224/DMusic/releases/latest/download/android-latest.json`.
- Android xuất đồng thời APK split (`arm64-v8a`, `x86_64`) trong trường `artifacts` và APK `universal` ở trường `url`/`sha256` để tương thích ngược với bản cũ.
- Giữ khóa ký Android và khóa ký updater hiện có để cập nhật đè lên ứng dụng đã cài.

## Cài đặt và sử dụng

- **Windows:** chạy `DMusic_0.7.0_x64-setup.exe` trong `releases/windows`. Đóng cửa sổ sẽ ẩn xuống khay hệ thống và nhạc tiếp tục phát. Bộ cài kèm `WebView2Loader.dll` cạnh `dmusic.exe`.
- **Android:** cài `DMusic_0.7.0_universal.apk` hoặc bản split `arm64-v8a` / `x86_64` trong `releases/android`. Phát nhạc và video YouTube dùng chung Media3 `PlaybackService`, có thông báo điều khiển, phát nền và mini-player native.
- **Widget:** vào **Widget → Ghim ra desktop / màn hình chính**. Windows mở cửa sổ độc lập luôn nổi; Android yêu cầu launcher xác nhận ghim.
- **YouTube TV:** bấm **Sign in**, mở `youtube.com/activate` và nhập mã hiển thị để đồng bộ Trang chủ, Kênh đăng ký, Lịch sử và ảnh đại diện. Refresh token được lưu an toàn bằng vùng bảo mật hệ điều hành (Windows Credential Manager / kho cục bộ Android), **không** đưa vào bản sao lưu JSON.
- **Sao lưu thư viện:** xuất/nhập JSON nguyên tử tối đa **16 MiB**, không chứa token hay đường dẫn tệp nhạc cục bộ.

## Đóng gói lại

```powershell
npm ci
npm run build:windows
npm run build:android
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-release.ps1 -ValidateOnly
```

Giữ riêng và sao lưu an toàn:
- `config/dmusic-release.jks`: khóa ký Android.
- `config/android-signing.local.properties`: cấu hình ký APK.
- `config/updater.key`: khóa ký bộ cập nhật Windows.

Các file này đã được bỏ qua trong Git. Không xóa hoặc tạo lại keystore khi cập nhật ứng dụng đã cài.

## Kiểm tra và giới hạn (0.7.0)

- **Rust (`cargo test --lib`):** **115/115 pass** (1 test mạng Live Chat thủ công `ignored`), gồm các test mới cho chống trùng SoundCloud đa uploader/remix, ưu tiên bản gốc sạch, `pick_diverse_mix_seeds`, `ORDER BY last_played DESC` và khoảng cách giờ tròn `23h ↔ 01h`.
- **Node offline (`node --test`, 12 bộ test):** **88/88 pass** (gồm `scripts/test-soundcloud-mix-dedup.mjs`, `scripts/test-5445c0b-audit-regressions.mjs`, `scripts/test-a39fd0a-audit-regressions.mjs`, `scripts/test-abd05c5-audit-regressions.mjs`, `scripts/test-mini-drag-sync.mjs`, `scripts/test-youtube-tabs.mjs`, `scripts/test-playback-queue.mjs`, ...).
- **Playwright:** `scripts/test-discover.mjs` **PASS**, `scripts/test-soundcloud-regressions.mjs` **PASS**.
- **Đóng gói & kiểm định (`scripts/publish-release.ps1 -ValidateOnly`):**
  - `DMusic_0.7.0_x64-setup.exe`: `9.953.686` byte (~`10,0 MB` thập phân / `9,49 MiB`), `.sig` & `latest.json` hợp lệ.
  - `DMusic_0.7.0_arm64-v8a.apk`: `42.626.295` byte (~`42,6 MB`).
  - `DMusic_0.7.0_x86_64.apk`: `42.580.821` byte (~`42,6 MB`).
  - `DMusic_0.7.0_universal.apk`: `79.936.425` byte (~`79,9 MB`).
- **Kiểm thử bản build `v0.7.0` thực tế:**
  - **Windows `dmusic.exe`:** mở ổn định (`~44–53 MB` working set của tiến trình Rust), bấm **Phát Mix của bạn** nạp đúng `24 bài` đa dạng, phát `SoundCloud` bỏ qua bản trùng `y2mate.com` cùng tên ở hàng đợi kế tiếp, mở tab **YouTube** và **Widget Studio** không lỗi.
  - **Android `Pixel_7` (`emulator-5554`, bản release `x86_64`):** cài đặt sạch, `CRASH_COUNT=0`, bấm **Phát Mix của bạn** hiện xác nhận `Đang phát Mix của bạn (20 bài).`, các màn Trang chủ, Trình phát toàn màn hình, YouTube đa tab và Widget Studio hiển thị ổn định.
- **Giới hạn chưa đo trực tiếp:** thiết bị Android vật lý thật, Windows sạch chưa có WebView2 cache, và đăng nhập OAuth YouTube TV thật (các ca đua phiên OAuth được kiểm bằng barrier unit test giả lập). Lưu ý giao diện nhỏ trên Windows: nhãn tab thứ 3 (`Lời bài hát`) ở đầu bảng bên phải hơi hẹp cạnh nút `×`.
