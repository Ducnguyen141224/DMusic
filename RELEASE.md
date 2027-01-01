## DMusic v0.7.5

- Hiển thị gợi ý tìm kiếm YouTube phía trên video trên Android. Người dùng có thể cuộn danh sách và chọn cả những gợi ý đầu tiên khi bàn phím đang mở.
- Giữ cửa sổ video thu nhỏ phía sau bàn phím và tạm ẩn cửa sổ khi danh sách gợi ý đang mở. Video tiếp tục phát.

## v0.7.4

- Mix của bạn ưu tiên bài đã nghe và yêu thích, tách khỏi mục Khám phá. Auto Radio bám sát thể loại đang nghe và hạn chế phát lại các bản trùng.
- Bấm Mix trong lúc nghe sẽ giữ vị trí phát. Widget Android chờ thư viện tải xong trước khi tạo Mix.
- Trên Windows, menu livestream hiển thị độ phân giải đang phát và mức tối đa của nguồn. Giữ lựa chọn 1440p khi nguồn HLS và thiết bị hỗ trợ. Một số livestream YouTube vẫn chỉ cung cấp HLS tối đa 1080p.
- Ứng dụng nâng cấp thư viện lên phiên bản dữ liệu 5 để lưu thể loại nhạc. Hãy xuất bản sao lưu trước khi cập nhật nếu bạn cần quay lại phiên bản cũ.

## v0.7.3

- Giảm tải GPU Windows khi xem YouTube và mini-player, dừng sóng widget khi ẩn hoặc bị che hoàn toàn và khôi phục khi hiện lại.
- Giảm blur chồng và cập nhật giao diện dư thừa.
- Cho phép chọn livestream Windows tối đa 1440p, giữ chế độ tự động và phục hồi khi nguồn lỗi.
- Kiểm tra nguồn HLS cục bộ 1080p60 và 1440p60, chưa xác minh livestream 1440p từ máy chủ YouTube.

# DMusic 0.7.0 — cài đặt và phát hành

Tải EXE Windows hoặc APK Android tại [DMusic Releases](https://github.com/Ducnguyen141224/DMusic/releases/latest). Bản **0.7.0** chuẩn hóa hoàn toàn cơ chế chống trùng chuyển bài SoundCloud, làm lại **Mix của bạn** tạo hàng đợi đa dạng trực tiếp, hợp nhất giao diện YouTube đa tab kiểu StreamTube mang phong cách Liquid Glass, đồng bộ kéo mini-player native trên Android (`PopupWindow` + `Choreographer` vsync) và xử lý toàn bộ 42 mục rà soát chuyên sâu (`PR #17`).

## Thay đổi nổi bật trong 0.7.0

- **Khắc phục lỗi dừng/không tua video YouTube (`1:47`) & ổn định livestream (`stream.rs`, `YouTubeView.tsx`, `PlaybackService.kt`, `device.rs`):**
  - Bổ sung lấy `visitorData` qua InnerTube `POST /youtubei/v1/visitor_id` trước khi fallback sang HTML `/watch` (tránh HTTP `429`), chuyển `fetch_visionos_player` / `resolve_via_visionos` sang `active_http(state)` và thêm tham số `params="2AMB"` cho client `IOS` để trả về đầy đủ luồng HLS/DASH không bị chặn byte giữa chừng.
  - Thay probe đầu tệp bằng `probe_seekable_range` (kiểm tra cả `bytes=0-255` lẫn đoạn giữa tệp khi dung lượng > 2,5 MB) và `probe_hls_ok` (xác thực `#EXTM3U`) cho cả audio lẫn video DASH để loại bỏ URL bị YouTube giới hạn `403` quanh ~1,07 MB.
  - Sửa `resolve_video_playback` tôn trọng `refresh` cho VOD; deduplicate `TokenVault` (giới hạn 48.000 mục kèm chỉ mục ngược); giữ nguyên mã lỗi upstream (`403`/`404`/`410`/`429`/`503`); ghi alias sau `rewrite_m3u8` khi phát hiện livestream muộn; retry mạng tạm thời và xóa `video_cache` khi playlist `403`/`410`.
  - Trên desktop (`hls.js` / `shaka-player`): nâng `fragLoadingMaxRetry: 6`, giữ `levelLoadingMaxRetry: 4` / `manifestLoadingMaxRetry: 4`, giữ `liveMaxLatencyDurationCount: Infinity` (bảo toàn tua DVR), reset cờ phục hồi sau 15s phát khỏe, sửa `liveWatchdog` phát hiện kẹt seek / pause ngoài ý muốn và thêm tự phục hồi có giới hạn cho VOD (`recoverVod`, `vodWatchdog`, `recoverShaka`).
  - Trên Android (`PlaybackService.kt` / `device.rs`): cấu hình timeout HTTP (12s/20s, redirect chéo giao thức), `DefaultLoadControl` (15s/45s/1,5s/3s), tự phục hồi `ERROR_CODE_BEHIND_LIVE_WINDOW` (tối đa 4 lần), chuyển tiếp `startPositionSec` sang `startVideo` và thêm `nativeLiveAutoRetryRef`.
- **Hộp thoại `Đóng cửa sổ` Liquid Glass & khay hệ thống (`CloseWindowModal.tsx`, `lib.rs`, `device.rs`, `App.tsx`, `styles.css`):**
  - Khi bấm nút đóng `×` (hoặc `Alt+F4`) trên Windows ở chế độ mặc định `"ask"`, DMusic mở hộp thoại Liquid Glass gồm 2 lựa chọn **Thu nhỏ vào khay** (tiếp tục chạy nền) và **Thoát ứng dụng** (đóng hoàn toàn), kèm tùy chọn **Ghi nhớ lựa chọn của tôi và không hỏi lại** lưu vào SQLite (`close_behavior`).
  - Bổ sung nhóm **Chạy nền & Đóng cửa sổ** trong Cài đặt (`Hỏi mỗi lần` / `Thu nhỏ vào khay` / `Thoát ứng dụng`), hỗ trợ bấm chuột trái vào biểu tượng khay hệ thống để mở lại cửa sổ chính, và sửa lỗi cắt chữ tab thứ 3 (`Lời bài hát`) ở đầu bảng bên phải trên Windows.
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

- **Windows:** chạy `DMusic_0.7.0_x64-setup.exe` trong `releases/windows`. Bấm nút đóng `×` sẽ mở hộp thoại **Đóng cửa sổ** (Thu nhỏ vào khay / Thoát ứng dụng, có tùy chọn ghi nhớ). Bộ cài kèm `WebView2Loader.dll` cạnh `dmusic.exe`.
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

- **Rust (`cargo test --lib`):** **120/120 pass** (1 test mạng Live Chat thủ công `ignored`), gồm các test mới cho `parse_content_range_total`, deduplicate & eviction `TokenVault`, giữ alias khi phát hiện livestream muộn, bảo toàn mã lỗi upstream (`403`/`404`/`410`/`429`/`503`), `validates_and_persists_close_behavior`, chống trùng SoundCloud và `Mix của bạn`.
- **Node offline (16 bộ test):** **16/16 pass** (gồm `scripts/test-vod-live-close-dialog.mjs`, `scripts/test-soundcloud-mix-dedup.mjs`, `scripts/test-5445c0b-audit-regressions.mjs`, `scripts/test-a39fd0a-audit-regressions.mjs`, `scripts/test-abd05c5-audit-regressions.mjs`, `scripts/test-mini-drag-sync.mjs`, `scripts/test-youtube-tabs.mjs`, `scripts/test-playback-queue.mjs`, ...).
- **Playwright:** `scripts/test-live-playback.mjs` **PASS** (cập nhật playlist live, tạm dừng/phát tiếp, khôi phục sau mất mạng 30s kèm làm mới manifest, giới hạn DVR, quay lại trực tiếp và tua VOD); `scripts/test-discover.mjs` & `scripts/test-soundcloud-regressions.mjs` **PASS** trước đó.
- **Đóng gói & kiểm định (`scripts/publish-release.ps1 -ValidateOnly`):**
  - `DMusic_0.7.0_x64-setup.exe`: `9.992.909` byte (~`10,0 MB` thập phân / `9,53 MiB`), `.sig` & `latest.json` hợp lệ.
  - `DMusic_0.7.0_arm64-v8a.apk`: `42.695.983` byte (~`42,7 MB`).
  - `DMusic_0.7.0_x86_64.apk`: `42.667.413` byte (~`42,7 MB`).
  - `DMusic_0.7.0_universal.apk`: `80.088.553` byte (~`80,1 MB`).
- **Kiểm thử bản build `v0.7.0` thực tế:**
  - **Windows `dmusic.exe`:** phát & tua thực tế `[S14] Doraemon - Tập 693` (`ExICeveVlSk`) từ `0:12` → `12:16 / 23:18` → `20:44 / 23:18` mượt mà (không spinner, không lỗi); phát livestream `lofi hip hop radio` (`rFZHOHl-L8A`) ổn định (`59:50 · TRỰC TIẾP` kèm Live Chat, 0 lỗi trong 20s); xác nhận trực quan hộp thoại **Đóng cửa sổ** Liquid Glass và tab `Lời bài hát` không còn bị cắt chữ.
  - **Android `Pixel_7` (`emulator-5554`, bản release `x86_64`):** cài đặt sạch, khởi động lạnh `4196ms`, mở tab YouTube không crash (`CRASH_COUNT=0` cho `vn.dmusic.app`).
- **Giới hạn chưa đo trực tiếp:** thiết bị Android vật lý thật, Windows sạch chưa có WebView2 cache, cập nhật trực tiếp từ bộ cài `v0.6.3` cũ (xác nhận tương thích cấu hình/khóa ký/manifest `tauri-plugin-updater` 2.14.1), và đăng nhập OAuth YouTube TV thật (các ca đua phiên OAuth được kiểm bằng barrier unit test giả lập).
