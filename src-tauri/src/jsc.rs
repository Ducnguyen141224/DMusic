//! JavaScript challenge solver for YouTube stream URLs (`n` and `signatureCipher`).
//! Uses Deno or Node.js when available on the system, otherwise falls back to the
//! built-in QuickJS engine (`rquickjs-sys`) with yt-dlp's EJS solver scripts.

use std::{
    collections::HashMap,
    ffi::OsString,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use reqwest::Client;
use serde_json::{json, Value};
use url::Url;

const EJS_RELEASE: &str = "https://github.com/yt-dlp/ejs/releases/latest/download";
const LIB_SCRIPT: &str = "yt.solver.lib.min.js";
const CORE_SCRIPT: &str = "yt.solver.core.min.js";
const SCRIPT_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
const RUN_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Clone)]
pub struct PlayerScript {
    pub id: String,
    pub js: String,
    pub sts: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RuntimeKind {
    Deno,
    Node,
    Embedded,
}

#[derive(Clone, Debug)]
struct JsRuntime {
    kind: RuntimeKind,
    path: PathBuf,
    version: (u64, u64, u64),
}

static DATA_DIR: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
static RUNTIME_CACHE: OnceLock<Mutex<Option<(Option<JsRuntime>, Instant)>>> = OnceLock::new();
static PLAYER_CACHE: OnceLock<Mutex<Option<(Arc<PlayerScript>, Instant)>>> = OnceLock::new();
static SCRIPTS_CACHE: OnceLock<Mutex<Option<(Arc<(String, String)>, Instant)>>> = OnceLock::new();
static SOLVED_CACHE: OnceLock<Mutex<HashMap<(String, bool, String), String>>> = OnceLock::new();

pub fn init_data_dir(dir: PathBuf) {
    let slot = DATA_DIR.get_or_init(|| Mutex::new(None));
    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(dir);
}

fn ejs_dir() -> PathBuf {
    if let Some(slot) = DATA_DIR.get() {
        if let Some(dir) = slot.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            return dir;
        }
    }
    std::env::temp_dir().join("dmusic-ejs")
}

fn hide_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    text.split(|c: char| c.is_whitespace() || c == 'v' || c == '(' || c == ')')
        .find_map(|tok| {
            let mut it = tok.split('.').map(|p| p.parse::<u64>().ok());
            match (it.next(), it.next(), it.next()) {
                (Some(Some(a)), Some(Some(b)), Some(Some(c))) => Some((a, b, c)),
                _ => None,
            }
        })
}

fn probe_version(path: &Path) -> Option<(u64, u64, u64)> {
    let mut cmd = Command::new(path);
    cmd.arg("--version").stdin(Stdio::null());
    hide_window(&mut cmd);
    let out = cmd.output().ok()?;
    parse_version(&String::from_utf8_lossy(&out.stdout))
}

fn extra_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(windows) {
        for var in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(p) = std::env::var_os(var) {
                dirs.push(PathBuf::from(p).join("nodejs"));
            }
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            let h = PathBuf::from(profile);
            dirs.push(h.join(".deno").join("bin"));
            dirs.push(h.join("AppData").join("Local").join("Programs").join("nodejs"));
            dirs.push(h.join("scoop").join("shims"));
        }
    } else {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    }
    dirs
}

fn find_external_runtime() -> Option<JsRuntime> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(extra_dirs());
    let mut best: Option<JsRuntime> = None;
    for (kind, exe, min) in [
        (RuntimeKind::Deno, "deno", (2, 3, 0)),
        (RuntimeKind::Node, "node", (22, 0, 0)),
    ] {
        for dir in &dirs {
            let mut path = dir.join(exe);
            if cfg!(windows) {
                path.set_extension("exe");
            }
            if !path.is_file() {
                continue;
            }
            let Some(version) = probe_version(&path) else {
                continue;
            };
            if version < min {
                continue;
            }
            let rt = JsRuntime {
                kind,
                path,
                version,
            };
            if best
                .as_ref()
                .is_none_or(|b| b.kind == RuntimeKind::Node && kind == RuntimeKind::Deno)
            {
                best = Some(rt);
            }
            break;
        }
    }
    best
}

fn detect_runtime() -> JsRuntime {
    let cache = RUNTIME_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((rt, at)) = guard.as_ref() {
            if rt.is_some() || at.elapsed() < Duration::from_secs(60) {
                return rt.clone().unwrap_or(JsRuntime {
                    kind: RuntimeKind::Embedded,
                    path: PathBuf::new(),
                    version: (0, 0, 0),
                });
            }
        }
    }
    let found = find_external_runtime();
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((found.clone(), Instant::now()));
    found.unwrap_or(JsRuntime {
        kind: RuntimeKind::Embedded,
        path: PathBuf::new(),
        version: (0, 0, 0),
    })
}

/// CLI arguments instructing yt-dlp to use the detected Deno/Node runtime.
pub fn ytdlp_runtime_args() -> Vec<OsString> {
    let rt = detect_runtime();
    let name = match rt.kind {
        RuntimeKind::Deno => "deno",
        RuntimeKind::Node => "node",
        RuntimeKind::Embedded => return Vec::new(),
    };
    let mut spec = OsString::from(format!("{name}:"));
    spec.push(&rt.path);
    vec!["--js-runtimes".into(), spec]
}

pub fn player_id_from_api(api: &str) -> Option<String> {
    let i = api
        .find("player\\/")
        .map(|i| i + 8)
        .or_else(|| api.find("player/").map(|i| i + 7))?;
    let id: String = api[i..]
        .chars()
        .take_while(|c| c.is_ascii_hexdigit())
        .collect();
    (id.len() == 8).then_some(id)
}

pub fn signature_timestamp(js: &str) -> Option<u64> {
    let i = js.find("signatureTimestamp")? + "signatureTimestamp".len();
    let rest = js[i..].trim_start_matches([':', '=']);
    rest.chars()
        .take_while(char::is_ascii_digit)
        .collect::<String>()
        .parse()
        .ok()
}

pub async fn fetch_player(http: &Client) -> Option<Arc<PlayerScript>> {
    let cache = PLAYER_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((p, at)) = guard.as_ref() {
            if at.elapsed() < Duration::from_secs(3600) {
                return Some(p.clone());
            }
        }
    }
    let api_resp = tokio::time::timeout(
        Duration::from_secs(10),
        http.get("https://www.youtube.com/iframe_api").send(),
    )
    .await
    .ok()?
    .ok()?;
    let api = api_resp.text().await.ok()?;
    let id = player_id_from_api(&api)?;
    let url = format!("https://www.youtube.com/s/player/{id}/tv-player-ias.vflset/tv-player-ias.js");
    let js_resp = tokio::time::timeout(Duration::from_secs(12), http.get(&url).send())
        .await
        .ok()?
        .ok()?;
    if !js_resp.status().is_success() {
        return None;
    }
    let js = js_resp.text().await.ok()?;
    let sts = signature_timestamp(&js);
    let script = Arc::new(PlayerScript { id, js, sts });
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((script.clone(), Instant::now()));
    Some(script)
}

async fn load_solver_scripts(http: &Client) -> Option<Arc<(String, String)>> {
    let cache = SCRIPTS_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((s, at)) = guard.as_ref() {
            if at.elapsed() < Duration::from_secs(24 * 3600) {
                return Some(s.clone());
            }
        }
    }
    let dir = ejs_dir();
    let _ = std::fs::create_dir_all(&dir);
    let mut loaded = Vec::with_capacity(2);
    for name in [LIB_SCRIPT, CORE_SCRIPT] {
        let path = dir.join(name);
        let fresh = std::fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|m| m.elapsed().ok())
            .is_some_and(|age| age < SCRIPT_MAX_AGE);
        if fresh {
            if let Ok(code) = std::fs::read_to_string(&path) {
                loaded.push(code);
                continue;
            }
        }
        let downloaded = tokio::time::timeout(
            Duration::from_secs(15),
            http.get(format!("{EJS_RELEASE}/{name}")).send(),
        )
        .await
        .ok()
        .and_then(|r| r.ok())
        .filter(|r| r.status().is_success());
        let code = match downloaded {
            Some(resp) => resp.text().await.ok().filter(|c| c.len() > 1000),
            None => None,
        };
        if let Some(c) = code {
            let _ = std::fs::write(&path, &c);
            loaded.push(c);
        } else if let Ok(stale) = std::fs::read_to_string(&path) {
            loaded.push(stale);
        } else {
            return None;
        }
    }
    if loaded.len() != 2 {
        return None;
    }
    let pair = Arc::new((loaded.remove(0), loaded.remove(0)));
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((pair.clone(), Instant::now()));
    Some(pair)
}

#[derive(Default, Debug)]
pub struct SolvedChallenges {
    pub n: HashMap<String, String>,
    pub sig: HashMap<String, String>,
}

pub async fn solve_challenges(
    http: &Client,
    player: &PlayerScript,
    n_list: &[String],
    sig_list: &[String],
) -> Option<SolvedChallenges> {
    let mut out = SolvedChallenges::default();
    let mut todo_n = Vec::new();
    let mut todo_sig = Vec::new();
    let cache = SOLVED_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        for c in n_list {
            if let Some(v) = guard.get(&(player.id.clone(), false, c.clone())) {
                out.n.insert(c.clone(), v.clone());
            } else if !todo_n.contains(c) {
                todo_n.push(c.clone());
            }
        }
        for c in sig_list {
            if let Some(v) = guard.get(&(player.id.clone(), true, c.clone())) {
                out.sig.insert(c.clone(), v.clone());
            } else if !todo_sig.contains(c) {
                todo_sig.push(c.clone());
            }
        }
    }
    if todo_n.is_empty() && todo_sig.is_empty() {
        return Some(out);
    }

    let scripts = load_solver_scripts(http).await?;
    let mut requests = Vec::new();
    if !todo_n.is_empty() {
        requests.push(json!({ "type": "n", "challenges": todo_n }));
    }
    if !todo_sig.is_empty() {
        requests.push(json!({ "type": "sig", "challenges": todo_sig }));
    }
    let data = json!({
        "type": "player",
        "player": player.js,
        "requests": requests,
        "output_preprocessed": false
    });
    let program = format!(
        "{}\nObject.assign(globalThis, lib);\n{}\nconsole.log(JSON.stringify(jsc({})));\n",
        scripts.0,
        scripts.1,
        serde_json::to_string(&data).ok()?
    );
    let rt = detect_runtime();
    let stdout = tokio::task::spawn_blocking(move || run_js(&rt, program))
        .await
        .ok()??;
    let parsed: Value = serde_json::from_str(stdout.trim()).ok()?;
    if parsed.get("type").and_then(Value::as_str) == Some("error") {
        return None;
    }
    let responses = parsed.get("responses").and_then(Value::as_array)?;
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    for (req, resp) in requests.iter().zip(responses) {
        let is_sig = req["type"] == "sig";
        if resp.get("type").and_then(Value::as_str) == Some("error") {
            continue;
        }
        for (challenge, solved) in resp
            .get("data")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            if let Some(val) = solved.as_str() {
                guard.insert((player.id.clone(), is_sig, challenge.clone()), val.to_owned());
                if is_sig {
                    out.sig.insert(challenge.clone(), val.to_owned());
                } else {
                    out.n.insert(challenge.clone(), val.to_owned());
                }
            }
        }
    }
    Some(out)
}

/// Parses a `signatureCipher` query string into `(base_url, sp, sig_challenge)`.
pub fn parse_signature_cipher(raw: &str) -> Option<(String, String, String)> {
    let mut url = None;
    let mut sp = "signature".to_owned();
    let mut s = None;
    for (k, v) in url::form_urlencoded::parse(raw.as_bytes()) {
        match k.as_ref() {
            "url" => url = Some(v.into_owned()),
            "sp" => {
                if !v.is_empty() {
                    sp = v.into_owned();
                }
            }
            "s" => s = Some(v.into_owned()),
            _ => {}
        }
    }
    Some((url?, sp, s?))
}

pub fn apply_solved_url(
    raw_url: &str,
    solved_sig: Option<(&str, &str)>,
    solved_n: &HashMap<String, String>,
) -> Option<String> {
    let mut parsed = Url::parse(raw_url).ok()?;
    let n_orig = parsed
        .query_pairs()
        .find(|(k, _)| k == "n")
        .map(|(_, v)| v.into_owned());
    let mut pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if let Some(orig) = n_orig {
        if let Some(new_n) = solved_n.get(&orig) {
            for (k, v) in &mut pairs {
                if k == "n" {
                    *v = new_n.clone();
                }
            }
        }
    }
    if let Some((sp, sig)) = solved_sig {
        pairs.retain(|(k, _)| k != sp);
        pairs.push((sp.to_owned(), sig.to_owned()));
    }
    parsed.query_pairs_mut().clear().extend_pairs(pairs);
    Some(parsed.into())
}

fn read_all(pipe: Option<&mut impl Read>) -> String {
    let mut buf = Vec::new();
    if let Some(p) = pipe {
        let _ = p.read_to_end(&mut buf);
    }
    String::from_utf8_lossy(&buf).into_owned()
}

fn run_js(rt: &JsRuntime, program: String) -> Option<String> {
    if rt.kind == RuntimeKind::Embedded {
        return run_embedded_quickjs(program);
    }
    let mut cmd = Command::new(&rt.path);
    match rt.kind {
        RuntimeKind::Deno => {
            cmd.args([
                "run",
                "--ext=js",
                "--no-code-cache",
                "--no-prompt",
                "--no-remote",
                "--no-lock",
                "--node-modules-dir=none",
                "--no-config",
                "-",
            ]);
        }
        RuntimeKind::Node => {
            if rt.version >= (23, 5, 0) {
                cmd.arg("--permission");
            } else {
                cmd.args([
                    "--experimental-permission",
                    "--no-warnings=ExperimentalWarning",
                ]);
            }
            cmd.arg("-");
        }
        RuntimeKind::Embedded => return None,
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_window(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let mut stdin = child.stdin.take()?;
    let writer = std::thread::spawn(move || {
        use std::io::Write;
        let _ = stdin.write_all(program.as_bytes());
    });
    let (mut stdout, mut stderr) = (child.stdout.take(), child.stderr.take());
    let out_reader = std::thread::spawn(move || read_all(stdout.as_mut()));
    let err_reader = std::thread::spawn(move || read_all(stderr.as_mut()));
    let started = Instant::now();
    let status = loop {
        if let Ok(Some(st)) = child.try_wait() {
            break st;
        }
        if started.elapsed() > RUN_TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let _ = writer.join();
    let out = out_reader.join().unwrap_or_default();
    let _ = err_reader.join();
    status.success().then_some(out)
}

#[cfg(any(
    target_os = "android",
    all(target_os = "windows", target_env = "gnu", target_abi = "llvm")
))]
fn run_embedded_quickjs(program: String) -> Option<String> {
    use std::ffi::{CStr, CString};
    use std::ptr;

    unsafe extern "C" fn interrupt_on_deadline(
        _rt: *mut rquickjs_sys::JSRuntime,
        opaque: *mut std::ffi::c_void,
    ) -> i32 {
        if opaque.is_null() {
            return 0;
        }
        let deadline = &*(opaque as *const std::time::Instant);
        if std::time::Instant::now() >= *deadline {
            1
        } else {
            0
        }
    }

    #[cfg(target_pointer_width = "32")]
    const WORKER_STACK: usize = 16 << 20;
    #[cfg(not(target_pointer_width = "32"))]
    const WORKER_STACK: usize = 64 << 20;
    #[cfg(target_pointer_width = "32")]
    const JS_MAX_STACK: usize = 12 << 20;
    #[cfg(not(target_pointer_width = "32"))]
    const JS_MAX_STACK: usize = 48 << 20;

    let worker = std::thread::Builder::new()
        .name("dmusic-quickjs".into())
        .stack_size(WORKER_STACK)
        .spawn(move || -> Option<String> {
            // Capture the solver output via a global string buffer inside QuickJS
            // instead of registering C callbacks, keeping the FFI surface minimal.
            let wrapped = format!(
                "var __dmusic_out = '';\n\
                 var console = {{ log: function() {{\n\
                   var parts = [];\n\
                   for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));\n\
                   __dmusic_out += parts.join(' ') + '\\n';\n\
                 }} }};\n\
                 {program}\n\
                 __dmusic_out;"
            );
            let script = CString::new(wrapped).ok()?;
            let filename = CString::new("<dmusic-jsc>").ok()?;
            let deadline = std::time::Instant::now() + Duration::from_secs(15);
            unsafe {
                let rt = rquickjs_sys::JS_NewRuntime();
                if rt.is_null() {
                    return None;
                }
                rquickjs_sys::JS_SetMaxStackSize(rt, JS_MAX_STACK as _);
                rquickjs_sys::JS_SetInterruptHandler(
                    rt,
                    Some(interrupt_on_deadline),
                    (&deadline as *const std::time::Instant) as *mut std::ffi::c_void,
                );
                let ctx = rquickjs_sys::JS_NewContext(rt);
                if ctx.is_null() {
                    rquickjs_sys::JS_FreeRuntime(rt);
                    return None;
                }
                let val = rquickjs_sys::JS_Eval(
                    ctx,
                    script.as_ptr(),
                    script.as_bytes().len() as _,
                    filename.as_ptr(),
                    rquickjs_sys::JS_EVAL_TYPE_GLOBAL as i32,
                );
                let mut result = None;
                if !rquickjs_sys::JS_IsException(val) {
                    let c_str = rquickjs_sys::JS_ToCStringLen2(ctx, ptr::null_mut(), val, false);
                    if !c_str.is_null() {
                        result = Some(CStr::from_ptr(c_str).to_string_lossy().into_owned());
                        rquickjs_sys::JS_FreeCString(ctx, c_str);
                    }
                }
                rquickjs_sys::JS_FreeValue(ctx, val);
                rquickjs_sys::JS_FreeContext(ctx);
                rquickjs_sys::JS_FreeRuntime(rt);
                result
            }
        })
        .ok()?;
    worker.join().ok().flatten()
}

#[cfg(not(any(
    target_os = "android",
    all(target_os = "windows", target_env = "gnu", target_abi = "llvm")
)))]
fn run_embedded_quickjs(_program: String) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_player_id_and_sts() {
        let api = r"var scriptUrl = 'https:\/\/www.youtube.com\/s\/player\/b485e332\/www-widgetapi.vflset\/www-widgetapi.js';";
        assert_eq!(player_id_from_api(api).as_deref(), Some("b485e332"));
        assert_eq!(
            player_id_from_api("https://www.youtube.com/s/player/0123abcd/base.js").as_deref(),
            Some("0123abcd")
        );
        assert_eq!(signature_timestamp("a={signatureTimestamp:20779,b:1}"), Some(20779));
        assert_eq!(signature_timestamp("signatureTimestamp=20780&x"), Some(20780));
    }

    #[test]
    fn parses_versions() {
        assert_eq!(
            parse_version("deno 2.9.8 (stable, release)\n"),
            Some((2, 9, 8))
        );
        assert_eq!(parse_version("v24.20.0\n"), Some((24, 20, 0)));
        assert_eq!(parse_version("invalid"), None);
    }

    #[test]
    fn applies_solved_sig_and_n_parameters() {
        let mut solved_n = HashMap::new();
        solved_n.insert("oldN".to_owned(), "newN".to_owned());
        let out = apply_solved_url(
            "https://example.com/videoplayback?itag=251&n=oldN",
            Some(("sig", "SECRET123")),
            &solved_n,
        )
        .unwrap();
        assert!(out.contains("n=newN"), "{out}");
        assert!(out.contains("sig=SECRET123"), "{out}");
    }

    #[test]
    fn parses_signature_cipher_string() {
        let (url, sp, s) =
            parse_signature_cipher("s=ABC&sp=sig&url=https%3A%2F%2Fexample.com%2Fv%3Fa%3D1")
                .unwrap();
        assert_eq!(url, "https://example.com/v?a=1");
        assert_eq!(sp, "sig");
        assert_eq!(s, "ABC");
    }

    #[cfg(any(
        target_os = "android",
        all(target_os = "windows", target_env = "gnu", target_abi = "llvm")
    ))]
    #[test]
    fn embedded_quickjs_executes_and_captures_console_log() {
        let out = run_embedded_quickjs(
            "var a = [3,1,2]; a.sort(); console.log(JSON.stringify({a:a}));".to_owned(),
        )
        .unwrap();
        assert_eq!(out.trim(), r#"{"a":[1,2,3]}"#);
    }
}
