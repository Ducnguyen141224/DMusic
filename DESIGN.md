---
name: DMusic
description: Không gian nghe nhạc tối, bí ẩn với kính lỏng và sắc đỏ burgundy.
colors:
  accent: "#f15b65"
  background: "#060608"
  surface: "#14151a"
  text: "#f2edef"
  muted: "#a4a8b3"
  line: "rgba(255, 255, 255, 0.075)"
  burgundy: "#37101e"
  focus: "#fc9fab"
typography:
  display:
    fontFamily: '"Be Vietnam Pro", sans-serif'
    fontSize: "clamp(28px, 2.75vw, 45px)"
    fontWeight: 750
    lineHeight: 1.25
    letterSpacing: "-1.5px"
  title:
    fontFamily: '"Be Vietnam Pro", sans-serif'
    fontSize: "18px"
    fontWeight: 650
  label:
    fontFamily: '"Be Vietnam Pro", sans-serif'
    fontSize: "14px"
    fontWeight: 600
rounded:
  cover: "16px"
  card: "23px"
  panel: "28px"
  player: "28px"
  pill: "100px"
spacing:
  control-gap: "8px"
  control-inline: "20px"
  player-gap: "20px"
components:
  button-clear:
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "40px"
  search:
    rounded: "30px"
    height: "45px"
    padding: "0 8px 0 17px"
  track-row:
    rounded: "6px"
    padding: "9px 6px"
---

# Design System: DMusic

## Overview

**Creative North Star: "Không gian nghe nhạc tối và bí ẩn"**

Giao diện khám phá nhạc lấy cảm hứng từ Spotify theo yêu cầu người dùng. **Đen graphite chiếm chủ đạo; đỏ chỉ hắt sáng nhẹ ở nền và làm điểm nhấn.** Kính mờ trên các panel chính có mép bezel khúc xạ, phản chiếu bạc mảnh và hệ bo góc mềm theo định hướng iPhone. Không phủ đỏ/tím toàn bề mặt.

**Key Characteristics:**

- Đen graphite làm chính, ánh đỏ giới hạn và điểm nhấn đỏ.
- Artwork dẫn nhịp, chữ tiếng Việt rõ ràng.
- Kính mờ làm chất liệu chính, có chế độ giảm hiệu ứng giữ nguyên ngôn ngữ kính.

## Colors

### Primary

Đỏ hồng `accent` chỉ hành động và trạng thái quan trọng; burgundy tạo ánh sáng nền trầm.

### Neutral

`background` là nền ứng dụng; `surface` là mặt nền phụ; `text` dành cho nội dung chính, `muted` cho metadata; `line` phân lớp nhẹ. `focus` giữ vị trí bàn phím dễ nhận biết.

**The Accent Rule.** Giữ đỏ làm điểm nhấn trên nền tối; không thay bằng mint của đặc tả cũ.

## Typography

Be Vietnam Pro dùng cho cả tiêu đề, nội dung và điều khiển, fallback sans-serif. Display dành cho hero; title cho tiêu đề khối; label cho điều khiển. Metadata thường nhỏ hơn, theo CSS từng thành phần; đây chưa phải một thang cỡ chữ được chuẩn hóa hoàn chỉnh. Màn rộng có override tiêu đề, không ép một cỡ chữ cố định ở mọi viewport.

## Layout

Desktop chia sidebar / nội dung / bảng bên phải, player kéo ngang phía dưới. Lưới cơ sở là (252px / linh hoạt / 302px), hàng (78px / linh hoạt / 101px), có override theo viewport. Bảng phải ẩn khi thiếu chỗ; mobile chuyển sang điều hướng dưới và mini-player. Breakpoint hiện có: 370, 760, 1050, 1250, 1400 và 1600px. Các vùng danh sách cuộn độc lập.

## Elevation & Depth

Nền Aurora thuần DOM (`AuroraBackdrop.tsx`) với nhiều lớp `radial-gradient`, khối cầu sáng, vòng tròn lăng kính và ảnh bìa `crossOrigin="anonymous"` mờ biên bằng `mask-image` tạo nguồn sáng thực cho `dom-snapshot.ts`. Bốn panel chính (`.glass-panel`) dùng `GlassCard` upstream (`blur: 9–12px`, `refraction: 1.85`, `dispersion: 0.28`, `rimShine: 0.72`, `saturation: 1.65`, `cursorLight: true`, `optics.dark` ghi đè trực tiếp). Widget (`.glass-widget-card`) dùng `blur: 3–4px`, `zoom: 1.03`, khúc xạ và tán sắc cao hơn trên dải sáng `data-glass-marquee`. Toàn bộ bộ component upstream từ `liquidglass.onemorethink.dev` được dùng trực tiếp (`GlassButton`, `GlassActionButton`, `GlassButtonGroup`, `GlassTabs`, `GlassBadge`, `GlassInput`, `GlassSearch`, `GlassPopover`, `GlassMenu`, `GlassDialog`, `GlassAccordion`, `GlassToaster`, `GlassCounter`, `RangeSlider`, `Switch`, `sweepPage`). Chế độ giảm hiệu ứng và `prefers-reduced-motion` fallback sạch sang kính CSS và native controls.

**Glass-first material.** Kính lỏng WebGL2 đảm nhận các bề mặt chính, widget nổi và điều khiển nổi bật; giữ chữ sắc nét (`>= 11px`, tương phản cao trên `GlassTabs` sáng với chữ tối). Không phủ kính WebGL lên từng hàng bài hát lặp lại.

## Shapes

Bo góc đồng tâm: panel/player desktop 28px; hero 24px; thẻ album 23px, padding 7px và ảnh bên trong 16px; hàng recent 18px, ảnh 12px. Mobile: panel 25px, mini-player 24px, dock 27px; ảnh bìa và thumbnail 11–15px. Nút kính dạng viên thuốc, nút icon tròn. Dùng `corner-shape: squircle` khi trình duyệt hỗ trợ và radius làm fallback.

## Components

- **Buttons:** GlassButton upstream ở chế độ thường; fallback CSS có chiều cao 32/40/48/64px theo size. Hover đổi màu chữ, focus hiển thị outline; disabled giảm opacity.
- **Inputs:** ô tìm kiếm dạng viên thuốc, nền gradient mờ; focus-within đổi nền và viền. Không dùng blur để thay nhãn nhập liệu.
- **Navigation / chips:** sidebar desktop, điều hướng đáy mobile; GlassTabs thể hiện lựa chọn, fallback có radiogroup và điều hướng mũi tên.
- **Cards:** artwork vuông, ảnh giảm saturation; hover phóng nhẹ ảnh và hiện nút phát. Ảnh minh họa hiện tại không phải bìa album thật.
- **Track rows:** hàng gọn, hover nâng nhẹ nền; tên bài và metadata tách cấp.
- **Player:** GlassCard upstream đen graphite cố định trong bố cục, chứa thông tin bài, điều khiển, timeline và RangeSlider âm lượng; mobile rút gọn, CSS fallback khi giảm hiệu ứng.

## Do's and Don'ts

### Do:

- Do giữ bố cục khám phá nhạc quen thuộc và phân cấp chữ rõ.
- Do giữ focus bàn phím và chế độ giảm hiệu ứng.
- Do phân biệt ảnh minh họa với artwork chính thức.

### Don't:

- Don't đổi palette sang mint hoặc xanh đen của đặc tả cũ.
- Don't phủ kính WebGL lên mọi hàng bài hát.
- Don't sao chép logo hoặc artwork thương hiệu Spotify.
