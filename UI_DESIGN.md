# DMusic — giao diện hiện tại (v0.2 Liquid Glass & Widgets)

Người dùng yêu cầu giao diện đẹp và ảo hơn, nghiên cứu kỹ và áp dụng sâu toàn bộ hiệu ứng Liquid Glass thật từ [Liquid Glass UI](https://liquidglass.onemorethink.dev/) trên cả máy tính, điện thoại và hệ thống widget.

## Tổng quan kiến trúc thị giác

- **Nguồn upstream nguyên bản (`src/components/liquid-glass/`)**: Đã cài đủ 38 file qua `scripts/install-glass.mjs` từ `https://liquidglass.onemorethink.dev/r/liquid-glass.json` (giấy phép MIT, không sửa mã shader gốc). Bao gồm: `GlassCard`, `GlassButton`, `GlassActionButton` (nút giọt nước hợp nhất), `GlassButtonGroup`, `GlassTabs` + `GlassLens`, `GlassBadge`, `GlassInput`, `GlassSearch` (giọt nước đa tầng), `GlassPopover`, `GlassMenu`, `GlassDialog`, `GlassAccordion`, `GlassToaster`, `GlassCounter`, `RangeSlider`, `Switch` và `sweepPage` (sóng ánh sáng WebGL2 Distortion Wave).
- **Nền Aurora thuần DOM (`src/components/AuroraBackdrop.tsx`)**: Thiết kế tối ưu cho `dom-snapshot.ts` — chỉ dùng nhiều lớp `radial-gradient`, khối cầu ánh sáng sắc nét, vòng tròn mảnh và ảnh bìa `crossOrigin="anonymous"` làm mờ biên bằng `mask-image`, **không** dùng `filter: blur()` hay `transform: rotate()` để thấu kính WebGL2 khúc xạ thực rõ nét.
- **3 chủ đề Aura với sóng khúc xạ `sweepPage`**: `Crimson Obsidian`, `Prism Aurora`, `Solar Velvet` — chuyển đổi bằng dải nút màu trên thanh topbar hoặc trong Cài đặt.
- **Thông số quang học (tinh chỉnh trực tiếp trong Studio Widget & lưu `localStorage`)**:
  - 4 panel vỏ chính (`.glass-panel`): `GlassCard` bezel, `blur: 9–12px`, `refraction: 1.85`, `dispersion: 0.28`, `rimShine: 0.72`, `saturation: 1.65`, `cursorLight: true`, `optics.dark` ghi đè trực tiếp để giữ độ trong suốt khúc xạ mà vẫn đảm bảo tương phản chữ.
  - Card Widget (`.glass-widget-card`): `blur: 3–4px`, `refraction` × 1.2, `dispersion` × 1.45, `rimShine: 0.88`, `zoom: 1.03`, `live` khi bật **Kính động trực tiếp**.

## Hệ thống Widget (Desktop & Mobile)

- **`HomeWidgetDeck` (Trang chủ)**: 3 widget Bento trên máy tính / băng chuyền vuốt ngang trên điện thoại đặt trên nền ánh sáng lụa đồng bộ với bài hát và chủ đề Aura (đã bỏ dải pill cầu vồng chạy): Trình phát nhanh kèm `AudioSpectrum`, Nhịp nghe & Tâm trạng (`GlassCounter` + vòng tiến độ SVG), và Preset EQ / Hẹn giờ tắt nhạc.
- **`WidgetStudioPage` (Tab Widget)**: Xem trước 4 kích cỡ widget (`2×2` đĩa nhạc xoay, `4×2` trình phát có `AudioSpectrum` & `GlassRangeSlider`, `4×4` cảm hứng & hàng đợi, và `Taskbar / Lockscreen Pill`), chọn 4 phông nền khúc xạ trầm sang trọng (`Ánh đêm`, `Cực quang`, `Bìa nhạc`, `Khói tím`) cùng **Phòng tinh chỉnh quang học** (`refraction`, `dispersion`, `clarity`, `liveGlass`, `floatingWidget`) tự lưu `localStorage`.
- **Tối ưu độ mượt 60–120fps**: Toàn bộ widget tĩnh dùng `live={false}` (không chạy lại `drawDom()` mỗi frame khi nghỉ), kích hoạt `setGlassTempo("quick")` (chuyển động lò xo 200–250ms), `FloatingMusicWidget` kéo thả bằng GPU `translate3d` và chỉ bật `live` trong lúc đang kéo, `contain: layout style` trên các vùng cuộn, và tắt bớt các `GlassBadge` marquee chạy nền trùng lặp.
- **`FloatingMusicWidget`**: Mini-player kính lỏng nổi kéo thả (`setPointerCapture`), ghim trên mọi màn hình, chuyển đổi chế độ **Pill ↔ Card**, tự kẹp trong khung nhìn để không tràn ngang ở mọi kích thước `320px–2560px`.

## Lưu ý kỹ thuật & Kiểm thử

- CSS reset (`* { box-sizing: border-box; }`, `body`, `button`, `img`...) đặt trong `@layer base` của `src/styles.css` để không ghi đè utility classes Tailwind v4 (`box-content`, `p-4`...) mà `GlassActionButton` và các component upstream sử dụng.
- Hỗ trợ đầy đủ `prefers-reduced-motion` và công tắc **Giảm hiệu ứng** bằng kính mờ CSS + native controls.
- Đã xác thực qua `npm run build` (`tsc -b && vite build`), `npm run test:ui` (Playwright pass toàn bộ luồng từ `320px` đến `2560px` + WebGL2 fallback + Audio WAV playback/EQ) và `npm run check:ui` (26/26 ảnh loaded, 0 lỗi, 0 overflow).

Nguồn: [Liquid Glass UI](https://liquidglass.onemorethink.dev/), [Mã nguồn upstream](https://github.com/bilalgursen/liquid-glass), [Unsplash](https://unsplash.com/), [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro), [Lucide](https://lucide.dev/).
