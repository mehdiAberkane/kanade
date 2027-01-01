//! The rule that keeps the interface away from the disk (KAN-23): no command
//! takes a path. The interface names a track, a library, a playlist or a
//! player by its id, and Rust finds the path in its index; the only paths
//! from outside come from a dialog opened on the Rust side, or a drop that
//! Windows hands to Rust.
//!
//! The test reads the crate's source with syn: every function marked
//! `#[tauri::command]`, each argument the interface sends (not the ones Tauri
//! fills itself: state, window, app, request), and every type of the crate
//! that argument holds, all the way down.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use syn::visit::Visit;

/// Types that are a path, or could carry one.
const PATH_TYPES: &[&str] = &["PathBuf", "Path", "OsString", "OsStr"];

/// Arguments Tauri fills itself: the interface never sends them.
const INJECTED: &[&str] = &[
    "State",
    "Window",
    "WebviewWindow",
    "Webview",
    "AppHandle",
    "Request",
];

/// What the source holds: the types of the fields of each type defined, by
/// name, and the commands.
#[derive(Default)]
struct Source {
    fields: HashMap<String, Vec<syn::Type>>,
    commands: Vec<syn::ItemFn>,
    /// The commands the app registers (`generate_handler!`).
    registered: Vec<String>,
}

/// Under `#[cfg(test)]`: not part of the app.
fn is_test(attrs: &[syn::Attribute]) -> bool {
    attrs.iter().any(|a| {
        a.path().is_ident("cfg") && a.parse_args::<syn::Ident>().is_ok_and(|i| i == "test")
    })
}

impl Source {
    fn define(&mut self, name: &syn::Ident, fields: impl IntoIterator<Item = syn::Type>) {
        self.fields
            .entry(name.to_string())
            .or_default()
            .extend(fields);
    }
}

fn types_of(fields: &syn::Fields) -> impl Iterator<Item = syn::Type> + '_ {
    fields.iter().map(|f| f.ty.clone())
}

impl<'ast> Visit<'ast> for Source {
    fn visit_item_mod(&mut self, item: &'ast syn::ItemMod) {
        if !is_test(&item.attrs) {
            syn::visit::visit_item_mod(self, item);
        }
    }

    fn visit_item_struct(&mut self, item: &'ast syn::ItemStruct) {
        self.define(&item.ident, types_of(&item.fields));
    }

    fn visit_item_enum(&mut self, item: &'ast syn::ItemEnum) {
        let fields: Vec<syn::Type> = item
            .variants
            .iter()
            .flat_map(|v| types_of(&v.fields))
            .collect();
        self.define(&item.ident, fields);
    }

    fn visit_item_type(&mut self, item: &'ast syn::ItemType) {
        self.define(&item.ident, [(*item.ty).clone()]);
    }

    fn visit_item_fn(&mut self, item: &'ast syn::ItemFn) {
        let command = item.attrs.iter().any(|a| {
            a.path()
                .segments
                .last()
                .is_some_and(|s| s.ident == "command")
        });
        if command {
            self.commands.push(item.clone());
        }
        syn::visit::visit_item_fn(self, item);
    }

    fn visit_macro(&mut self, mac: &'ast syn::Macro) {
        if mac
            .path
            .segments
            .last()
            .is_some_and(|s| s.ident == "generate_handler")
        {
            let paths = mac
                .parse_body_with(
                    syn::punctuated::Punctuated::<syn::Path, syn::Token![,]>::parse_terminated,
                )
                .expect("generate_handler! lists the commands");
            self.registered.extend(
                paths
                    .iter()
                    .filter_map(|p| p.segments.last().map(|s| s.ident.to_string())),
            );
        }
    }
}

/// Every name a type is made of: `Option<Vec<std::path::PathBuf>>` gives
/// Option, Vec, std, path and PathBuf.
fn names(ty: &syn::Type) -> Vec<String> {
    struct Names(Vec<String>);
    impl<'ast> Visit<'ast> for Names {
        fn visit_path_segment(&mut self, segment: &'ast syn::PathSegment) {
            self.0.push(segment.ident.to_string());
            syn::visit::visit_path_segment(self, segment);
        }
    }
    let mut found = Names(Vec::new());
    found.visit_type(ty);
    found.0
}

/// The type itself, without its module nor a reference: `State` for
/// `&tauri::State<'_, Libraries>`.
fn outer_name(ty: &syn::Type) -> Option<String> {
    match ty {
        syn::Type::Path(path) => path.path.segments.last().map(|s| s.ident.to_string()),
        syn::Type::Reference(reference) => outer_name(&reference.elem),
        _ => None,
    }
}

/// The way from `ty` to a path type, through the types of the crate it
/// holds (`Edit › Target › OsStr`); None when there is none.
fn path_inside(ty: &syn::Type, source: &Source) -> Option<String> {
    let mut seen = HashSet::new();
    let mut to_see: Vec<(String, String)> = names(ty).into_iter().map(|n| (n.clone(), n)).collect();
    while let Some((name, way)) = to_see.pop() {
        if PATH_TYPES.contains(&name.as_str()) {
            return Some(way);
        }
        if !seen.insert(name.clone()) {
            continue;
        }
        for field in source.fields.get(&name).into_iter().flatten() {
            to_see.extend(
                names(field)
                    .into_iter()
                    .map(|n| (n.clone(), format!("{way} › {n}"))),
            );
        }
    }
    None
}

/// One sentence per argument of a command that is, holds or is named as a
/// path.
fn paths_taken(source: &Source) -> Vec<String> {
    let mut wrong = Vec::new();
    for command in &source.commands {
        let function = &command.sig.ident;
        for input in &command.sig.inputs {
            let syn::FnArg::Typed(arg) = input else {
                continue;
            };
            if outer_name(&arg.ty).is_some_and(|n| INJECTED.contains(&n.as_str())) {
                continue;
            }
            let name = match &*arg.pat {
                syn::Pat::Ident(pat) => pat.ident.to_string(),
                _ => String::new(),
            };
            if name.to_lowercase().contains("path") {
                wrong.push(format!(
                    "{function}: the argument `{name}` is named as a path"
                ));
            }
            if let Some(way) = path_inside(&arg.ty, source) {
                wrong.push(format!(
                    "{function}: the argument `{name}` takes a path ({way})"
                ));
            }
        }
    }
    wrong
}

/// The crate's source files, its tests left out.
fn crate_source() -> Source {
    fn read(dir: &Path, source: &mut Source) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                read(&path, source);
            } else if path.extension().is_some_and(|e| e == "rs")
                && path.file_stem().is_some_and(|s| s != "tests")
            {
                let file = syn::parse_file(&fs::read_to_string(&path).unwrap())
                    .unwrap_or_else(|e| panic!("{}: {e}", path.display()));
                if !is_test(&file.attrs) {
                    source.visit_file(&file);
                }
            }
        }
    }
    let mut source = Source::default();
    read(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut source,
    );
    source
}

#[test]
fn no_command_takes_a_path() {
    let source = crate_source();
    // Every command the app registers is read, the e2e build's included.
    let read: HashSet<String> = source
        .commands
        .iter()
        .map(|c| c.sig.ident.to_string())
        .collect();
    let unread: Vec<&String> = source
        .registered
        .iter()
        .filter(|name| !read.contains(*name))
        .collect();
    assert!(unread.is_empty(), "commands not found: {unread:?}");
    assert!(source.registered.len() > 60, "{:?}", source.registered);
    assert_eq!(
        paths_taken(&source),
        Vec::<String>::new(),
        "the interface names a track, a library… by its id, and Rust finds \
         the path; a file or a folder comes from a dialog opened by Rust"
    );
}

#[test]
fn a_path_is_found_wherever_it_hides() {
    let mut source = Source::default();
    source.visit_file(
        &syn::parse_file(
            r"
            #[tauri::command]
            fn open(file: std::path::PathBuf) {}
            #[tauri::command(async)]
            fn edit<R: Runtime>(
                edit: Edit,
                libraries: State<'_, Libraries>,
                window: tauri::WebviewWindow<R>,
                request: tauri::ipc::Request<'_>,
            ) {}
            #[tauri::command]
            fn show(path: String) {}
            #[tauri::command]
            fn play(ids: Ids, (a, b): (u8, u8)) {}
            fn helper(file: PathBuf) {}

            enum Edit { Rename { name: String }, Move { to: Option<Target> } }
            struct Target(Box<std::ffi::OsStr>);
            type Ids = Vec<TrackId>;
            struct TrackId(i64);
            // Filled by Tauri, never sent by the interface.
            struct Libraries(Option<PathBuf>);
            #[cfg(test)]
            mod tests {
                #[tauri::command]
                fn fake(file: PathBuf) {}
            }
            ",
        )
        .unwrap(),
    );
    assert_eq!(
        paths_taken(&source),
        [
            "open: the argument `file` takes a path (PathBuf)",
            "edit: the argument `edit` takes a path (Edit › Target › OsStr)",
            "show: the argument `path` is named as a path",
        ]
    );
}

#[test]
fn reads_the_commands_registered() {
    let mut source = Source::default();
    source.visit_file(
        &syn::parse_file(
            "fn run() { builder.invoke_handler(tauri::generate_handler![commands::a, b,]); }",
        )
        .unwrap(),
    );
    assert_eq!(source.registered, ["a", "b"]);
}

/// The commands each window is granted (KAN-78): the main window every one
/// the app registers (build.rs writes its set from lib.rs), the mini player
/// its own few, written by hand; no other window any.
#[test]
fn each_window_is_granted_its_own_commands() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let allowed = |file: &str| -> Vec<String> {
        fs::read_to_string(root.join("permissions").join(file))
            .unwrap()
            .lines()
            .filter_map(|line| {
                let name = line.trim().strip_prefix("\"allow-")?.strip_suffix("\",")?;
                Some(name.replace('-', "_"))
            })
            .collect()
    };
    let source = crate_source();
    assert_eq!(allowed("main-window.toml"), source.registered);
    let mini = allowed("mini-player.toml");
    assert_eq!(
        mini,
        [
            "audio_state",
            "audio_control",
            "audio_scope",
            "audio_coming",
            "track_cover",
            "track_favorite",
            "tracks_mark",
            "mini_next",
        ]
    );
    assert!(mini.iter().all(|name| source.registered.contains(name)));

    let capability = |file: &str| -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(root.join("capabilities").join(file)).unwrap())
            .unwrap()
    };
    let main = capability("default.json");
    assert_eq!(main["windows"], serde_json::json!(["main"]));
    assert!(
        main["permissions"]
            .as_array()
            .unwrap()
            .contains(&"main-window".into())
    );
    let mini = capability("mini.json");
    assert_eq!(mini["windows"], serde_json::json!(["mini"]));
    // Its own set, and from Tauri only what moves, pins and closes its
    // window and hears the player: not `core:default`.
    assert_eq!(
        mini["permissions"],
        serde_json::json!([
            "core:event:allow-listen",
            "core:event:allow-unlisten",
            "core:window:allow-start-dragging",
            "core:window:allow-set-always-on-top",
            "core:window:allow-close",
            "mini-player"
        ])
    );
    let files = fs::read_dir(root.join("capabilities")).unwrap().count();
    assert_eq!(
        files, 2,
        "a new window gets its capabilities, and this test"
    );
}
