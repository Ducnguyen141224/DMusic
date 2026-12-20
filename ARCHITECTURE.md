# ARCHITECTURE.md — DMusic

> **Loại tài liệu:** Software Architecture Document (SAD)  
> **Phiên bản:** 1.1 — 19/12/2026 (Liquid Glass UI specification)  
> **Tương ứng PRD:** [PRODUCT.md](./PRODUCT.md)  
> **Trạng thái:** Đã tích hợp Rust, SQLite và frontend trong Tauri. Sơ đồ bên dưới mô tả cả phần đã chạy và các phần mở rộng mục tiêu.

## Hiện trạng triển khai

Ứng dụng native chạy React/Vite trên WebView, gọi lệnh Tauri qua `src/backend.ts`. `src-tauri/src/store.rs` quản lý SQLite. `src-tauri/src/catalog.rs` lấy metadata từ YouTube Music qua RustyPipe, lưu kết quả tìm kiếm và trang chi tiết. Cache được xem là mới trong 10 phút và được dùng dự phòng tối đa 7 ngày. Token phân trang nằm trong bộ nhớ của tiến trình. Bản Vite thuần dùng dữ liệu mẫu.

Bản dev Windows đã được kiểm tra qua giao diện với phát WAV, thư viện SQLite sau khi mở lại, sao lưu và khôi phục, tìm YouTube Music thật theo bốn bộ lọc, phân trang và mở đúng bài trong trình phát chính thức. Kịch bản mất kết nối giả lập xác minh kết quả và chi tiết đã lưu vẫn mở được. APK và bộ cài Windows chưa được kiểm thử.

## 1. Quyết định kiến trúc

**Kiến trúc chọn:** Tauri 2 + React/TypeScript + Rust Core + SQLite per-device. Cả Windows và Android dùng cùng React frontend, cùng Rust business logic và mô hình lưu trữ. Các tích hợp khác biệt nền tảng (media session, audio focus, Android foreground service, picker) được cô lập qua adapters.

**Mạng:** ứng dụng gọi Internet **trực tiếp từ thiết bị** qua Rust HTTP client hoặc embedded player được phép. **Không host backend của DMusic.** SQLite lưu dữ liệu cục bộ, không phải máy chủ nội dung. Không thể dùng SQLite để thay thế remote music catalog.

**Ranh giới pháp lý/kỹ thuật:** API không chính thức được xem là nguồn metadata thử nghiệm và có thể hỏng. Việc provider trả về một luồng audio không đồng nghĩa app được phép phát, tải về, loại bỏ quảng cáo hoặc phá DRM. Thiết kế giữ playback adapters độc lập, hỗ trợ nguồn có giấy phép và embedded player hợp lệ; không đặc tả kỹ thuật vượt biện pháp chống sao chép/quảng cáo.

## 2. Sơ đồ tổng thể

```mermaid
flowchart TD
    U[Người dùng Android / Windows] --> UI[React + TypeScript UI]
    UI --> S[Zustand State / App Services]
    S --> C[Tauri invoke Commands]
    C --> R[Rust Core]
    R --> P[Metadata Provider Registry]
    R --> Q[Playback Coordinator]
    R --> D[SQLite Repository]
    P --> Y[RustyPipe / InnerTube Experimental]
    P --> O[Other permitted providers]
    Q --> L[Licensed local / direct audio]
    Q --> E[Official embedded / external player]
    D --> DB[(SQLite per device)]
    Y --> N[(Internet)]
    O --> N
    E --> N
```

### Phân chia trách nhiệm

| Layer | Trách nhiệm | Không làm |
|---|---|---|
| React UI | Render, nhập liệu, điều hướng, feedback, responsive | Không parse API bí mật, không query SQLite tùy ý |
| Zustand / Services | App state, debounce, optimistic actions, queue view | Không xử lý media/DRM |
| Tauri command boundary | Validate input, serialize output, gọi Rust core | Không expose filesystem/network tùy ý |
| Rust Core | Provider orchestration, rate limit, cache, normalize, domain errors | Không lưu API key bí mật vào source |
| Data providers | Search/album/artist/metadata; nguồn thử nghiệm trực tiếp | Không khẳng định mọi mục tìm được đều playable |
| Playback coordinator | Chọn adapter, kiểm tra khả năng phát, thống nhất trạng thái | Không tự tách audio/chặn ads/né DRM |
| SQLite repositories | Durable CRUD, migrations, backup | Không chứa stream URL tạm hay cookie rõ |
| OS-native adapters | Windows media keys; Android MediaSession/AudioFocus | Không trực tiếp phụ thuộc component UI |

## 3. Stack và tương thích

| Hạng mục | Lựa chọn | Ghi chú |
|---|---|---|
| Shell đa nền tảng | Tauri 2 | Windows + Android |
| UI | React 19 + TypeScript + Vite | Không cần Expo nếu dùng Tauri cho cả hai |
| Styles | Tailwind CSS v4 + CSS tokens | Bắt buộc cho Liquid Glass UI hiện tại; ưu tiên utility classes cho layout |
| Glass controls | Liquid Glass UI v3.4 Beta (copy source via shadcn registry) | WebGL2 + CSS fallback, giới hạn component sống cùng lúc, pin phiên bản khi cài |
| Routing | React Router | Static SPA |
| State | Zustand + TanStack Query | Zustand cho app/player state, Query cho remote cache |
| Native logic | Rust | `tauri::command`, `serde`, `thiserror`, `tracing` |
| HTTP | `reqwest` | HTTPS, timeout, retry có giới hạn |
| Experimental catalog | `rustypipe` | Pin version, kiểm thử Windows/Android |
| Database | `tauri-plugin-sql` (SQLite) | Hoặc repository dùng `sqlx` Rust; tránh trộn hai cách |
| Audio hợp lệ | Media source phù hợp player | Windows WebView2 audio hoặc native; Android native khi cần background |
| Native Android | Kotlin Tauri plugin khi cần | Media3/MediaSession, audio focus, foreground service |
| Packaging | APK, Windows NSIS setup EXE | Win MSI là lựa chọn phụ |

**Quyết định DB:** Chọn **repository Rust có cấu trúc** kết nối SQLite qua `sqlx` (hoặc SQL plugin theo cấu hình), để UI không tự viết câu SQL. Có thể dùng `tauri-plugin-sql` làm transport nhưng vẫn bọc API CRUD trong service; chỉ chọn một đường truy cập chính khi code.

**Lưu ý:** tính tương thích Android của RustyPipe và media engine cần kiểm thử proof-of-concept; tài liệu thư viện không chứng minh đã hỗ trợ mọi ABI/case.


## 3.1. UI system — Liquid Glass integration

- Design specification: [UI_DESIGN.md](./UI_DESIGN.md). CSS grid owns layout; frosted glass is the primary surface material. Four upstream `GlassCard` panels wrap the sidebar, main scroll region, now-playing/queue and player over a shared black/red ambient backdrop.
- Verified upstream project: https://liquidglass.onemorethink.dev/ ; React 19, Tailwind CSS v4, source-copied React components, WebGL2 engine, CSS fallback. MIT licensing; retain attribution.
- Installation in a Tauri + Vite project configured with Tailwind v4, React 19 and `@/` alias:

```bash
npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json
```

- Use `GlassCard`, `GlassButton` and `GlassTabs` from the actual upstream registry. `GlassPanel` in `GlassControls.tsx` supplies documented tint/blur/optics props and a CSS fallback; it does not replace the engine. Keep scrolling within each panel and use frosted CSS on repeated album cards/rows instead of a WebGL surface per item. `src/glass-theme.css` owns the glass-first material overrides.
- The library uses `@ui-sdk/*` beta packages for behavior; pin compatible versions and test in Tauri Windows WebView2 / Android System WebView. Do not assume WebGL2 works on every device.
- At startup, read `prefers-reduced-motion`, reduced effects setting and WebGL2 availability. Display CSS fallback (`backdrop-filter` or opaque tinted surfaces) if unsupported. Prefer selective degradation over a blank UI.
- Minimize glass canvases on screens with many album items, avoid `live` unless content actually animates behind a `GlassCard`, and ensure render loop stops at idle. Avoid forcing GPU repaints when audio plays.
- Input accessibility: keyboard semantics, visible focus, readable labels, 44px touch targets, and avoid separate animations that interfere with screen readers.
- Audio providers, native adapters and SQLite must have **no dependencies** on visual effects. UI failure must never stop playback.

## 4. Cấu trúc thư mục khuyến nghị

```text
dmusic/
├── PRODUCT.md
├── ARCHITECTURE.md
├── UI_DESIGN.md
├── index.html              # frontend Vite hiện tại
├── package.json
├── vite.config.ts
├── src/
│   ├── app/                 # routing, app bootstrap, providers
│   ├── pages/               # Home, Search, Library, Player, Settings
│   ├── components/          # SongRow, AlbumCard, MiniPlayer, Queue
│   │   ├── liquid-glass/   # Copied upstream React components, keep license notice
│   │   └── ui/             # DMusic wrapper components / fallbacks
│   ├── features/
│   │   ├── search/
│   │   ├── library/
│   │   ├── playlists/
│   │   ├── playback/
│   │   └── backup/
│   ├── lib/
│   │   ├── tauri.ts         # typed invoke wrappers
│   │   └── errors.ts
│   ├── stores/
│   ├── types/
│   └── styles/              # tokens.css, glass.css, responsive.css
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/
│   ├── migrations/
│   ├── src/
│   │   ├── lib.rs
│   │   ├── commands/
│   │   │   ├── catalog.rs
│   │   │   ├── library.rs
│   │   │   ├── playback.rs
│   │   │   └── backup.rs
│   │   ├── domain/
│   │   │   ├── models.rs
│   │   │   └── errors.rs
│   │   ├── services/
│   │   │   ├── catalog_service.rs
│   │   │   ├── playback_service.rs
│   │   │   └── library_service.rs
│   │   ├── providers/
│   │   │   ├── mod.rs
│   │   │   ├── rustypipe_catalog.rs
│   │   │   ├── local_catalog.rs
│   │   │   └── registry.rs
│   │   ├── playback/
│   │   │   ├── mod.rs
│   │   │   ├── local_audio.rs
│   │   │   └── official_player.rs
│   │   ├── db/
│   │   │   ├── connection.rs
│   │   │   ├── migrations.rs
│   │   │   └── repository.rs
│   │   └── platform/
│   │       ├── windows.rs
│   │       └── android.rs
│   └── gen/android/       # tạo tự động bởi Tauri, không sửa tùy tiện
└── tests/
    ├── integration/
    └── fixtures/
```

## 5. Mô hình dữ liệu domain

### 5.1. Track và nguồn

```ts
export type ProviderId = "youtube_music" | "spotify" | "local";

export type PlayCapability =
  | { kind: "direct_licensed"; playable: true }
  | { kind: "official_embed"; playable: true }
  | { kind: "external_app"; playable: true }
  | { kind: "unavailable"; playable: false; reason: string };

export interface Track {
  id: string;                 // ví dụ: youtube_music:VIDEO_ID
  provider: ProviderId;
  sourceId: string;
  title: string;
  artists: string[];
  album?: string;
  artworkUrl?: string;
  durationMs?: number;
  playCapability: PlayCapability;
}
```

**Khóa định danh:** `provider + ':' + sourceId`, không dùng riêng video ID; giúp tránh đụng ID giữa nguồn. `playCapability` có thể thay đổi theo thời gian, **không lưu kết luận playable vĩnh viễn**.

### 5.2. Contract Rust cho data provider (minh họa)

```rust
use async_trait::async_trait;

#[derive(Debug, Clone)]
pub struct TrackSummary {
    pub id: String,
    pub provider: String,
    pub source_id: String,
    pub title: String,
    pub artists: Vec<String>,
    pub artwork_url: Option<String>,
    pub duration_ms: Option<u64>,
}

#[async_trait]
pub trait CatalogProvider: Send + Sync {
    fn id(&self) -> &'static str;
    async fn search_tracks(
        &self,
        query: &str,
        limit: u32,
    ) -> Result<Vec<TrackSummary>, CatalogError>;
    // Album/artist/playlist: bổ sung sau P0
}

// CatalogError là enum do dự án định nghĩa (network/rate-limit/parse/etc.).
```

**Không ghép `CatalogProvider` và `PlaybackProvider`**: metadata provider chỉ cung cấp thông tin; playback coordinator xử lý đường phát riêng và yêu cầu quyền phát.

## 6. Luồng tìm kiếm và cache

```mermaid
sequenceDiagram
    participant UI as React Search UI
    participant TS as Search Service
    participant Rust as Tauri/Rust Core
    participant Cache as SQLite Cache
    participant P as RustyPipe Provider
    UI->>TS: nhập truy vấn
    TS->>TS: debounce 400ms
    TS->>Rust: search_tracks({query, limit})
    Rust->>Cache: đọc cache theo provider/query
    alt Cache hợp lệ
        Cache-->>Rust: kết quả
    else cache miss/TTL hết hạn
        Rust->>P: yêu cầu metadata (không chính thức)
        P-->>Rust: dữ liệu hoặc lỗi
        Rust->>Rust: normalize + validate
        Rust->>Cache: cập nhật TTL cache
    end
    Rust-->>TS: Track[] / DomainError
    TS-->>UI: render / error
```

### Quy tắc fetch

- Trim input, giới hạn 1–200 ký tự UTF-8; giới hạn `limit` mỗi trang.
- Debounce 400 ms; hủy/bỏ qua phản hồi cũ khi người dùng đổi truy vấn.
- Per-provider concurrency 2–3 requests; timeout 10 giây; 1–2 retry có jitter cho lỗi mạng tạm.
- Không retry vô hạn, không tự vượt CAPTCHA/geo restriction/DRM.
- Cache kết quả truy vấn tối đa khoảng 5–15 phút, chi tiết album/artist lâu hơn; dùng TTL cấu hình.
- Không lưu auth cookie, token đăng nhập hoặc URL phát nhất thời vào metadata cache.
- Log redaction: không in query nhạy cảm, request headers, cookies, tokens và signed URLs.

## 7. Phát nhạc: thiết kế tách biệt

**Mục tiêu:** player hoạt động ổn định với media mà app được phép phát; không buộc mọi nguồn phát đi qua cùng một kỹ thuật.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Resolving: chọn bài
    Resolving --> Ready: nguồn hợp lệ
    Resolving --> Unavailable: không có quyền/nguồn
    Ready --> Playing: play
    Playing --> Paused: pause
    Paused --> Playing: resume
    Playing --> Buffering: đợi dữ liệu
    Buffering --> Playing: dữ liệu có lại
    Playing --> Ended: hết bài
    Playing --> Error: lỗi
    Unavailable --> Idle: đóng thông báo
    Error --> Idle: reset
    Ended --> Resolving: bài tiếp
```

### Adapter gợi ý

- **LocalAudioAdapter**: tệp nhạc người dùng có quyền sử dụng; hỗ trợ play/pause/seek/queue, offline, không quảng cáo do app chèn.
- **OfficialYouTubeAdapter**: sử dụng embedded player được phép hoặc mở YouTube; không ẩn player, tách audio hay chặn quảng cáo.
- **SpotifyAdapter**: chỉ triển khai các chức năng được Spotify cho phép với OAuth và điều kiện tài khoản cần thiết; không scrape Spotify hoặc tự trộn luồng Spotify với nhà cung cấp khác.
- **ExperimentalCatalogAdapter**: RustyPipe/InnerTube để nghiên cứu metadata; không mặc định biến URL tìm được thành quyền phát.

### Khác biệt nền tảng

| Hạng mục | Windows | Android |
|---|---|---|
| UI | Tauri WebView2 | Android WebView |
| File audio được cấp phép | HTML Audio hoặc native engine | Native Media3 khi cần phát nền |
| Play/pause ở hệ thống | Windows System Media Transport Controls khi tích hợp | MediaSession + notification |
| Phát khi app bị thu nhỏ | Tùy audio engine; cần test | Foreground service / audio focus / thông báo phù hợp |
| Official YouTube | Embedded player có hiển thị, hoặc mở dịch vụ | Embedded player có hiển thị, hoặc mở app gốc |

**Không giả định** việc mở một trang nhạc trong WebView sẽ tự hỗ trợ playback nền trên Android. Cần plugin Android native, permission và kiểm thử thiết bị thật.

## 8. SQLite schema (đề xuất migration 001)

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artists_json TEXT NOT NULL DEFAULT '[]',
  album_title TEXT,
  artwork_url TEXT,
  duration_ms INTEGER,
  last_fetched_at INTEGER NOT NULL,
  UNIQUE(provider, source_id)
);

CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id),
  FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
  FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_playlist_order
  ON playlist_tracks(playlist_id, position);

CREATE TABLE IF NOT EXISTS favorites (
  track_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS play_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  played_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_history_recent
  ON play_history(started_at DESC);

CREATE TABLE IF NOT EXISTS metadata_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cache_expires
  ON metadata_cache(expires_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);
```

**Ghi chú:** `playlist_tracks` mặc định mỗi bài xuất hiện một lần trong một playlist; nếu cần lặp bài, đổi sang khóa riêng `entry_id`. Không persist URL streaming có thời hạn. Migration chạy transaction và cần `schema_migrations`/`PRAGMA user_version` để theo dõi version. Vị trí DB là app data directory do Tauri quản lý.

## 9. Tauri Command API

Ưu tiên **typed commands** thay vì cho frontend toàn quyền SQL hay HTTP:

| Command | Input | Output |
|---|---|---|
| `search_tracks` | `{query, provider?, limit?, cursor?}` | `{items, nextCursor?, sourceStatus}` |
| `get_track` | `{id}` | `Track` hoặc lỗi |
| `list_playlists` | `{}` | `Playlist[]` |
| `create_playlist` | `{name}` | `Playlist` |
| `add_to_playlist` | `{playlistId, track}` | `{ok: true}` |
| `toggle_favorite` | `{track}` | `{isFavorite}` |
| `get_library` | `{filter?, page?}` | `{items, total}` |
| `request_playback` | `{trackId}` | `PlaybackDecision` |
| `get_settings`/`set_settings` | key/value hợp lệ | setting |
| `export_library`/`import_library` | file path chọn qua dialog, mode | summary |

### PlaybackDecision

```ts
export type PlaybackDecision =
  | { kind: "local_audio"; fileUri: string }
  | { kind: "embedded_official"; provider: string; externalId: string }
  | { kind: "open_external"; url: string }
  | { kind: "unavailable"; reason: string };
```

Tất cả URL mở ngoài phải được kiểm tra scheme `https:` và allowlist domain. Không trả signed/private token về frontend nếu không bắt buộc. Các command chỉ chấp nhận input đã validate.

### Phân loại lỗi

```text
INVALID_INPUT
OFFLINE
NETWORK_TIMEOUT
RATE_LIMITED
UPSTREAM_CHANGED
PROVIDER_UNAVAILABLE
PLAYBACK_NOT_PERMITTED
PLAYBACK_UNAVAILABLE
DB_MIGRATION_FAILED
IMPORT_INVALID
UNKNOWN
```

Frontend map mã lỗi sang nội dung tiếng Việt, không hiển thị stack trace cho người dùng cuối.

## 10. Bảo mật, quyền truy cập và riêng tư

- Giới hạn Tauri `capabilities`/permissions đến đúng command, SQL, dialog, filesystem cần dùng. Tắt quyền shell/execute tổng quát.
- Không cho phép `http://` tùy ý hoặc URL do provider trả về mở trong WebView không kiểm tra.
- Không lưu access token/cookie trong plaintext SQLite hoặc log; nếu có login tương lai, dùng Android Keystore/Windows credential storage.
- Database nằm trong app data, không trong thư mục cài; app cập nhật không xóa library.
- Import JSON có giới hạn kích thước, schema validation, không trust `fileUri`/URL trong backup.
- Không cần tài khoản, backend telemetry hoặc analytics mặc định.
- Hiển thị nguồn dữ liệu và cảnh báo provider không chính thức trong Settings.
- Tuân thủ chính sách/giấy phép của nguồn; không tự vượt biện pháp chống copy, xác thực, chặn quảng cáo.

## 11. Build và phân phối

### Công cụ cần trên máy phát triển

- Node.js LTS, npm/pnpm.
- Rust toolchain phù hợp phiên bản Tauri/plugins đã khóa.
- Windows: Microsoft C++ Build Tools và WebView2 Runtime; build Windows installer trực tiếp trên Windows là đơn giản nhất.
- Android: Android Studio, Android SDK, NDK, Java SDK và targets/ABI cần thiết.

### Lệnh dự kiến

```bash
# Tạo project (chọn React + TypeScript)
npm create tauri-app@latest

# Trong thư mục project
npm install
npm run tauri dev

# Android
npm run tauri android init
npm run tauri android dev
npm run tauri android build -- --apk

# Windows installer
npm run tauri build
```

Tauri Windows có thể xuất **NSIS setup `.exe`** hoặc MSI; không nhất thiết là một file `.exe` portable. Android `--apk` tạo APK có thể phân phối ngoài store; phát hành chính thức cần signing phù hợp.

### Kiểm thử bắt buộc

| Kiểm thử | Windows | Android |
|---|---|---|
| App clean install + mở lần đầu | Có | Có |
| Tạo DB + migrations | Có | Có |
| CRUD playlist/favorite | Có | Có |
| Search trực tiếp và offline | Có | Có |
| Provider timeout/429/schema đổi | Có | Có |
| Playback file được cấp phép | Có | Có |
| Official player fallback | Có | Có |
| Export/import JSON | Có | Có |
| Upgrade ứng dụng giữ dữ liệu | Có | Có |
| Hardware media controls | Khi triển khai | Khi triển khai |

Không coi build thành công trên một nền tảng là bằng chứng nền tảng còn lại hoạt động.

## 12. Kiểm thử provider không chính thức

RustyPipe phải đi sau `CatalogProvider`, tránh gọi trực tiếp ở UI. Khi YouTube thay đổi:

1. Integration test phát hiện schema/status lỗi, không gây crash.
2. Registry vô hiệu provider bằng flag cục bộ khi gặp lỗi liên tiếp.
3. App vẫn dùng được Library, Favorites và local music.
4. Nâng cấp provider qua bản cập nhật ứng dụng; không tải mã thực thi tùy ý từ Internet.
5. Không tự tăng request, đổi fingerprint hay giải CAPTCHA để tránh hạn chế của nguồn.

Cần kiểm tra giấy phép RustyPipe và tất cả dependencies trước khi phát hành bản nhị phân; cung cấp notice/source code khi giấy phép yêu cầu.

## 13. ADR (Architecture Decision Records)

| ADR | Quyết định | Lý do / hệ quả |
|---|---|---|
| ADR-001 | Tauri 2 cho cả hai nền tảng | Một frontend React, một Rust core; phải test Android WebView |
| ADR-002 | SQLite riêng từng thiết bị | Không backend, dễ offline; không có sync tự động |
| ADR-003 | RustyPipe chỉ qua adapter | API không chính thức dễ thay đổi; giảm coupling |
| ADR-004 | Metadata != Playback | Tránh nhầm ID với quyền phát; source-specific handling |
| ADR-005 | Không chèn quảng cáo của app | Kiểm soát được sản phẩm; không hứa xóa ads của YouTube/Spotify |
| ADR-006 | Export/import cho chia sẻ dữ liệu | Không cần server; thao tác thủ công |
| ADR-007 | Official player + local licensed audio | Fallback bền vững, giảm rủi ro chính sách |
| ADR-008 | Không scrape Spotify | Chính sách Spotify cấm crawl/scrape; cân nhắc API hợp lệ riêng |
| ADR-009 | Kính mờ là chất liệu chính; GlassCard cho 4 panel lớn, có CSS fallback | Yêu cầu giao diện mới của người dùng; dùng engine chung, nền tĩnh và cuộn độc lập; kiểm thử WebView/native khi tích hợp |
| ADR-010 | React 19 + Tailwind v4 khi tích hợp Liquid Glass | Đúng yêu cầu phiên bản thư viện, phải QA giao diện desktop và mobile |

## 14. Backlog kỹ thuật theo thứ tự

1. Tạo Tauri 2 React TS; chạy `tauri dev` trên Windows và `tauri android dev` trên thiết bị thật.
2. Setup structured logging, feature flags, lỗi domain và Tauri command boundary.
3. Setup SQLite migrations + repositories + bài test CRUD.
4. Dựng layout responsive theo UI_DESIGN.md, navigation, mini-player giả lập, theme tokens; kiểm thử 360px và 1366px.
5. Tạo `CatalogProvider` trait và `MockProvider` để test không lệ thuộc mạng.
6. Tích hợp RustyPipe metadata provider + normalize + cache + retry/backoff.
7. Tạo PlaybackDecision và LocalAudioAdapter; thử nghiệm embedded player hợp lệ.
8. Playlist/favorites/history, queue, backup.
9. Media controls / background playback native khi nguồn hỗ trợ.
10. Test packaging, signing, nâng cấp, license notice và source attribution.

## 15. Tham khảo chính thức / nguồn kỹ thuật

- Tauri 2: https://v2.tauri.app/
- SQL plugin: https://v2.tauri.app/plugin/sql/
- Mobile plugin development: https://v2.tauri.app/develop/plugins/develop-mobile/
- Android APK: https://v2.tauri.app/distribute/google-play/
- Windows installers: https://v2.tauri.app/distribute/windows-installer/
- Windows prerequisites: https://v2.tauri.app/start/prerequisites/
- RustyPipe: https://github.com/TeamPiped/rustypipe
- RustyPipe documentation: https://docs.rs/rustypipe/latest/rustypipe/
- YouTube API Services Developer Policies: https://developers.google.com/youtube/terms/developer-policies
- Spotify Developer Policy: https://developer.spotify.com/policy

> Phần native/provider/SQLite trong kiến trúc này là **bản thiết kế để triển khai**; frontend prototype đã có source chạy bằng Vite. Các chi tiết API thư viện và plugin phải được chốt phiên bản, compile, và kiểm thử trên cả APK và Windows trước khi tuyên bố tính năng đã hoạt động.


### Nguồn thiết kế UI (truy cập 19/12/2026)

- Liquid Glass UI: https://liquidglass.onemorethink.dev/
- Installation: https://liquidglass.onemorethink.dev/docs/installation
- Building a screen: https://liquidglass.onemorethink.dev/docs/layout
- Glass Card: https://liquidglass.onemorethink.dev/docs/card
- Glass Search: https://liquidglass.onemorethink.dev/docs/search
- Glass Tabs: https://liquidglass.onemorethink.dev/docs/tabs
- Glass Slider: https://liquidglass.onemorethink.dev/docs/slider
- Source code and license: https://github.com/bilalgursen/liquid-glass

> **Cập nhật giao diện:** Đen graphite là màu chính, ánh đỏ nhẹ; kính bezel viền bạc, panel bo 28px, thẻ album 23px/ảnh 16px. Dùng thêm RangeSlider upstream cho âm lượng. Chi tiết hiện trạng: [UI_DESIGN.md](./UI_DESIGN.md).
