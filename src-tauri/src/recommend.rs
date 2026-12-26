use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::{
    audius::Audius,
    catalog::{CacheSource, Catalog, Kind},
    model::{remote_track_id, soundcloud_id, video_id, Result, Track},
    soundcloud::SoundCloud,
    store::Store,
    youtube::YouTube,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeRecommendations {
    pub greeting: String,
    pub subtitle: String,
    pub shortcuts: Vec<Track>,
    pub discover: Vec<Track>,
    pub new_releases: Vec<Track>,
    pub source: CacheSource,
}

const NOISE_PHRASES: &[&str] = &[
    "speed up",
    "sped up",
    "lo fi",
    "bass boosted",
    "bass boost",
    "slowed reverb",
    "slowed and reverb",
    "nhac tre",
    "nhac viet",
    "tiktok trend",
    "tiktok hot",
    "full bass",
    "ban goc",
    "ban full",
    "live session",
];

// IMPORTANT: Never include "mono" (artist MONO) or single digits "1"/"2" ("Bài hát 1" vs "Bài hát 2").
const NOISE_WORDS: &[&str] = &[
    "official",
    "music",
    "video",
    "mv",
    "lyrics",
    "lyric",
    "audio",
    "visualizer",
    "remix",
    "remixed",
    "rmx",
    "cover",
    "live",
    "acoustic",
    "ver",
    "version",
    "feat",
    "ft",
    "featuring",
    "hd",
    "4k",
    "hq",
    "karaoke",
    "instrumental",
    "inst",
    "beat",
    "lofi",
    "chill",
    "slowed",
    "reverb",
    "speedup",
    "nightcore",
    "vinahouse",
    "vietmix",
    "nonstop",
    "mashup",
    "mixset",
    "mix",
    "8d",
    "boosted",
    "full",
    "edit",
    "flip",
    "bootleg",
    "vip",
    "cut",
    "short",
    "extended",
    "radio",
    "prod",
    "dj",
    "ost",
    "bgm",
    "tiktok",
    "trend",
    "trending",
    "deep",
    "house",
    "edm",
    "piano",
    "guitar",
    "unplugged",
    "original",
    "remastered",
    "deluxe",
    "stereo",
    "download",
];

const DERIVATIVE_KEYWORDS: &[&str] = &[
    "remix",
    "remixed",
    "rmx",
    "speed up",
    "sped up",
    "speedup",
    "slowed",
    "reverb",
    "nightcore",
    "vinahouse",
    "vietmix",
    "nonstop",
    "mashup",
    "cover",
    "8d",
    "bass boost",
    "bass boosted",
    "karaoke",
    "instrumental",
    "lofi",
    "lo fi",
    "bootleg",
    "flip",
    "edit",
];

const SEGMENT_DERIVATIVE_KEYWORDS: &[&str] = &[
    "remix",
    "rmx",
    "cover",
    "lofi",
    "lo fi",
    "speed",
    "sped",
    "slowed",
    "reverb",
    "vinahouse",
    "vietmix",
    "nightcore",
    "acoustic",
    "live",
    "mashup",
    "edit",
    "ver",
    "version",
    "dj",
    "prod",
    "mix",
    "beat",
    "karaoke",
    "instrumental",
    "bootleg",
    "flip",
    "8d",
    "nonstop",
];

pub fn fold_diacritics(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'à' | 'á' | 'ạ' | 'ả' | 'ã' | 'â' | 'ầ' | 'ấ' | 'ậ' | 'ẩ' | 'ẫ' | 'ă' | 'ằ' | 'ắ'
            | 'ặ' | 'ẳ' | 'ẵ' | 'ä' | 'å' | 'ā' => 'a',
            'đ' => 'd',
            'è' | 'é' | 'ẹ' | 'ẻ' | 'ẽ' | 'ê' | 'ề' | 'ế' | 'ệ' | 'ể' | 'ễ' | 'ë' | 'ē' => 'e',
            'ì' | 'í' | 'ị' | 'ỉ' | 'ĩ' | 'î' | 'ï' | 'ī' => 'i',
            'ò' | 'ó' | 'ọ' | 'ỏ' | 'õ' | 'ô' | 'ồ' | 'ố' | 'ộ' | 'ổ' | 'ỗ' | 'ơ' | 'ờ' | 'ớ'
            | 'ợ' | 'ở' | 'ỡ' | 'ö' | 'ø' | 'ō' => 'o',
            'ù' | 'ú' | 'ụ' | 'ủ' | 'ũ' | 'ư' | 'ừ' | 'ứ' | 'ự' | 'ử' | 'ữ' | 'û' | 'ü' | 'ū' => 'u',
            'ỳ' | 'ý' | 'ỵ' | 'ỷ' | 'ỹ' | 'ÿ' => 'y',
            'ç' => 'c',
            'ñ' => 'n',
            other => other,
        };
        out.push(mapped);
    }
    out
}

fn strip_bracket_groups(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut depth = 0u32;
    for ch in raw.chars() {
        match ch {
            '|' | '•' | '·' | '~' | '—' | '–' => {
                if depth == 0 {
                    break;
                }
            }
            '(' | '[' | '{' | '【' | '「' | '『' => {
                depth += 1;
            }
            ')' | ']' | '}' | '】' | '」' | '』' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    cleaned.push(' ');
                }
            }
            _ => {
                if depth == 0 {
                    cleaned.push(ch);
                }
            }
        }
    }
    cleaned
}

fn is_year_or_ver_noise(tok: &str) -> bool {
    if tok.len() == 4 && tok.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(year) = tok.parse::<u32>() {
            return (2015..=2029).contains(&year);
        }
    }
    if let Some(rest) = tok.strip_prefix("ver").or_else(|| tok.strip_prefix('v')) {
        if !rest.is_empty() && rest.len() <= 2 && rest.bytes().all(|b| b.is_ascii_digit()) {
            return true;
        }
    }
    false
}

fn normalize_segment_tokens(segment: &str) -> Vec<String> {
    let folded = fold_diacritics(segment);
    let mut spaced: String = folded
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    // Collapse whitespace so multi-word phrases match reliably.
    let collapsed = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut padded = format!(" {collapsed} ");
    for phrase in NOISE_PHRASES {
        let needle = format!(" {phrase} ");
        while padded.contains(&needle) {
            padded = padded.replace(&needle, " ");
        }
    }
    spaced.clear();
    let raw_tokens: Vec<&str> = padded.split_whitespace().collect();
    let mut kept: Vec<String> = Vec::with_capacity(raw_tokens.len());
    for tok in &raw_tokens {
        if NOISE_WORDS.contains(tok) {
            continue;
        }
        kept.push((*tok).to_owned());
    }
    if kept.len() > 1 {
        let without_years: Vec<String> = kept
            .iter()
            .filter(|t| !is_year_or_ver_noise(t))
            .cloned()
            .collect();
        if !without_years.is_empty() {
            kept = without_years;
        }
    }
    kept
}

fn has_segment_keyword(segment: &str, keywords: &[&str]) -> bool {
    let folded = fold_diacritics(segment);
    let normalized = format!(
        " {} ",
        folded
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { ' ' })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    );
    keywords
        .iter()
        .any(|kw| normalized.contains(&format!(" {kw} ")))
}

fn segment_matches_artist(segment: &str, artist_folded: &str) -> bool {
    if artist_folded.is_empty() {
        return false;
    }
    let seg_norm = fold_diacritics(segment)
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if seg_norm.is_empty() {
        return false;
    }
    let art_parts: Vec<String> = artist_folded
        .split([',', '&', '×'])
        .map(|p| {
            p.chars()
                .map(|c| if c.is_alphanumeric() { c } else { ' ' })
                .collect::<String>()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        })
        .filter(|p| p.len() >= 2)
        .collect();
    art_parts
        .iter()
        .any(|a| a == &seg_norm || (a.len() >= 4 && (seg_norm.contains(a.as_str()) || a.contains(seg_norm.as_str()))))
}

fn is_known_vn_artist_segment(segment: &str) -> bool {
    let folded = fold_diacritics(segment);
    let trimmed = folded.trim();
    if trimmed.starts_with("dj ") {
        return true;
    }
    VN_HINT_TOKENS
        .iter()
        .any(|tok| {
            let tf = fold_diacritics(tok);
            !tf.is_empty() && (trimmed == tf || (tf.len() >= 5 && trimmed.contains(&tf)))
        })
}

fn strip_inline_collab_remix(raw_segment: &str) -> String {
    let lower = fold_diacritics(raw_segment);
    for sep in [" x ", " ft ", " ft. ", " feat ", " feat. ", " prod ", " prod. "] {
        if let Some(pos) = lower.find(sep) {
            let tail = &lower[pos + sep.len()..];
            if has_segment_keyword(tail, SEGMENT_DERIVATIVE_KEYWORDS)
                || sep.contains("feat")
                || sep.contains("ft")
                || sep.contains("prod")
            {
                let byte_idx = raw_segment
                    .char_indices()
                    .nth(lower[..pos].chars().count())
                    .map(|(i, _)| i)
                    .unwrap_or(raw_segment.len());
                let head = raw_segment[..byte_idx].trim();
                if !head.is_empty() {
                    return head.to_owned();
                }
            }
        }
    }
    raw_segment.to_owned()
}

pub fn is_derivative_title(raw: &str) -> bool {
    has_segment_keyword(raw, DERIVATIVE_KEYWORDS)
}

pub fn canonical_song_key(title: &str, artist: &str) -> String {
    let no_brackets = strip_bracket_groups(title);
    let first_part = no_brackets.split("//").next().unwrap_or(&no_brackets).trim();
    let artist_folded = fold_diacritics(artist);

    let chosen = if let Some((left_raw, right_raw)) = first_part.split_once(" - ") {
        let left = left_raw.trim();
        let right = right_raw.trim();
        let left_tokens = normalize_segment_tokens(left);
        let right_tokens = normalize_segment_tokens(right);
        let right_is_derivative = has_segment_keyword(right, SEGMENT_DERIVATIVE_KEYWORDS);
        let left_is_artist = segment_matches_artist(left, &artist_folded)
            || (!right_is_derivative
                && !is_known_vn_artist_segment(right)
                && is_known_vn_artist_segment(left));
        let right_is_artist = segment_matches_artist(right, &artist_folded);

        if right_tokens.is_empty() || right_is_derivative || right_is_artist {
            left
        } else if left_is_artist || left_tokens.is_empty() {
            right
        } else {
            left
        }
    } else {
        first_part
    };

    let stripped = strip_inline_collab_remix(chosen);
    let tokens = normalize_segment_tokens(&stripped);
    if tokens.is_empty() {
        let fallback = normalize_segment_tokens(first_part);
        if fallback.is_empty() {
            fold_diacritics(title)
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect()
        } else {
            fallback.join(" ")
        }
    } else {
        tokens.join(" ")
    }
}

pub fn normalize_title_key(raw: &str) -> String {
    canonical_song_key(raw, "")
}

pub fn is_same_song_key(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let ta: Vec<&str> = a.split_whitespace().collect();
    let tb: Vec<&str> = b.split_whitespace().collect();
    let (short, long) = if ta.len() <= tb.len() {
        (&ta, &tb)
    } else {
        (&tb, &ta)
    };
    let diff = long.len().saturating_sub(short.len());
    if short.len() < 2 || diff == 0 || diff > 3 {
        return false;
    }
    let short_chars: usize = short.iter().map(|t| t.chars().count()).sum();
    if short_chars < 7 {
        return false;
    }
    long.starts_with(short.as_slice()) || long.ends_with(short.as_slice())
}

fn primary_artist(artist: &str) -> String {
    artist
        .split([',', '&', '×'])
        .next()
        .unwrap_or(artist)
        .trim()
        .to_lowercase()
}

fn has_vietnamese_diacritics(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(
            c,
            'đ' | 'Đ'
                | 'ă'
                | 'Ă'
                | 'ơ'
                | 'Ơ'
                | 'ư'
                | 'Ư'
                | 'ạ'
                | 'Ạ'
                | 'ậ'
                | 'Ậ'
                | 'ặ'
                | 'Ặ'
                | 'ẹ'
                | 'Ẹ'
                | 'ệ'
                | 'Ệ'
                | 'ị'
                | 'Ị'
                | 'ọ'
                | 'Ọ'
                | 'ộ'
                | 'Ộ'
                | 'ợ'
                | 'Ợ'
                | 'ụ'
                | 'Ụ'
                | 'ự'
                | 'Ự'
                | 'ỵ'
                | 'Ỵ'
                | 'ả'
                | 'Ả'
                | 'ẩ'
                | 'Ẩ'
                | 'ẳ'
                | 'Ẳ'
                | 'ẻ'
                | 'Ẻ'
                | 'ể'
                | 'Ể'
                | 'ỉ'
                | 'Ỉ'
                | 'ỏ'
                | 'Ỏ'
                | 'ổ'
                | 'Ổ'
                | 'ở'
                | 'Ở'
                | 'ủ'
                | 'Ủ'
                | 'ử'
                | 'Ử'
                | 'ỷ'
                | 'Ỷ'
                | 'ã'
                | 'Ã'
                | 'ẫ'
                | 'Ẫ'
                | 'ẵ'
                | 'Ẵ'
                | 'ẽ'
                | 'Ẽ'
                | 'ễ'
                | 'Ễ'
                | 'ĩ'
                | 'Ĩ'
                | 'õ'
                | 'Õ'
                | 'ỗ'
                | 'Ỗ'
                | 'ỡ'
                | 'Ỡ'
                | 'ũ'
                | 'Ũ'
                | 'ữ'
                | 'Ữ'
                | 'ỹ'
                | 'Ỹ'
                | 'ầ'
                | 'Ầ'
                | 'ấ'
                | 'Ấ'
                | 'ề'
                | 'Ề'
                | 'ế'
                | 'Ế'
                | 'ồ'
                | 'Ồ'
                | 'ố'
                | 'Ố'
        )
    })
}

const VN_HINT_TOKENS: &[&str] = &[
    "nhạc việt",
    "nhac viet",
    "v-pop",
    "vpop",
    "bolero",
    "sơn tùng",
    "son tung",
    "m-tp",
    "mono",
    "hieuthuhai",
    "tlinh",
    "wren evans",
    "soobin",
    "binz",
    "karik",
    "amee",
    "erik",
    "masew",
    "k-icm",
    "b ray",
    "justatee",
    "rhymastic",
    "low g",
    "obito",
    "mck",
    "grey d",
    "chillies",
    "mr. siro",
    "quan a.p",
    "quân a.p",
    "hoàng dũng",
    "đức phúc",
    "hòa minzy",
    "bích phương",
    "mỹ tâm",
    "tăng duy tân",
    "phương ly",
    "trúc nhân",
    "phan mạnh quỳnh",
    "bùi anh tuấn",
    "noo phước thịnh",
    "khắc việt",
    "lê bảo bình",
    "đạt g",
    "hoàng thùy linh",
    "thùy chi",
    "hương tràm",
    "bảo anh",
    "tóc tiên",
    "trung quân",
    "văn mai hương",
    "anh tú",
    "đức trường",
    "jack - j97",
    "vũ.",
];

fn has_vietnamese_hint(s: &str) -> bool {
    if has_vietnamese_diacritics(s) {
        return true;
    }
    let lower = s.to_lowercase();
    if VN_HINT_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return true;
    }
    // Match standalone short artist names like "min" carefully so English words like "minutes" don't match.
    lower
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| w == "min")
}

pub fn is_vietnamese_track(title: &str, artist: &str, _id: &str) -> bool {
    has_vietnamese_hint(title) || has_vietnamese_hint(artist)
}

fn diversify_tier(candidates: Vec<Track>, max_items: usize) -> Vec<Track> {
    let mut remaining = candidates;
    let mut result = Vec::with_capacity(max_items.min(remaining.len()));
    let mut artist_counts: HashMap<String, usize> = HashMap::new();
    let mut last_artist = String::new();

    while result.len() < max_items && !remaining.is_empty() {
        let pick_idx = remaining
            .iter()
            .position(|t| {
                let a = primary_artist(&t.artist);
                artist_counts.get(&a).copied().unwrap_or(0) < 2 && (a.is_empty() || a != last_artist)
            })
            .or_else(|| {
                remaining.iter().position(|t| {
                    let a = primary_artist(&t.artist);
                    artist_counts.get(&a).copied().unwrap_or(0) < 2
                })
            })
            .or(Some(0));
        let Some(idx) = pick_idx else { break };
        let item = remaining.remove(idx);
        let a = primary_artist(&item.artist);
        if !a.is_empty() {
            *artist_counts.entry(a.clone()).or_insert(0) += 1;
            last_artist = a;
        }
        result.push(item);
    }
    result
}

pub fn filter_and_diversify_radio(
    candidates: Vec<Track>,
    seed_title_key: Option<&str>,
    exclude_ids: &HashSet<String>,
    max_items: usize,
) -> Vec<Track> {
    filter_and_diversify_radio_with_lang(candidates, seed_title_key, exclude_ids, max_items, false)
}

pub fn filter_and_diversify_radio_with_lang(
    candidates: Vec<Track>,
    seed_title_key: Option<&str>,
    exclude_ids: &HashSet<String>,
    max_items: usize,
    prefer_vietnamese: bool,
) -> Vec<Track> {
    let exclude_keys: Vec<String> = seed_title_key
        .filter(|k| !k.is_empty())
        .map(|k| vec![k.to_owned()])
        .unwrap_or_default();
    filter_and_diversify_radio_strict(
        candidates,
        &exclude_keys,
        exclude_ids,
        max_items,
        prefer_vietnamese,
        false,
    )
}

pub fn filter_and_diversify_radio_strict(
    candidates: Vec<Track>,
    exclude_keys: &[String],
    exclude_ids: &HashSet<String>,
    max_items: usize,
    prefer_vietnamese: bool,
    prefer_clean_originals: bool,
) -> Vec<Track> {
    let ordered: Vec<Track> = if prefer_clean_originals {
        let mut clean = Vec::with_capacity(candidates.len());
        let mut deriv = Vec::new();
        for t in candidates {
            if is_derivative_title(&t.title) {
                deriv.push(t);
            } else {
                clean.push(t);
            }
        }
        clean.extend(deriv);
        clean
    } else {
        candidates
    };

    let mut seen_ids = HashSet::new();
    let mut seen_keys: Vec<String> = exclude_keys
        .iter()
        .filter(|k| !k.is_empty())
        .cloned()
        .collect();

    let mut filtered = Vec::new();
    for track in ordered {
        if exclude_ids.contains(&track.id) || !seen_ids.insert(track.id.clone()) {
            continue;
        }
        let key = canonical_song_key(&track.title, &track.artist);
        if !key.is_empty() && seen_keys.iter().any(|existing| is_same_song_key(existing, &key)) {
            continue;
        }
        if !key.is_empty() {
            seen_keys.push(key);
        }
        filtered.push(track);
    }

    if !prefer_vietnamese {
        return diversify_tier(filtered, max_items);
    }

    let mut vn_tier = Vec::new();
    let mut yt_other = Vec::new();
    let mut aud_other = Vec::new();
    for t in filtered {
        if is_vietnamese_track(&t.title, &t.artist, &t.id) {
            vn_tier.push(t);
        } else if t.id.starts_with("aud:") || t.id.starts_with("audius:") {
            aud_other.push(t);
        } else {
            yt_other.push(t);
        }
    }

    let vn_out = diversify_tier(vn_tier, max_items);
    if !vn_out.is_empty() {
        return vn_out;
    }

    let mut other_tier = yt_other;
    other_tier.extend(aud_other);
    diversify_tier(other_tier, max_items)
}

fn push_unique_song_key(keys: &mut Vec<String>, key: String) {
    if !key.is_empty() && !keys.iter().any(|k| is_same_song_key(k, &key)) {
        keys.push(key);
    }
}

pub fn pick_diverse_mix_seeds(
    affinity: &[(Track, f64)],
    skipped: &HashSet<String>,
    max_seeds: usize,
    rotate: bool,
) -> Vec<Track> {
    if max_seeds == 0 {
        return Vec::new();
    }
    let mut eligible: Vec<Track> = affinity
        .iter()
        .map(|(t, _)| t.clone())
        .filter(|t| {
            remote_track_id(&t.id)
                && !skipped.contains(&t.id)
                && !(t.id.starts_with("yt:") && t.duration > 720)
        })
        .collect();
    if rotate && eligible.len() >= 4 {
        eligible.rotate_left(1);
    }

    let mut seeds = Vec::with_capacity(max_seeds.min(eligible.len()));
    let mut used_artists: HashSet<String> = HashSet::new();
    let mut used_keys: Vec<String> = Vec::new();
    let mut used_ids: HashSet<String> = HashSet::new();

    // Pass 1: strictly 1 seed per primary artist + distinct canonical song.
    for track in &eligible {
        if seeds.len() >= max_seeds {
            break;
        }
        let a = primary_artist(&track.artist);
        let key = canonical_song_key(&track.title, &track.artist);
        if !a.is_empty() && used_artists.contains(&a) {
            continue;
        }
        if !key.is_empty() && used_keys.iter().any(|k| is_same_song_key(k, &key)) {
            continue;
        }
        if used_ids.insert(track.id.clone()) {
            if !a.is_empty() {
                used_artists.insert(a);
            }
            push_unique_song_key(&mut used_keys, key);
            seeds.push(track.clone());
        }
    }

    // Pass 2: if not enough distinct artists, fill remaining slots with distinct songs.
    for track in eligible {
        if seeds.len() >= max_seeds {
            break;
        }
        let key = canonical_song_key(&track.title, &track.artist);
        if used_ids.contains(&track.id) {
            continue;
        }
        if !key.is_empty() && used_keys.iter().any(|k| is_same_song_key(k, &key)) {
            continue;
        }
        used_ids.insert(track.id.clone());
        push_unique_song_key(&mut used_keys, key);
        seeds.push(track);
    }
    seeds
}

pub fn greeting_for_hour(hour: u8) -> (&'static str, &'static str) {
    match hour {
        5..=11 => (
            "Chào buổi sáng",
            "Giai điệu nhẹ nhàng đánh thức năng lượng đầu ngày.",
        ),
        12..=17 => (
            "Chào buổi chiều",
            "Chọn một bản nhạc hợp tâm trạng cho giờ làm việc.",
        ),
        18..=22 => (
            "Chào buổi tối",
            "Thư giãn với những giai điệu dành riêng cho bạn.",
        ),
        _ => (
            "Đêm muộn cùng DMusic",
            "Không gian âm nhạc lắng đọng dẫn lối đêm nay.",
        ),
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn related_tracks(
    catalog: &Catalog,
    audius: &Audius,
    soundcloud: &SoundCloud,
    store: &Store,
    seed_id: &str,
    seed_title: Option<&str>,
    seed_artist: Option<&str>,
    exclude_ids: &[String],
    exclude_titles: &[String],
    provider_enabled: bool,
) -> Result<Vec<Track>> {
    let mut excluded: HashSet<String> = exclude_ids.iter().cloned().collect();
    excluded.insert(seed_id.to_owned());
    if let Ok(skipped) = store.early_skipped_ids(200) {
        excluded.extend(skipped);
    }

    let saved_track = store.track_by_id(seed_id).ok().flatten();
    let title = seed_title
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| saved_track.as_ref().map(|t| t.title.clone()))
        .unwrap_or_default();
    let artist = seed_artist
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| saved_track.as_ref().map(|t| t.artist.clone()))
        .unwrap_or_default();

    let mut exclude_keys: Vec<String> = Vec::new();
    if !title.trim().is_empty() {
        push_unique_song_key(&mut exclude_keys, canonical_song_key(&title, &artist));
    }
    for raw_t in exclude_titles.iter().take(120) {
        if !raw_t.trim().is_empty() {
            push_unique_song_key(&mut exclude_keys, canonical_song_key(raw_t, ""));
        }
    }
    for ex_id in exclude_ids.iter().take(80) {
        if let Ok(Some(tr)) = store.track_by_id(ex_id) {
            push_unique_song_key(&mut exclude_keys, canonical_song_key(&tr.title, &tr.artist));
        }
    }

    let seed_is_vn = is_vietnamese_track(&title, &artist, seed_id);
    let prefer_clean_originals = !is_derivative_title(&title);
    let mut pool = Vec::new();
    if let Some(sc_id) = soundcloud_id(seed_id) {
        if let Ok(related) = soundcloud.related(store, sc_id).await {
            pool.extend(related);
        }
        // Second-hop SoundCloud expansion when aggressive remix/duplicate filtering leaves < 8 distinct songs.
        let initial_sc = filter_and_diversify_radio_strict(
            pool.clone(),
            &exclude_keys,
            &excluded,
            20,
            seed_is_vn,
            prefer_clean_originals,
        );
        if initial_sc.len() < 8 {
            let mut hop_ids = Vec::new();
            for t in &initial_sc {
                if let Some(hop_sc_id) = soundcloud_id(&t.id) {
                    if hop_sc_id != sc_id {
                        hop_ids.push(hop_sc_id.to_owned());
                        if hop_ids.len() >= 2 {
                            break;
                        }
                    }
                }
            }
            for hop_sc_id in hop_ids {
                if let Ok(more_sc) = soundcloud.related(store, &hop_sc_id).await {
                    pool.extend(more_sc);
                }
            }
        }
    }
    let mut diversified = filter_and_diversify_radio_strict(
        pool.clone(),
        &exclude_keys,
        &excluded,
        20,
        seed_is_vn,
        prefer_clean_originals,
    );

    if provider_enabled && diversified.len() < 8 {
        if let Some(vid) = video_id(seed_id) {
            if let Ok(radio) = catalog.radio(store, vid).await {
                pool.extend(radio);
            }
        } else if !title.trim().is_empty() {
            let query = format!("{title} {artist}").trim().to_owned();
            if let Ok(found) = catalog.search(store, query, Kind::Tracks, false).await {
                if let Some(match_vid) = found.tracks.iter().find_map(|t| video_id(&t.id)) {
                    if let Ok(radio) = catalog.radio(store, match_vid).await {
                        pool.extend(radio);
                    }
                }
            }
        }
        diversified = filter_and_diversify_radio_strict(
            pool.clone(),
            &exclude_keys,
            &excluded,
            20,
            seed_is_vn,
            prefer_clean_originals,
        );
    }

    if diversified.len() < 8 {
        let mut fallback = Vec::new();
        let primary = artist.split([',', '&', '×']).next().unwrap_or("").trim().to_owned();
        if provider_enabled {
            if !primary.is_empty() {
                let q = if seed_is_vn {
                    format!("{primary} nhạc Việt")
                } else {
                    primary.clone()
                };
                if let Ok(found) = catalog.search(store, q, Kind::Tracks, false).await {
                    fallback.extend(found.tracks);
                }
            }
            if diversified.len() + fallback.len() < 12 {
                if let Ok(charts) = catalog.charts(store, false).await {
                    fallback.extend(charts.tracks);
                }
            }
            if seed_is_vn {
                let vn_count = diversified
                    .iter()
                    .chain(fallback.iter())
                    .filter(|t| is_vietnamese_track(&t.title, &t.artist, &t.id))
                    .count();
                if vn_count < 8 {
                    if let Ok(vpop) = catalog
                        .search(store, "V-Pop thịnh hành".into(), Kind::Tracks, false)
                        .await
                    {
                        fallback.extend(vpop.tracks);
                    }
                }
            }
        }

        if !provider_enabled || diversified.len() + fallback.len() < 4 {
            if !primary.is_empty() {
                if let Ok(audius_res) = audius.list(store, primary, false).await {
                    fallback.extend(audius_res.tracks);
                }
            }
            if !(seed_is_vn && provider_enabled) && diversified.len() + fallback.len() < 8 {
                if let Ok(audius_trend) = audius.list(store, String::new(), false).await {
                    fallback.extend(audius_trend.tracks);
                }
            }
        }

        let mut combined_raw = pool;
        combined_raw.extend(fallback);
        diversified = filter_and_diversify_radio_strict(
            combined_raw.clone(),
            &exclude_keys,
            &excluded,
            20,
            seed_is_vn,
            prefer_clean_originals,
        );
        if diversified.is_empty() && !combined_raw.is_empty() {
            diversified = filter_and_diversify_radio_strict(
                combined_raw,
                &exclude_keys,
                &excluded,
                20,
                false,
                prefer_clean_originals,
            );
        }
    }

    let _ = store.upsert_tracks(&diversified);
    Ok(diversified)
}

pub async fn home_recommendations(
    catalog: &Catalog,
    audius: &Audius,
    soundcloud: &SoundCloud,
    yt: &YouTube,
    store: &Store,
    local_hour: u8,
    provider_enabled: bool,
    refresh: bool,
) -> Result<HomeRecommendations> {
    let hour = local_hour.min(23);
    let revision = store.history_revision()?;
    // v4 isolates provider state and uses canonical song dedup + diverse seeds.
    let cache_key = format!("home_rec:v4:{revision}:{hour}:{}", if provider_enabled { 1 } else { 0 });
    if !refresh {
        if let Ok(Some((json, true))) = store.cache_get(&cache_key) {
            if let Ok(mut cached) = serde_json::from_str::<HomeRecommendations>(&json) {
                if store.history_revision()? == revision {
                    cached.source = CacheSource::Cache;
                    return Ok(cached);
                }
            }
        }
    }

    let (greeting, subtitle) = greeting_for_hour(hour);
    let skipped = store.early_skipped_ids(200).unwrap_or_default();
    let affinity = store.ranked_affinity_tracks(hour, 24).unwrap_or_default();

    let mut charts_tracks = Vec::new();
    if provider_enabled {
        if let Ok(res) = catalog.charts(store, refresh).await {
            charts_tracks = res.tracks;
        }
    }
    let audius_tracks = audius
        .list(store, String::new(), false)
        .await
        .map(|r| r.tracks)
        .unwrap_or_default();

    // 1. Shortcuts (Nghe lại nhanh): top affinity tracks, canonical song dedup + max 2 per artist
    let mut shortcuts = Vec::new();
    let mut shortcut_seen = HashSet::new();
    let mut shortcut_keys: Vec<String> = Vec::new();
    let mut shortcut_artist_counts: HashMap<String, usize> = HashMap::new();
    for track in affinity
        .iter()
        .map(|(t, _)| t)
        .chain(charts_tracks.iter())
        .chain(audius_tracks.iter())
    {
        if shortcuts.len() >= 8 {
            break;
        }
        if skipped.contains(&track.id) || shortcut_seen.contains(&track.id) {
            continue;
        }
        let artist_key = primary_artist(&track.artist);
        if !artist_key.is_empty() && shortcut_artist_counts.get(&artist_key).copied().unwrap_or(0) >= 2 {
            continue;
        }
        let tk = canonical_song_key(&track.title, &track.artist);
        if !tk.is_empty() && shortcut_keys.iter().any(|k| is_same_song_key(k, &tk)) {
            continue;
        }
        shortcut_seen.insert(track.id.clone());
        push_unique_song_key(&mut shortcut_keys, tk);
        if !artist_key.is_empty() {
            *shortcut_artist_counts.entry(artist_key).or_insert(0) += 1;
        }
        shortcuts.push(track.clone());
    }

    // 2. Discover Mix (diverse artist seeds, skip long videos >12m, rotate on refresh)
    let seeds = pick_diverse_mix_seeds(&affinity, &skipped, 4, refresh);
    let has_sc_seed = seeds.iter().any(|s| soundcloud_id(&s.id).is_some());
    let seeds_mostly_derivative = !seeds.is_empty()
        && seeds.iter().filter(|s| is_derivative_title(&s.title)).count() * 2 > seeds.len();

    let mut exploit_pool = Vec::new();
    let mut seed_excludes: Vec<String> = seeds.iter().map(|t| t.id.clone()).collect();
    seed_excludes.extend(shortcut_seen.iter().cloned());
    seed_excludes.extend(skipped.iter().cloned());
    let mut seed_exclude_titles: Vec<String> = shortcuts
        .iter()
        .chain(seeds.iter())
        .map(|t| t.title.clone())
        .collect();

    for seed in &seeds {
        if let Ok(rel) = related_tracks(
            catalog,
            audius,
            soundcloud,
            store,
            &seed.id,
            Some(&seed.title),
            Some(&seed.artist),
            &seed_excludes,
            &seed_exclude_titles,
            provider_enabled,
        )
        .await
        {
            for item in rel.into_iter().take(5) {
                seed_excludes.push(item.id.clone());
                seed_exclude_titles.push(item.title.clone());
                exploit_pool.push(item);
            }
        }
    }

    let mut explore_pool = Vec::new();
    let mut seen_discover_ids: HashSet<String> = skipped.clone();
    for s in &seeds {
        seen_discover_ids.insert(s.id.clone());
    }
    seen_discover_ids.extend(shortcut_seen.iter().cloned());
    let user_prefers_vn = seeds.is_empty()
        || seeds
            .iter()
            .filter(|s| is_vietnamese_track(&s.title, &s.artist, &s.id))
            .count()
            * 2
            >= seeds.len();

    let mut explore_source: Vec<Track> = if !charts_tracks.is_empty() {
        charts_tracks.clone()
    } else {
        Vec::new()
    };
    if has_sc_seed || !provider_enabled {
        if let Ok(sc_home) = soundcloud.home(store, false).await {
            explore_source.extend(sc_home.tracks);
        }
    }
    if explore_source.is_empty() {
        explore_source.extend(audius_tracks.clone());
    }
    for t in &explore_source {
        if !seen_discover_ids.contains(&t.id) {
            explore_pool.push(t.clone());
        }
    }

    // Interleave 3 exploit : 1 explore
    let mut combined_discover = Vec::new();
    let mut ei = 0;
    let mut xi = 0;
    while combined_discover.len() < 36 && (ei < exploit_pool.len() || xi < explore_pool.len()) {
        for _ in 0..3 {
            if ei < exploit_pool.len() {
                combined_discover.push(exploit_pool[ei].clone());
                ei += 1;
            }
        }
        if xi < explore_pool.len() {
            combined_discover.push(explore_pool[xi].clone());
            xi += 1;
        }
    }
    let mut blocked_discover_keys = shortcut_keys.clone();
    for s in &seeds {
        push_unique_song_key(&mut blocked_discover_keys, canonical_song_key(&s.title, &s.artist));
    }
    let mut discover = filter_and_diversify_radio_strict(
        combined_discover.clone(),
        &blocked_discover_keys,
        &seen_discover_ids,
        16,
        user_prefers_vn,
        !seeds_mostly_derivative,
    );
    if user_prefers_vn && discover.len() < 6 {
        discover = filter_and_diversify_radio_strict(
            combined_discover,
            &blocked_discover_keys,
            &seen_discover_ids,
            16,
            false,
            !seeds_mostly_derivative,
        );
    }

    // 3. New Releases (deduped against shortcuts & discover by canonical song key)
    let mut new_releases = Vec::new();
    let mut nr_seen = HashSet::new();
    let mut nr_keys = blocked_discover_keys.clone();
    for t in &discover {
        nr_seen.insert(t.id.clone());
        push_unique_song_key(&mut nr_keys, canonical_song_key(&t.title, &t.artist));
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let cutoff = now - 28 * 86_400;

    if let Ok(subs) = store.list_subscriptions() {
        if !subs.is_empty() {
            if let Ok(feed) = yt.subscriptions_feed(store, false, false).await {
                let mut music_vids = Vec::new();
                for v in feed.videos {
                    if v.is_live || v.duration < 60 || v.duration > 600 {
                        continue;
                    }
                    if let Some(pub_at) = v.published_at {
                        if pub_at < cutoff {
                            continue;
                        }
                    }
                    let id = format!("yt:{}", v.id);
                    if skipped.contains(&id) || shortcut_seen.contains(&id) || !nr_seen.insert(id.clone()) {
                        continue;
                    }
                    let tk = canonical_song_key(&v.title, &v.channel_name);
                    if !tk.is_empty() && nr_keys.iter().any(|k| is_same_song_key(k, &tk)) {
                        continue;
                    }
                    push_unique_song_key(&mut nr_keys, tk);
                    music_vids.push(Track {
                        id,
                        title: v.title,
                        artist: v.channel_name,
                        image: v.thumbnail,
                        duration: v.duration,
                        album: "Mới phát hành".into(),
                    });
                    if music_vids.len() >= 8 {
                        break;
                    }
                }
                let _ = store.upsert_tracks(&music_vids);
                new_releases.extend(music_vids);
            }
        }
    }

    if new_releases.len() < 6 && provider_enabled {
        let top_artists = store.top_artists(2).unwrap_or_default();
        for artist in top_artists {
            if new_releases.len() >= 10 {
                break;
            }
            if let Ok(found) = catalog.search(store, artist, Kind::Tracks, false).await {
                for t in found.tracks.into_iter().take(4) {
                    if skipped.contains(&t.id) || shortcut_seen.contains(&t.id) || !nr_seen.insert(t.id.clone()) {
                        continue;
                    }
                    let tk = canonical_song_key(&t.title, &t.artist);
                    if !tk.is_empty() && nr_keys.iter().any(|k| is_same_song_key(k, &tk)) {
                        continue;
                    }
                    push_unique_song_key(&mut nr_keys, tk);
                    new_releases.push(t);
                }
            }
        }
    }
    if new_releases.len() < 6 {
        for t in charts_tracks.iter() {
            if new_releases.len() >= 8 {
                break;
            }
            if skipped.contains(&t.id) || shortcut_seen.contains(&t.id) || !nr_seen.insert(t.id.clone()) {
                continue;
            }
            let tk = canonical_song_key(&t.title, &t.artist);
            if !tk.is_empty() && nr_keys.iter().any(|k| is_same_song_key(k, &tk)) {
                continue;
            }
            push_unique_song_key(&mut nr_keys, tk);
            new_releases.push(t.clone());
        }
    }

    let mut result = HomeRecommendations {
        greeting: greeting.into(),
        subtitle: subtitle.into(),
        shortcuts,
        discover,
        new_releases,
        source: CacheSource::Live,
    };

    let mut to_save = Vec::new();
    to_save.extend(result.shortcuts.iter().cloned());
    to_save.extend(result.discover.iter().cloned());
    to_save.extend(result.new_releases.iter().cloned());
    // A clear may have completed during any await above. Validate inside the
    // same write transaction as the cache insert, never with a check-then-write.
    let stored = serde_json::to_string(&result).ok().and_then(|json| {
        store.cache_home_if_current(revision, &cache_key, &json, &to_save).ok()
    });
    let current = match stored {
        Some(current) => current,
        None => store.history_revision()? == revision, // caching remains best effort
    };
    if !current {
        result.shortcuts.clear();
        result.discover.clear();
        result.new_releases.clear();
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(id: &str, title: &str, artist: &str) -> Track {
        Track {
            id: id.into(),
            title: title.into(),
            artist: artist.into(),
            image: String::new(),
            duration: 200,
            album: String::new(),
        }
    }

    #[test]
    fn normalize_title_matches_variants_and_separates_different_songs() {
        let base = normalize_title_key("Nơi Này Có Anh");
        assert_eq!(base, normalize_title_key("Nơi Này Có Anh (Official MV)"));
        assert_eq!(base, normalize_title_key("Nơi Này Có Anh - Lofi Cover"));
        assert_eq!(base, normalize_title_key("Nơi Này Có Anh [Lyrics Video]"));
        assert_ne!(base, normalize_title_key("Lạc Trôi"));
    }

    #[test]
    fn radio_filter_drops_same_title_skips_and_interleaves_artists() {
        let candidates = vec![
            mk("ytm:1", "Nơi Này Có Anh (Remix)", "Artist A"),
            mk("ytm:2", "Song Two", "Artist B"),
            mk("ytm:3", "Song Three", "Artist B"),
            mk("ytm:4", "Song Four", "Artist B"),
            mk("ytm:5", "Song Five", "Artist C"),
            mk("ytm:6", "Skipped Track", "Artist D"),
        ];
        let mut exclude = HashSet::new();
        exclude.insert("ytm:6".to_string());
        let seed_key = normalize_title_key("Nơi Này Có Anh");
        let out = filter_and_diversify_radio(candidates, Some(&seed_key), &exclude, 10);
        assert!(!out.iter().any(|t| t.id == "ytm:1"));
        assert!(!out.iter().any(|t| t.id == "ytm:6"));
        // Artist B should not appear back-to-back before Artist C
        assert_eq!(out[0].artist, "Artist B");
        assert_eq!(out[1].artist, "Artist C");
    }

    #[test]
    fn detects_vietnamese_tracks_including_english_titled_vpop() {
        assert!(is_vietnamese_track("Nàng Thơ", "Hoàng Dũng", "ytm:1"));
        assert!(is_vietnamese_track("SUPERCAR", "Sơn Tùng M-TP", "ytm:2"));
        assert!(is_vietnamese_track("Waiting For You", "MONO", "ytm:3"));
        assert!(!is_vietnamese_track("Blinding Lights", "The Weeknd", "ytm:4"));
        assert!(!is_vietnamese_track("Str8 MissiLLz Mix", "@iLLPeTiLL", "aud:5"));
    }

    #[test]
    fn vietnamese_seed_drops_english_drift_tracks() {
        let mut candidates = Vec::new();
        for i in 1..=9 {
            candidates.push(mk(
                &format!("ytm:vn{i}"),
                &format!("Bản Tình Ca Số {i}"),
                &format!("Ca Sĩ {i}"),
            ));
        }
        candidates.push(mk("ytm:en1", "Midnight City", "M83"));
        candidates.push(mk("aud:en2", "Str8 MissiLLz Mix", "@iLLPeTiLL"));
        candidates.push(mk("ytm:en3", "Coldplay Viva", "Coldplay"));

        let out = filter_and_diversify_radio_with_lang(
            candidates,
            None,
            &HashSet::new(),
            20,
            true,
        );
        assert_eq!(out.len(), 9);
        assert!(out
            .iter()
            .all(|t| is_vietnamese_track(&t.title, &t.artist, &t.id)));
    }

    #[test]
    fn english_seed_preserves_english_tracks() {
        let candidates = vec![
            mk("ytm:en1", "Blinding Lights", "The Weeknd"),
            mk("ytm:en2", "Levitating", "Dua Lipa"),
            mk("ytm:vn1", "Nàng Thơ", "Hoàng Dũng"),
        ];
        let out = filter_and_diversify_radio_with_lang(
            candidates,
            None,
            &HashSet::new(),
            10,
            false,
        );
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].id, "ytm:en1");
    }

    #[test]
    fn soundcloud_canonical_dedup_catches_cross_artist_and_remix_variants() {
        let base = canonical_song_key("Nơi Này Có Anh", "Sơn Tùng M-TP");
        assert_eq!(base, "noi nay co anh");
        assert_eq!(base, canonical_song_key("Sơn Tùng M-TP - Nơi Này Có Anh", "Nhạc Trẻ 24h"));
        assert_eq!(base, canonical_song_key("Noi Nay Co Anh (Speed Up)", "Random Uploader"));
        assert_eq!(base, canonical_song_key("Nơi Này Có Anh x Masew Remix", "Masew Fans"));
        assert_eq!(base, canonical_song_key("Nơi Này Có Anh - DJ Nam Vinahouse 2026", "DJ Nam"));
        assert_eq!(base, canonical_song_key("Nơi Này Có Anh [Slowed + Reverb]", "Lofi Zone"));
        assert!(is_same_song_key(&base, &canonical_song_key("Nơi Này Có Anh Triple D", "Triple D")));

        // Distinct songs must remain distinct (single digits, MONO artist, CJK, distinct modifiers)
        assert_ne!(
            canonical_song_key("Bài hát 1", "Ca sĩ A"),
            canonical_song_key("Bài hát 2", "Ca sĩ A")
        );
        assert!(!is_same_song_key(
            &canonical_song_key("Mưa", "Ca sĩ A"),
            &canonical_song_key("Mưa Đêm", "Ca sĩ A")
        ));
        assert_ne!(
            canonical_song_key("春", "Artist"),
            canonical_song_key("夏", "Artist")
        );
        assert_eq!(canonical_song_key("Waiting For You", "MONO"), "waiting for you");
    }

    #[test]
    fn radio_strict_prefers_clean_original_and_drops_duplicates() {
        let candidates = vec![
            mk("sc:1", "Cắt Đôi Nỗi Sầu (DJ Remix 2026)", "Uploader 1"),
            mk("sc:2", "Tăng Duy Tân - Cắt Đôi Nỗi Sầu", "Uploader 2"),
            mk("sc:3", "Bên Trên Tầng Lầu (Speed Up)", "Uploader 3"),
            mk("sc:4", "Bên Trên Tầng Lầu", "Tăng Duy Tân"),
            mk("sc:5", "Nàng Thơ", "Hoàng Dũng"),
        ];
        let exclude_keys = vec![canonical_song_key("Cắt Đôi Nỗi Sầu", "Tăng Duy Tân")];
        let out = filter_and_diversify_radio_strict(
            candidates,
            &exclude_keys,
            &HashSet::new(),
            10,
            true,
            true,
        );
        let ids: Vec<&str> = out.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids.len(), 2);
        assert!(ids.contains(&"sc:4"), "clean original must beat Speed Up variant");
        assert!(!ids.contains(&"sc:3"), "Speed Up variant of same song must be dropped");
        assert!(ids.contains(&"sc:5"));
    }

    #[test]
    fn pick_diverse_mix_seeds_diversifies_artists_skips_long_videos_and_rotates() {
        let mut long_yt = mk("yt:longvid1234", "Podcast Dài", "Host");
        long_yt.duration = 3600;
        let affinity = vec![
            (long_yt, 20.0),
            (mk("ytm:aaaaaaaaaa1", "Bài A1", "Nghệ sĩ A"), 10.0),
            (mk("ytm:aaaaaaaaaa2", "Bài A2", "Nghệ sĩ A"), 9.0),
            (mk("sc:100000001", "Bài B1", "Nghệ sĩ B"), 8.0),
            (mk("ytm:cccccccccc1", "Bài C1", "Nghệ sĩ C"), 7.0),
            (mk("ytm:dddddddddd1", "Bài D1", "Nghệ sĩ D"), 6.0),
        ];
        let seeds0 = pick_diverse_mix_seeds(&affinity, &HashSet::new(), 4, false);
        assert_eq!(
            seeds0.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            vec!["ytm:aaaaaaaaaa1", "sc:100000001", "ytm:cccccccccc1", "ytm:dddddddddd1"]
        );

        let seeds1 = pick_diverse_mix_seeds(&affinity, &HashSet::new(), 4, true);
        assert_eq!(seeds1[0].id, "ytm:aaaaaaaaaa2", "refresh rotates seed order");
        assert_eq!(seeds1.len(), 4);
    }
}
