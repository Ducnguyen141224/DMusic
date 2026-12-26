#[cfg(any(target_os = "android", test))]
use serde::Deserialize;
use serde::Serialize;
use tauri::AppHandle;
#[cfg(any(desktop, target_os = "android"))]
use tauri::Emitter;

use crate::model::{AppError, Result};

#[cfg(target_os = "android")]
const ANDROID_UPDATE_MANIFEST_URL: &str =
    "https://github.com/Ducnguyen141224/DMusic/releases/latest/download/android-latest.json";
#[cfg(target_os = "android")]
const ALLOWED_RELEASE_PREFIX: &str =
    "https://github.com/Ducnguyen141224/DMusic/releases/download/";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub notes: String,
    pub pub_date: Option<String>,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    pub platform: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    pub status: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub stage: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
    pub message: String,
}

#[cfg(any(target_os = "android", test))]
#[derive(Debug, Clone, Deserialize)]
struct AndroidArtifact {
    url: String,
    sha256: String,
}

#[cfg(any(target_os = "android", test))]
#[derive(Debug, Deserialize)]
struct AndroidManifest {
    version: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    pub_date: Option<String>,
    url: String,
    sha256: String,
    #[serde(default)]
    artifacts: std::collections::HashMap<String, AndroidArtifact>,
}

#[cfg(target_os = "android")]
fn current_android_abi() -> &'static str {
    #[cfg(target_arch = "aarch64")]
    {
        "arm64-v8a"
    }
    #[cfg(target_arch = "x86_64")]
    {
        "x86_64"
    }
    #[cfg(target_arch = "arm")]
    {
        "armeabi-v7a"
    }
    #[cfg(target_arch = "x86")]
    {
        "x86"
    }
    #[cfg(not(any(
        target_arch = "aarch64",
        target_arch = "x86_64",
        target_arch = "arm",
        target_arch = "x86"
    )))]
    {
        "universal"
    }
}

#[cfg(any(target_os = "android", test))]
fn resolve_android_artifact(manifest: &AndroidManifest, abi: &str) -> Option<(String, String)> {
    if let Some(artifact) = manifest.artifacts.get(abi) {
        return Some((artifact.url.clone(), artifact.sha256.clone()));
    }
    if manifest.artifacts.is_empty() || manifest.url.ends_with("_universal.apk") {
        return Some((manifest.url.clone(), manifest.sha256.clone()));
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PrereleasePart {
    Num(u64),
    Alpha(String),
}

impl Ord for PrereleasePart {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        match (self, other) {
            (Self::Num(a), Self::Num(b)) => a.cmp(b),
            (Self::Num(_), Self::Alpha(_)) => std::cmp::Ordering::Less,
            (Self::Alpha(_), Self::Num(_)) => std::cmp::Ordering::Greater,
            (Self::Alpha(a), Self::Alpha(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PrereleasePart {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedSemver {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Vec<PrereleasePart>,
}

impl Ord for ParsedSemver {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                (true, true) => std::cmp::Ordering::Equal,
                // Stable release is newer than any prerelease of the same core version.
                (true, false) => std::cmp::Ordering::Greater,
                (false, true) => std::cmp::Ordering::Less,
                (false, false) => self.prerelease.cmp(&other.prerelease),
            })
    }
}

impl PartialOrd for ParsedSemver {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

fn parse_semver(raw: &str) -> Option<ParsedSemver> {
    let trimmed = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let without_build = trimmed.split('+').next().unwrap_or(trimmed);
    let (core, pre_opt) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let mut prerelease = Vec::new();
    if let Some(pre) = pre_opt {
        if pre.is_empty() {
            return None;
        }
        for seg in pre.split('.') {
            if seg.is_empty() {
                return None;
            }
            if seg.bytes().all(|b| b.is_ascii_digit()) {
                prerelease.push(PrereleasePart::Num(seg.parse::<u64>().ok()?));
            } else {
                prerelease.push(PrereleasePart::Alpha(seg.to_owned()));
            }
        }
    }
    Some(ParsedSemver {
        major,
        minor,
        patch,
        prerelease,
    })
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

#[cfg(target_os = "android")]
fn valid_sha256(hex: &str) -> bool {
    hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit())
}

#[tauri::command]
pub fn get_app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn check_app_update(app: AppHandle) -> Result<UpdateInfo> {
    let current = app.package_info().version.to_string();
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|_| AppError::ProviderUnavailable)?;
        let update = updater.check().await.map_err(|e| {
            eprintln!("Update check failed: {e}");
            AppError::ProviderUnavailable
        })?;
        if let Some(update) = update {
            let latest = update.version.clone();
            return Ok(UpdateInfo {
                available: is_newer_version(&current, &latest),
                current_version: current,
                latest_version: latest,
                notes: update.body.clone().unwrap_or_default(),
                pub_date: update.date.map(|d| d.to_string()),
                download_url: Some(update.download_url.to_string()),
                sha256: None,
                platform: "windows",
            });
        }
        Ok(UpdateInfo {
            available: false,
            current_version: current.clone(),
            latest_version: current,
            notes: String::new(),
            pub_date: None,
            download_url: None,
            sha256: None,
            platform: "windows",
        })
    }
    #[cfg(target_os = "android")]
    {
        let manifest = fetch_android_manifest().await?;
        let available = is_newer_version(&current, &manifest.version);
        Ok(UpdateInfo {
            available,
            current_version: current,
            latest_version: manifest.version,
            notes: manifest.notes,
            pub_date: manifest.pub_date,
            download_url: Some(manifest.url),
            sha256: Some(manifest.sha256.to_ascii_lowercase()),
            platform: "android",
        })
    }
    #[cfg(not(any(desktop, target_os = "android")))]
    {
        Ok(UpdateInfo {
            available: false,
            current_version: current.clone(),
            latest_version: current,
            notes: String::new(),
            pub_date: None,
            download_url: None,
            sha256: None,
            platform: "other",
        })
    }
}

#[cfg(target_os = "android")]
async fn fetch_android_manifest() -> Result<AndroidManifest> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|_| AppError::ProviderUnavailable)?;
    let resp = client
        .get(ANDROID_UPDATE_MANIFEST_URL)
        .header("User-Agent", "DMusic-Android-Updater")
        .send()
        .await
        .map_err(|_| AppError::ProviderUnavailable)?;
    if !resp.status().is_success() {
        return Err(AppError::ProviderUnavailable);
    }
    let mut manifest: AndroidManifest = resp.json().await.map_err(|_| AppError::ProviderUnavailable)?;
    let (resolved_url, resolved_sha256) =
        resolve_android_artifact(&manifest, current_android_abi()).ok_or(AppError::InvalidInput)?;
    if !resolved_url.starts_with(ALLOWED_RELEASE_PREFIX) || !valid_sha256(&resolved_sha256) {
        return Err(AppError::InvalidInput);
    }
    manifest.url = resolved_url;
    manifest.sha256 = resolved_sha256;
    Ok(manifest)
}

#[cfg(any(target_os = "android", test))]
fn verify_file_sha256(path: &std::path::Path, expected_hex: &str) -> bool {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => hasher.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    digest.eq_ignore_ascii_case(expected_hex)
}

#[cfg(any(target_os = "android", test))]
fn cleanup_apk_files_except(dir: &std::path::Path, keep: Option<&std::path::Path>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if keep.is_some_and(|k| k == path) {
            continue;
        }
        if path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("apk"))
        {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(any(target_os = "android", test))]
fn cleanup_apk_files_in(dir: &std::path::Path) {
    cleanup_apk_files_except(dir, None);
}

#[cfg(target_os = "android")]
pub fn cleanup_cached_apks(app: &AppHandle) {
    use tauri::Manager;
    if let Ok(cache_dir) = app.path().app_cache_dir() {
        cleanup_apk_files_in(&cache_dir.join("updates"));
    }
}

#[tauri::command]
pub async fn install_app_update(app: AppHandle) -> Result<UpdateInstallResult> {
    let current = app.package_info().version.to_string();
    #[cfg(desktop)]
    {
        use std::sync::{
            atomic::{AtomicU64, Ordering},
            Arc,
        };
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|_| AppError::ProviderUnavailable)?;
        let Some(update) = updater.check().await.map_err(|e| {
            eprintln!("Update check before install failed: {e}");
            AppError::ProviderUnavailable
        })? else {
            return Ok(UpdateInstallResult {
                status: "up_to_date".into(),
                message: format!("Bạn đang dùng phiên bản mới nhất (v{current})."),
            });
        };
        if !is_newer_version(&current, &update.version) {
            return Ok(UpdateInstallResult {
                status: "up_to_date".into(),
                message: format!("Bạn đang dùng phiên bản mới nhất (v{current})."),
            });
        }
        let downloaded = Arc::new(AtomicU64::new(0));
        let app_progress = app.clone();
        let app_finish = app.clone();
        update
            .download_and_install(
                move |chunk_length, content_length| {
                    let done = downloaded.fetch_add(chunk_length as u64, Ordering::Relaxed)
                        + chunk_length as u64;
                    let percent = content_length
                        .filter(|t| *t > 0)
                        .map(|t| ((done.saturating_mul(100)) / t).min(100) as u8);
                    let _ = app_progress.emit(
                        "app-update-progress",
                        UpdateProgress {
                            stage: "downloading".into(),
                            downloaded: done,
                            total: content_length,
                            percent,
                            message: "Đang tải bản cập nhật...".into(),
                        },
                    );
                },
                move || {
                    let _ = app_finish.emit(
                        "app-update-progress",
                        UpdateProgress {
                            stage: "installing".into(),
                            downloaded: 0,
                            total: None,
                            percent: Some(100),
                            message: "Đang cài đặt và khởi động lại DMusic...".into(),
                        },
                    );
                },
            )
            .await
            .map_err(|e| {
                eprintln!("Update install failed: {e}");
                AppError::MediaUnavailable
            })?;
        app.restart();
    }
    #[cfg(target_os = "android")]
    {
        use sha2::{Digest, Sha256};
        use std::io::Write;
        use tauri::Manager;

        let manifest = fetch_android_manifest().await?;
        if !is_newer_version(&current, &manifest.version) {
            return Ok(UpdateInstallResult {
                status: "up_to_date".into(),
                message: format!("Bạn đang dùng phiên bản mới nhất (v{current})."),
            });
        }
        let updates_dir = app
            .path()
            .app_cache_dir()
            .map_err(|_| AppError::Storage)?
            .join("updates");
        std::fs::create_dir_all(&updates_dir).map_err(|_| AppError::Storage)?;
        let safe_ver: String = manifest
            .version
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            .collect();
        let apk_path = updates_dir.join(format!("DMusic_{safe_ver}.apk"));

        // Reuse verified cached APK if user is returning after granting "install from unknown sources".
        let cached_ready = apk_path.is_file() && verify_file_sha256(&apk_path, &manifest.sha256);
        let (downloaded, total) = if cached_ready {
            cleanup_apk_files_except(&updates_dir, Some(&apk_path));
            let size = std::fs::metadata(&apk_path).map(|m| m.len()).unwrap_or(0);
            (size, Some(size))
        } else {
            cleanup_apk_files_in(&updates_dir);
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(300))
                .build()
                .map_err(|_| AppError::ProviderUnavailable)?;
            let mut resp = client
                .get(&manifest.url)
                .header("User-Agent", "DMusic-Android-Updater")
                .send()
                .await
                .map_err(|_| AppError::ProviderUnavailable)?;
            if !resp.status().is_success() {
                return Err(AppError::ProviderUnavailable);
            }
            let total = resp.content_length();
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .open(&apk_path)
                .map_err(|_| AppError::Storage)?;
            let mut hasher = Sha256::new();
            let mut downloaded: u64 = 0;
            let mut last_emit: u8 = 255;

            let write_result: Result<()> = async {
                while let Some(chunk) = resp.chunk().await.map_err(|_| AppError::ProviderUnavailable)? {
                    file.write_all(&chunk).map_err(|_| AppError::Storage)?;
                    hasher.update(&chunk);
                    downloaded += chunk.len() as u64;
                    if downloaded > 300 * 1024 * 1024 {
                        return Err(AppError::InvalidInput);
                    }
                    let percent = total
                        .filter(|t| *t > 0)
                        .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8);
                    if percent != Some(last_emit) {
                        if let Some(p) = percent {
                            last_emit = p;
                        }
                        let _ = app.emit(
                            "app-update-progress",
                            UpdateProgress {
                                stage: "downloading".into(),
                                downloaded,
                                total,
                                percent,
                                message: "Đang tải bản cập nhật APK...".into(),
                            },
                        );
                    }
                }
                file.flush().map_err(|_| AppError::Storage)?;
                Ok(())
            }
            .await;

            drop(file);
            if let Err(err) = write_result {
                let _ = std::fs::remove_file(&apk_path);
                return Err(err);
            }

            let digest: String = hasher
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            if !digest.eq_ignore_ascii_case(&manifest.sha256) {
                let _ = std::fs::remove_file(&apk_path);
                return Err(AppError::InvalidInput);
            }
            (downloaded, total)
        };

        let _ = app.emit(
            "app-update-progress",
            UpdateProgress {
                stage: "installing".into(),
                downloaded,
                total,
                percent: Some(100),
                message: "Đang mở trình cài đặt Android...".into(),
            },
        );
        let res = crate::device::call(
            &app,
            "installApk",
            serde_json::json!({ "path": apk_path.to_string_lossy() }),
        )
        .await?;
        if res
            .get("needsPermission")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        {
            return Ok(UpdateInstallResult {
                status: "needs_permission".into(),
                message: "Hãy bật 'Cho phép từ nguồn này' trong Cài đặt Android rồi bấm Cài đặt lại.".into(),
            });
        }
        Ok(UpdateInstallResult {
            status: "installer_launched".into(),
            message: "Đã mở trình cài đặt cập nhật DMusic.".into(),
        })
    }
    #[cfg(not(any(desktop, target_os = "android")))]
    {
        Ok(UpdateInstallResult {
            status: "up_to_date".into(),
            message: format!("Phiên bản hiện tại: v{current}."),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_prefixes_and_upgrades() {
        assert!(is_newer_version("0.3.1", "0.4.0"));
        assert!(is_newer_version("0.4.0", "v0.4.1"));
        assert!(is_newer_version("0.4.9", "0.10.0"));
        assert!(is_newer_version("0.4.0", "1.0.0"));
        assert!(is_newer_version("0.6.3-beta.1", "0.6.3"));
        assert!(is_newer_version("0.6.3-alpha.1", "0.6.3-beta.1"));
        assert!(is_newer_version("0.6.3-beta.2", "0.6.3-beta.10"));
        assert!(!is_newer_version("0.6.3", "0.6.3-beta.1"));
        assert!(!is_newer_version("0.4.0", "0.4.0"));
        assert!(!is_newer_version("0.4.0", "0.3.9"));
        assert!(!is_newer_version("0.4.0", "invalid"));
    }

    #[test]
    fn cached_apk_matching_sha256_is_reused() {
        use sha2::{Digest, Sha256};
        let dir = std::env::temp_dir().join(format!("dmusic-apk-reuse-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let target_apk = dir.join("DMusic_0.6.4.apk");
        let stale_apk = dir.join("DMusic_0.6.3.apk");
        let payload = b"synthetic-apk-payload-0.6.4";
        std::fs::write(&target_apk, payload).unwrap();
        std::fs::write(&stale_apk, b"old-apk").unwrap();
        let expected: String = Sha256::digest(payload)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();

        assert!(verify_file_sha256(&target_apk, &expected));
        assert!(!verify_file_sha256(&target_apk, &"0".repeat(64)));
        cleanup_apk_files_except(&dir, Some(&target_apk));
        assert!(target_apk.exists());
        assert!(!stale_apk.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_android_artifact_selects_matching_abi_or_falls_back() {
        let mut artifacts = std::collections::HashMap::new();
        artifacts.insert(
            "x86_64".to_owned(),
            AndroidArtifact {
                url: "https://example.com/DMusic_0.6.0_x86_64.apk".to_owned(),
                sha256: "b".repeat(64),
            },
        );
        let universal_manifest = AndroidManifest {
            version: "0.6.0".to_owned(),
            notes: "test".to_owned(),
            pub_date: Some("2026-12-22T00:00:00Z".to_owned()),
            url: "https://example.com/DMusic_0.6.0_universal.apk".to_owned(),
            sha256: "u".repeat(64),
            artifacts: artifacts.clone(),
        };
        assert_eq!(universal_manifest.version, "0.6.0");
        assert_eq!(universal_manifest.notes, "test");
        assert!(universal_manifest.pub_date.is_some());
        assert_eq!(
            resolve_android_artifact(&universal_manifest, "x86_64"),
            Some((
                "https://example.com/DMusic_0.6.0_x86_64.apk".to_owned(),
                "b".repeat(64)
            ))
        );
        assert_eq!(
            resolve_android_artifact(&universal_manifest, "arm64-v8a"),
            Some((
                "https://example.com/DMusic_0.6.0_universal.apk".to_owned(),
                "u".repeat(64)
            ))
        );
        let single_abi_manifest = AndroidManifest {
            version: "0.6.0".to_owned(),
            notes: "test".to_owned(),
            pub_date: None,
            url: "https://example.com/DMusic_0.6.0_arm64-v8a.apk".to_owned(),
            sha256: "a".repeat(64),
            artifacts,
        };
        assert_eq!(resolve_android_artifact(&single_abi_manifest, "armeabi-v7a"), None);
    }

    #[test]
    fn cleanup_removes_only_cached_apks() {
        let dir = std::env::temp_dir().join(format!("dmusic-apk-clean-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let apk_lower = dir.join("DMusic_0.5.5.apk");
        let apk_upper = dir.join("old.APK");
        let keep_file = dir.join("note.txt");
        std::fs::write(&apk_lower, b"apk").unwrap();
        std::fs::write(&apk_upper, b"apk").unwrap();
        std::fs::write(&keep_file, b"keep").unwrap();

        cleanup_apk_files_in(&dir);

        assert!(!apk_lower.exists());
        assert!(!apk_upper.exists());
        assert!(keep_file.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
