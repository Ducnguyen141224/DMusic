fn main() {
    println!("cargo:rerun-if-changed=../config/google-oauth.local.json");
    for key in ["DMUSIC_GOOGLE_CLIENT_ID", "DMUSIC_GOOGLE_CLIENT_SECRET"] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    // Installed-app configuration, never a user's access/refresh token.
    let local = std::fs::read_to_string("../config/google-oauth.local.json")
        .ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
    let mut config_source = String::new();
    for (env, field) in [("DMUSIC_GOOGLE_CLIENT_ID", "clientId"), ("DMUSIC_GOOGLE_CLIENT_SECRET", "clientSecret")] {
        let value = if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") { String::new() } else {
            std::env::var(env).ok().or_else(|| local.as_ref()?.get(field)?.as_str().map(str::to_owned)).unwrap_or_default()
        };
        assert!(!value.contains(['\r', '\n']), "Invalid OAuth build configuration");
        config_source.push_str(&format!("const {env}: &str = {value:?};\n"));
    }
    let out_dir = std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));
    std::fs::write(out_dir.join("oauth_config.rs"), config_source).expect("OAuth build configuration");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }
    // The desktop executable links the Rust library directly. MinGW otherwise
    // auto-exports every symbol from an empty DLL export list.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
    {
        println!("cargo:rustc-cdylib-link-arg=-Wl,--exclude-all-symbols");
    }
    tauri_build::build()
}
