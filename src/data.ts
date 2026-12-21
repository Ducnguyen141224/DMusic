export const photo = (id: string, w = 800) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=85`;

export const art = {
  placeholder: "/dmusic-icon.png",
  city: photo("photo-1519501025264-65ba15a82390", 1600),
  night: photo("photo-1519608487953-e999c86e7455", 900),
  mountain: photo("photo-1519681393784-d120267933ba", 900),
  live: photo("photo-1470225620780-dba8ba36b745", 900),
  sea: photo("photo-1518837695005-2083093ee35b", 900),
  forest: photo("photo-1441974231531-c6227db76b6e", 900),
  sunset: photo("photo-1472120435266-53107fd0c44a", 900),
  concert: photo("photo-1516450360452-9312f5e86fc7", 900),
};

export interface Track {
  id: string;
  title: string;
  artist: string;
  image: string;
  duration: number;
  album: string;
  url?: string;
  accent?: string;
  mood?: string;
  bpm?: number;
  lyricsHint?: string[];
  syncedLyrics?: string;
}

export const tracks: Track[] = [
  {
    id: "demo-1",
    title: "Chúng Ta Của Tương Lai",
    artist: "Sơn Tùng M-TP",
    image: art.city,
    duration: 249,
    album: "Chúng Ta Của Tương Lai",
    accent: "#ff4f73",
    mood: "Đêm thành phố · Neon",
    bpm: 112,
    lyricsHint: [
      "Ánh đèn trải dài trên con phố khuya",
      "Từng nhịp bass khẽ chạm qua lớp kính mờ",
      "Giai điệu ở lại giữa khoảng trời tĩnh lặng",
    ],
    syncedLyrics: `[00:00.00] Ánh đèn trải dài trên con phố khuya
[00:04.20] Từng nhịp bass khẽ chạm qua lớp kính mờ
[00:08.60] Liệu mai sau ta có còn chung lối đi
[00:13.40] Giữa thành phố rực rỡ ánh neon đêm
[00:18.00] Giữ lại khoảnh khắc này trong từng thanh âm
[00:23.50] Giai điệu ở lại giữa khoảng trời tĩnh lặng`,
  },
  {
    id: "demo-2",
    title: "Bước Qua Mùa Cô Đơn",
    artist: "Vũ.",
    image: art.forest,
    duration: 278,
    album: "Một Vạn Năm",
    accent: "#4dd5a8",
    mood: "Indie · Lắng đọng",
    bpm: 78,
    lyricsHint: [
      "Gió đi qua tán lá chậm hơn một nhịp",
      "Ánh sáng vỡ nhẹ trên mặt nước yên bình",
      "Một chút cô đơn vừa đủ để lắng nghe",
    ],
    syncedLyrics: `[00:00.00] Mùa thu đi qua hàng cây lặng lẽ
[00:05.00] Gió đi qua tán lá chậm hơn một nhịp
[00:10.50] Ánh sáng vỡ nhẹ trên mặt nước yên bình
[00:16.20] Một chút cô đơn vừa đủ để lắng nghe`,
  },
  {
    id: "demo-3",
    title: "Có Em",
    artist: "Madihu, Low G",
    image: art.sunset,
    duration: 216,
    album: "Có Em",
    accent: "#ff9a52",
    mood: "Chill · Hoàng hôn",
    bpm: 94,
    lyricsHint: [
      "Màu trời ngả cam phía cuối chân mây",
      "Nhạc vang lên dịu nhẹ như hơi thở chiều",
      "Thời gian trôi chậm lại trong khung hình này",
    ],
    syncedLyrics: `[00:00.00] Màu trời ngả cam phía cuối chân mây
[00:04.80] Nhạc vang lên dịu nhẹ như hơi thở chiều
[00:09.90] Chẳng cần vội vàng giữa dòng người qua
[00:15.00] Thời gian trôi chậm lại trong khung hình này`,
  },
  {
    id: "demo-4",
    title: "Tháng Tư Là Lời Nói Dối Của Em",
    artist: "Hà Anh Tuấn",
    image: art.mountain,
    duration: 315,
    album: "Tháng Tư",
    accent: "#6aa8ff",
    mood: "Ballad · Bầu trời sao",
    bpm: 72,
    lyricsHint: [
      "Đỉnh núi chìm trong ánh sao xanh thẳm",
      "Từng nốt piano rơi giữa màn sương đêm",
      "Ký ức sáng lên như dải ngân hà xa",
    ],
    syncedLyrics: `[00:00.00] Đỉnh núi chìm trong ánh sao xanh thẳm
[00:05.20] Từng nốt piano rơi giữa màn sương đêm
[00:10.80] Ký ức sáng lên như dải ngân hà xa
[00:16.50] Tháng tư về cùng những điều chưa kịp nói`,
  },
  {
    id: "demo-5",
    title: "Nàng Thơ",
    artist: "Hoàng Dũng",
    image: art.sea,
    duration: 254,
    album: "25",
    accent: "#42d4f5",
    mood: "Acoustic · Biển đêm",
    bpm: 84,
    lyricsHint: [
      "Sóng ánh sáng lan ra trên nền kính trong",
      "Từng lời hát vang xa giữa không gian rộng",
      "Lắng lại để nghe rõ nhịp tim của đêm",
    ],
    syncedLyrics: `[00:00.00] Sóng ánh sáng lan ra trên nền kính trong
[00:04.50] Từng lời hát vang xa giữa không gian rộng
[00:09.40] Em không là nàng thơ nhưng lại hóa giai điệu
[00:14.80] Lắng lại để nghe rõ nhịp tim của đêm`,
  },
  {
    id: "demo-6",
    title: "Một Đêm Say",
    artist: "Thịnh Suy",
    image: art.night,
    duration: 178,
    album: "Một Đêm Say",
    accent: "#c26dff",
    mood: "Lofi · Ánh tím",
    bpm: 88,
    lyricsHint: [
      "Phố đêm lấp lánh sau ô cửa xe",
      "Giai điệu lặp lại nhẹ tênh và phóng khoáng",
      "Cứ để âm thanh dẫn lối về miền tự do",
    ],
    syncedLyrics: `[00:00.00] Phố đêm lấp lánh sau ô cửa xe
[00:04.20] Giai điệu lặp lại nhẹ tênh và phóng khoáng
[00:08.80] Khi đôi môi còn vương chút men nồng say
[00:13.60] Cứ để âm thanh dẫn lối về miền tự do`,
  },
];

export interface Collection {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  color: string;
  word: string;
  type: "music" | "chill";
}

export const collections: Collection[] = [
  {
    id: "night",
    title: "Đêm thành phố",
    subtitle: "Một chút nhạc, một chút suy tư.",
    image: art.city,
    color: "#e6395b",
    word: "Đêm phố",
    type: "chill",
  },
  {
    id: "vpop",
    title: "V-Pop hôm nay",
    subtitle: "Những giai điệu Việt bạn yêu.",
    image: art.concert,
    color: "#ff5c47",
    word: "V-Pop",
    type: "music",
  },
  {
    id: "indie",
    title: "Indie Việt",
    subtitle: "Lạ mà quen. Nhẹ mà sâu.",
    image: art.forest,
    color: "#2ea87e",
    word: "Indie",
    type: "music",
  },
  {
    id: "lofi",
    title: "Lofi một mình",
    subtitle: "Chậm lại giữa những bộn bề.",
    image: art.night,
    color: "#8f5bff",
    word: "Lofi",
    type: "chill",
  },
  {
    id: "acoustic",
    title: "Acoustic chill",
    subtitle: "Mộc mạc theo cách của bạn.",
    image: art.sunset,
    color: "#f08c3b",
    word: "Acoustic",
    type: "chill",
  },
  {
    id: "ocean",
    title: "Đi trốn",
    subtitle: "Để tâm trí đi thật xa.",
    image: art.sea,
    color: "#2ca6d4",
    word: "Đi trốn",
    type: "chill",
  },
];

export type AuraThemeId = "crimson" | "prism" | "velvet";

export interface AuraOrb {
  left: string;
  top: string;
  size: number;
  background: string;
  opacity: number;
}

export interface AuraTheme {
  id: AuraThemeId;
  name: string;
  subtitle: string;
  base: string;
  accent: string;
  accentSoft: string;
  swatchColors: [string, string, string];
  sweepColors: [string, string, string, string];
  gradients: string[];
  orbs: AuraOrb[];
  glassTint: string;
}

export const AURA_THEMES: Record<AuraThemeId, AuraTheme> = {
  crimson: {
    id: "crimson",
    name: "Crimson Obsidian",
    subtitle: "Đen obsidian · Ánh hồng ngọc",
    base: "#07070b",
    accent: "#ff4769",
    accentSoft: "#ff8fa3",
    swatchColors: ["#120911", "#b81f47", "#ff6d89"],
    sweepColors: ["#5a0c23", "#d62952", "#ff6284", "#ffc2d0"],
    gradients: [
      "radial-gradient(ellipse 68% 62% at 14% 18%, rgba(255, 58, 102, 0.34) 0%, rgba(168, 22, 62, 0.14) 36%, transparent 72%)",
      "radial-gradient(ellipse 62% 58% at 86% 24%, rgba(124, 92, 255, 0.24) 0%, rgba(72, 42, 168, 0.1) 38%, transparent 72%)",
      "radial-gradient(ellipse 58% 55% at 62% 88%, rgba(255, 110, 96, 0.22) 0%, rgba(180, 32, 68, 0.08) 40%, transparent 72%)",
      "radial-gradient(ellipse 46% 42% at 32% 76%, rgba(64, 196, 255, 0.14) 0%, transparent 68%)",
    ],
    orbs: [
      {
        left: "6%",
        top: "12%",
        size: 260,
        background: "radial-gradient(circle, rgba(255,71,105,0.48) 0%, rgba(255,71,105,0.08) 55%, transparent 74%)",
        opacity: 0.9,
      },
      {
        left: "72%",
        top: "6%",
        size: 320,
        background: "radial-gradient(circle, rgba(138,92,255,0.38) 0%, rgba(138,92,255,0.06) 56%, transparent 75%)",
        opacity: 0.85,
      },
      {
        left: "44%",
        top: "62%",
        size: 290,
        background: "radial-gradient(circle, rgba(255,120,88,0.34) 0%, rgba(255,58,102,0.08) 52%, transparent 74%)",
        opacity: 0.8,
      },
      {
        left: "20%",
        top: "74%",
        size: 170,
        background: "radial-gradient(circle, rgba(96,210,255,0.34) 0%, transparent 72%)",
        opacity: 0.72,
      },
    ],
    glassTint: "#0e0c14",
  },
  prism: {
    id: "prism",
    name: "Prism Aurora",
    subtitle: "Cực quang xanh lam · Tán sắc ngọc",
    base: "#050912",
    accent: "#3cc8ff",
    accentSoft: "#8ae5ff",
    swatchColors: ["#071324", "#2f7bff", "#34e8c4"],
    sweepColors: ["#0b2f7a", "#2587ff", "#3de5d0", "#c9fff7"],
    gradients: [
      "radial-gradient(ellipse 68% 60% at 18% 16%, rgba(44, 152, 255, 0.34) 0%, rgba(22, 82, 210, 0.14) 38%, transparent 72%)",
      "radial-gradient(ellipse 60% 56% at 84% 26%, rgba(52, 232, 196, 0.28) 0%, rgba(18, 130, 140, 0.12) 40%, transparent 72%)",
      "radial-gradient(ellipse 56% 52% at 60% 86%, rgba(154, 92, 255, 0.26) 0%, rgba(62, 34, 160, 0.1) 40%, transparent 72%)",
      "radial-gradient(ellipse 46% 42% at 28% 78%, rgba(255, 92, 168, 0.16) 0%, transparent 68%)",
    ],
    orbs: [
      {
        left: "8%",
        top: "14%",
        size: 290,
        background: "radial-gradient(circle, rgba(56,162,255,0.46) 0%, rgba(56,162,255,0.08) 54%, transparent 74%)",
        opacity: 0.9,
      },
      {
        left: "70%",
        top: "10%",
        size: 310,
        background: "radial-gradient(circle, rgba(52,232,196,0.42) 0%, rgba(24,148,176,0.08) 54%, transparent 75%)",
        opacity: 0.88,
      },
      {
        left: "42%",
        top: "64%",
        size: 260,
        background: "radial-gradient(circle, rgba(160,96,255,0.38) 0%, transparent 72%)",
        opacity: 0.8,
      },
      {
        left: "82%",
        top: "66%",
        size: 180,
        background: "radial-gradient(circle, rgba(255,96,176,0.3) 0%, transparent 72%)",
        opacity: 0.72,
      },
    ],
    glassTint: "#08101c",
  },
  velvet: {
    id: "velvet",
    name: "Solar Velvet",
    subtitle: "Hổ phách chiều tà · Nhung tím",
    base: "#0b0710",
    accent: "#ff8c42",
    accentSoft: "#ffc288",
    swatchColors: ["#1a0d16", "#cf3c6e", "#ffaa4c"],
    sweepColors: ["#53184d", "#d93d64", "#ff9638", "#ffe4a8"],
    gradients: [
      "radial-gradient(ellipse 68% 60% at 16% 18%, rgba(255, 140, 66, 0.32) 0%, rgba(208, 62, 82, 0.14) 38%, transparent 72%)",
      "radial-gradient(ellipse 60% 56% at 86% 22%, rgba(196, 72, 212, 0.28) 0%, rgba(108, 32, 140, 0.12) 40%, transparent 72%)",
      "radial-gradient(ellipse 56% 52% at 54% 88%, rgba(255, 76, 128, 0.25) 0%, transparent 72%)",
      "radial-gradient(ellipse 42% 38% at 28% 76%, rgba(255, 206, 92, 0.16) 0%, transparent 68%)",
    ],
    orbs: [
      {
        left: "10%",
        top: "10%",
        size: 270,
        background: "radial-gradient(circle, rgba(255,148,70,0.44) 0%, rgba(255,88,92,0.08) 54%, transparent 74%)",
        opacity: 0.9,
      },
      {
        left: "72%",
        top: "14%",
        size: 300,
        background: "radial-gradient(circle, rgba(202,78,224,0.4) 0%, transparent 72%)",
        opacity: 0.85,
      },
      {
        left: "46%",
        top: "62%",
        size: 280,
        background: "radial-gradient(circle, rgba(255,78,128,0.36) 0%, transparent 74%)",
        opacity: 0.82,
      },
      {
        left: "20%",
        top: "74%",
        size: 165,
        background: "radial-gradient(circle, rgba(255,214,102,0.32) 0%, transparent 72%)",
        opacity: 0.72,
      },
    ],
    glassTint: "#120c14",
  },
};

export const AURA_THEME_LIST = Object.values(AURA_THEMES);

export type WidgetWallpaperId =
  | "midnight-silk"
  | "deep-aurora"
  | "album-aura"
  | "velvet-dusk";

export interface WidgetWallpaper {
  id: WidgetWallpaperId;
  label: string;
  background: string;
  useTrackArt?: boolean;
  discs: Array<{
    left: string;
    top: string;
    size: number;
    color: string;
  }>;
}

export const WIDGET_WALLPAPERS: WidgetWallpaper[] = [
  {
    id: "midnight-silk",
    label: "Ánh đêm",
    background:
      "radial-gradient(ellipse 75% 68% at 14% 18%, rgba(255, 62, 108, 0.42) 0%, rgba(145, 22, 62, 0.2) 38%, transparent 74%), radial-gradient(ellipse 68% 66% at 86% 24%, rgba(114, 82, 232, 0.36) 0%, rgba(56, 34, 128, 0.14) 42%, transparent 74%), radial-gradient(ellipse 64% 58% at 54% 92%, rgba(255, 112, 148, 0.24) 0%, transparent 72%), linear-gradient(145deg, #0b0812 0%, #160d1e 52%, #0a0b14 100%)",
    discs: [
      {
        left: "6%",
        top: "-8%",
        size: 240,
        color:
          "radial-gradient(circle, rgba(255, 76, 120, 0.52) 0%, rgba(255, 76, 120, 0.08) 56%, transparent 74%)",
      },
      {
        left: "64%",
        top: "14%",
        size: 280,
        color:
          "radial-gradient(circle, rgba(132, 92, 255, 0.44) 0%, rgba(132, 92, 255, 0.08) 58%, transparent 75%)",
      },
      {
        left: "30%",
        top: "60%",
        size: 230,
        color:
          "radial-gradient(circle, rgba(226, 206, 245, 0.24) 0%, transparent 72%)",
      },
    ],
  },
  {
    id: "deep-aurora",
    label: "Cực quang",
    background:
      "radial-gradient(ellipse 76% 64% at 18% 16%, rgba(44, 152, 255, 0.42) 0%, rgba(18, 72, 190, 0.18) 40%, transparent 74%), radial-gradient(ellipse 70% 62% at 84% 26%, rgba(56, 214, 196, 0.34) 0%, rgba(20, 112, 134, 0.14) 42%, transparent 74%), radial-gradient(ellipse 60% 56% at 56% 90%, rgba(146, 98, 255, 0.28) 0%, transparent 72%), linear-gradient(145deg, #050a16 0%, #091529 52%, #0c0d1f 100%)",
    discs: [
      {
        left: "4%",
        top: "8%",
        size: 260,
        color:
          "radial-gradient(circle, rgba(56, 178, 255, 0.48) 0%, rgba(56, 178, 255, 0.06) 58%, transparent 75%)",
      },
      {
        left: "60%",
        top: "44%",
        size: 270,
        color:
          "radial-gradient(circle, rgba(56, 224, 204, 0.42) 0%, rgba(56, 224, 204, 0.06) 58%, transparent 75%)",
      },
      {
        left: "40%",
        top: "-10%",
        size: 220,
        color:
          "radial-gradient(circle, rgba(162, 108, 255, 0.38) 0%, transparent 74%)",
      },
    ],
  },
  {
    id: "album-aura",
    label: "Bìa nhạc",
    useTrackArt: true,
    background:
      "linear-gradient(145deg, #090810 0%, #141020 55%, #090910 100%)",
    discs: [
      {
        left: "10%",
        top: "6%",
        size: 260,
        color:
          "radial-gradient(circle, rgba(255, 255, 255, 0.16) 0%, transparent 72%)",
      },
      {
        left: "68%",
        top: "52%",
        size: 260,
        color:
          "radial-gradient(circle, rgba(255, 92, 132, 0.24) 0%, transparent 72%)",
      },
    ],
  },
  {
    id: "velvet-dusk",
    label: "Khói tím",
    background:
      "radial-gradient(ellipse 74% 66% at 16% 18%, rgba(255, 132, 78, 0.36) 0%, rgba(190, 56, 86, 0.16) 40%, transparent 74%), radial-gradient(ellipse 68% 62% at 86% 24%, rgba(188, 86, 224, 0.34) 0%, rgba(92, 30, 126, 0.14) 42%, transparent 74%), radial-gradient(ellipse 58% 54% at 50% 88%, rgba(255, 86, 132, 0.24) 0%, transparent 72%), linear-gradient(145deg, #0e0812 0%, #1c1020 52%, #0e0a14 100%)",
    discs: [
      {
        left: "8%",
        top: "4%",
        size: 240,
        color:
          "radial-gradient(circle, rgba(255, 148, 84, 0.44) 0%, rgba(255, 86, 118, 0.08) 56%, transparent 74%)",
      },
      {
        left: "66%",
        top: "18%",
        size: 270,
        color:
          "radial-gradient(circle, rgba(196, 92, 232, 0.42) 0%, transparent 74%)",
      },
      {
        left: "34%",
        top: "58%",
        size: 230,
        color:
          "radial-gradient(circle, rgba(255, 108, 148, 0.32) 0%, transparent 72%)",
      },
    ],
  },
];

export type EqPresetId = "original" | "bass" | "vocal" | "night";

export interface EqPreset {
  id: EqPresetId;
  label: string;
  bass: number;
  mid: number;
  treble: number;
}

export const EQ_PRESETS: EqPreset[] = [
  { id: "original", label: "Nguyên bản", bass: 0, mid: 0, treble: 0 },
  { id: "bass", label: "Bass sâu", bass: 7, mid: -1, treble: 2 },
  { id: "vocal", label: "Vocal rõ", bass: -2, mid: 5, treble: 3 },
  { id: "night", label: "Đêm khuya", bass: 4, mid: -2, treble: -3 },
];

export type WidgetKind =
  | "player"
  | "compact"
  | "vinyl"
  | "queue"
  | "sound"
  | "lyrics"
  | "mix";

export type WidgetPackId = "chill" | "minimal" | "full" | "clear";

export interface WidgetAppearance {
  opacity: number;
  blur: number;
  cornerRadius: number;
  showQuickPicks: boolean;
  showSpectrum: boolean;
}

export const DEFAULT_WIDGET_APPEARANCE: WidgetAppearance = {
  opacity: 0.82,
  blur: 28,
  cornerRadius: 26,
  showQuickPicks: true,
  showSpectrum: true,
};

export const time = (n: number) => {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  return `${Math.floor(safe / 60)}:${String(Math.floor(safe % 60)).padStart(2, "0")}`;
};
