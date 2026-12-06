fn main() {
    // The Windows app manifest (Common Controls v6) goes in every binary the
    // linker writes, the test ones included: tauri-build would put it in the
    // app only, and a test that builds a Tauri app (commands.rs) imports
    // TaskDialogIndirect, which Windows does not find without it.
    let manifest = std::path::Path::new("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTINPUT:{}",
            std::fs::canonicalize(manifest)
                .expect("windows-app-manifest.xml is missing")
                .display()
        );
    }
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(windows)
            .app_manifest(tauri_build::AppManifest::new().commands(app_commands())),
    )
    .expect("tauri-build failed");
}

/// The app's commands, as `generate_handler!` registers them in lib.rs,
/// declared to Tauri (KAN-78): from then on, a window reaches only those
/// its capabilities grant. The main window gets them all, through the
/// `main-window` set written here; the mini player only its own
/// (permissions/mini-player.toml). A new command needs nothing more for
/// the main window, and is never given to the mini player unless added
/// there by hand.
fn app_commands() -> &'static [&'static str] {
    let lib = std::path::Path::new("src/lib.rs");
    println!("cargo:rerun-if-changed={}", lib.display());
    let source = std::fs::read_to_string(lib).expect("src/lib.rs is missing");
    let start = source
        .find("generate_handler![")
        .expect("lib.rs registers no commands")
        + "generate_handler![".len();
    let end = start
        + source[start..]
            .find(']')
            .expect("generate_handler! is not closed");
    let commands: Vec<&'static str> = source[start..end]
        .split(',')
        .map(str::trim)
        .filter(|name| !name.is_empty())
        // `commands::tracks_list` is `tracks_list` to the window.
        .map(|path| path.rsplit("::").next().unwrap_or(path).to_owned())
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let allowed: Vec<String> = commands
        .iter()
        .map(|name| format!("  \"allow-{}\",", name.replace('_', "-")))
        .collect();
    let set = format!(
        "# Written by build.rs from the commands of lib.rs: do not edit.\n\n\
         [[set]]\n\
         identifier = \"main-window\"\n\
         description = \"Every command of the app, for the main window.\"\n\
         permissions = [\n{}\n]\n",
        allowed.join("\n")
    );
    let path = std::path::Path::new("permissions").join("main-window.toml");
    // Written only when it changes: Cargo would see a new file each build.
    if std::fs::read_to_string(&path).ok().as_deref() != Some(set.as_str()) {
        std::fs::create_dir_all("permissions").expect("cannot make permissions/");
        std::fs::write(&path, set).expect("cannot write permissions/main-window.toml");
    }
    Box::leak(commands.into_boxed_slice())
}
