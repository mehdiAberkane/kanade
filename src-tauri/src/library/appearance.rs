//! How Kanade looks (KAN-44, the Appearance page): theme, main colour, font,
//! density, contrast, animations, the background's veil, the neon light, the
//! zoom, the layout of the window (KAN-66), the size of the text, Mica and
//! the cover as the background (KAN-46), how see-through the panels are over
//! a background (KAN-116), the palette (KAN-117), the corners of the panels
//! (KAN-150), where the médiathèque's blocks are (KAN-155) and those of the
//! Modules layout (KAN-157). Kept as one JSON value in `settings`, like the
//! views of the lists; the background image itself is a file apart
//! (`background.rs`).
//!
//! The interface applies all of it; this side only keeps what it sends,
//! made safe: a value it does not know gives way to the default.

use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};

use super::index::Index;

pub(super) const APPEARANCE: &str = "appearance";

const THEMES: &[&str] = &["system", "light", "dark"];
const FONTS: &[&str] = &["segoe", "atkinson", "nunito", "georgia", "mono"];
/// Todoom's palettes (KAN-117), then Kanade's own (KAN-130, KAN-151 to
/// KAN-154, KAN-223 to KAN-226): the window's colours, shapes and drawings
/// (src/lib/appearance.ts, `PALETTES`; src/themes.css).
const PALETTES: &[&str] = &[
    "base", "foret", "neon", "manga", "papier", "terminal", "sakura", "ocean", "momiji", "shibuya",
    "matsuri", "hifi", "aurore", "kintsugi", "train", "sento", "kabuki", "sashiko",
];
const NEON_SPEEDS: &[&str] = &["slow", "medium", "fast"];
/// The médiathèque (columns around the page, KAN-66), Platine (the player in
/// a large column, KAN-156), Modules (blocks to move, KAN-157), the wall of
/// covers (KAN-159), or the classic one (pages in a bar at the top).
const LAYOUTS: &[&str] = &["library", "deck", "modules", "wall", "classic"];
/// How much of a background the panels let through (KAN-116): « Légère »,
/// « Verre » (the default) or « Forte »; the interface works out the rest
/// (src/lib/appearance.ts, `TRANSPARENCIES`).
const TRANSPARENCIES: &[&str] = &["low", "glass", "high"];
/// The corners of the panels (KAN-150): « Arrondis » (the default, as the
/// palette has them) or « Droits ».
const CORNERS: &[&str] = &["round", "square"];
/// Where the player is in the médiathèque (KAN-155): a bar at the bottom (the
/// default) or at the top, or a column at one side.
const PLAYER_PLACES: &[&str] = &["bottom", "top", "left", "right"];
/// Where the médiathèque's menu is, the « En cours » column at the other side.
const MENU_PLACES: &[&str] = &["left", "right"];
/// How wide the two columns may be, in pixels; the interface keeps them
/// narrower in a narrow window (src/App.css).
const MENU_WIDTHS: std::ops::RangeInclusive<u16> = 180..=480;
const NOW_WIDTHS: std::ops::RangeInclusive<u16> = 220..=520;
/// The blocks of the Modules layout (KAN-157, src/lib/modules.ts), in three
/// columns at most.
const MODULES: &[&str] = &["player", "equalizer", "queue", "library"];
const MOST_COLUMNS: usize = 3;
/// The violet Kanade had before it could change.
const DEFAULT_ACCENT: &str = "#7c3aed";
/// How much the veil over a background image hides it, in percent.
pub const BACKGROUND_DIMS: std::ops::RangeInclusive<u8> = 0..=90;
/// The zoom of the whole window, in percent.
pub const ZOOMS: std::ops::RangeInclusive<u16> = 50..=300;
/// The size of the text alone, in percent (KAN-46); the interface offers the
/// same (src/lib/appearance.ts).
const TEXT_SIZES: &[u16] = &[90, 100, 115, 130];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Appearance {
    /// "dark" (the default since KAN-66), "light" or "system".
    pub theme: String,
    /// The main colour, `#rrggbb`; each theme shows a variant of it.
    pub accent: String,
    /// "segoe" (the default), "atkinson", "nunito", "georgia" or "mono".
    pub font: String,
    /// Tighter rows and margins.
    pub compact: bool,
    pub high_contrast: bool,
    /// No animation, whatever Windows says (when Windows asks for fewer,
    /// the interface follows it anyway).
    pub reduce_motion: bool,
    /// The veil over the background image, in percent.
    pub background_dim: u8,
    pub neon: Neon,
    /// In percent.
    pub zoom: u16,
    /// "library" (the default), "deck" (Platine, KAN-156), "modules"
    /// (KAN-157), "wall" (KAN-159) or "classic".
    pub layout: String,
    /// The text alone, in percent: one of `TEXT_SIZES`, 100 by default.
    pub text_size: u16,
    /// Windows 11's Mica behind the window, where no image is shown.
    pub mica: bool,
    /// The cover of the track loaded in the player, blurred, in place of the
    /// background image.
    pub cover_background: bool,
    /// The colour of a cover on the head of its page and on the « En cours »
    /// column (KAN-221).
    pub cover_tint: bool,
    /// The sound's waves behind the player's bar (KAN-79), shown by default.
    pub waves: bool,
    /// The panels over a background (KAN-116): "glass" by default, kept
    /// appearances included.
    pub transparency: String,
    /// One of `PALETTES`, "base" by default, kept appearances included.
    pub palette: String,
    /// One of `CORNERS`, "round" by default, kept appearances included.
    pub corners: String,
    pub arrangement: Arrangement,
    pub modules: Modules,
}

/// The blocks of the Modules layout (KAN-157); the other layouts do not use
/// it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Modules {
    /// From left to right, each from top to bottom; every one of `MODULES`
    /// once.
    pub columns: Vec<Vec<String>>,
    /// Only their title is shown.
    pub folded: Vec<String>,
    /// Not shown; their place is kept for their return.
    pub hidden: Vec<String>,
}

/// Where the blocks of the médiathèque are, and how wide its columns
/// (KAN-155); the other layouts do not use it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Arrangement {
    /// One of `PLAYER_PLACES`.
    pub player: String,
    /// One of `MENU_PLACES`.
    pub menu: String,
    /// In pixels; none: as wide as the window has it.
    pub menu_width: Option<u16>,
    /// The « En cours » column's, or the player's when it is a column.
    pub now_width: Option<u16>,
}

/// A light that sweeps across the background like a wave.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Neon {
    pub enabled: bool,
    /// `#rrggbb`, or empty for the main colour.
    pub color: String,
    /// "slow", "medium" (the default) or "fast".
    pub speed: String,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            theme: "dark".to_owned(),
            accent: DEFAULT_ACCENT.to_owned(),
            font: "segoe".to_owned(),
            compact: false,
            high_contrast: false,
            reduce_motion: false,
            background_dim: 40,
            neon: Neon::default(),
            zoom: 100,
            layout: "library".to_owned(),
            text_size: 100,
            mica: false,
            cover_background: false,
            cover_tint: false,
            waves: true,
            transparency: "glass".to_owned(),
            palette: "base".to_owned(),
            corners: "round".to_owned(),
            arrangement: Arrangement::default(),
            modules: Modules::default(),
        }
    }
}

impl Default for Modules {
    fn default() -> Self {
        let ids = |ids: &[&str]| ids.iter().map(|&id| id.to_owned()).collect();
        Self {
            columns: vec![ids(&["player", "equalizer", "queue"]), ids(&["library"])],
            folded: Vec::new(),
            hidden: Vec::new(),
        }
    }
}

impl Default for Arrangement {
    fn default() -> Self {
        Self {
            player: "bottom".to_owned(),
            menu: "left".to_owned(),
            menu_width: None,
            now_width: None,
        }
    }
}

impl Default for Neon {
    fn default() -> Self {
        Self {
            enabled: false,
            color: String::new(),
            speed: "medium".to_owned(),
        }
    }
}

/// `value` when it is one of `known`, else `default`.
fn one_of(value: String, known: &[&str], default: &str) -> String {
    if known.contains(&value.as_str()) {
        value
    } else {
        default.to_owned()
    }
}

/// `#rrggbb`, in lower case.
fn colour(value: &str) -> Option<String> {
    let hex = value.strip_prefix('#')?;
    (hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| format!("#{}", hex.to_ascii_lowercase()))
}

impl Appearance {
    /// What the interface sends, made safe to keep.
    pub fn sanitized(self) -> Self {
        let default = Self::default();
        Self {
            theme: one_of(self.theme, THEMES, &default.theme),
            accent: colour(&self.accent).unwrap_or(default.accent),
            font: one_of(self.font, FONTS, &default.font),
            compact: self.compact,
            high_contrast: self.high_contrast,
            reduce_motion: self.reduce_motion,
            background_dim: self
                .background_dim
                .clamp(*BACKGROUND_DIMS.start(), *BACKGROUND_DIMS.end()),
            neon: Neon {
                enabled: self.neon.enabled,
                color: colour(&self.neon.color).unwrap_or_default(),
                speed: one_of(self.neon.speed, NEON_SPEEDS, &default.neon.speed),
            },
            zoom: self.zoom.clamp(*ZOOMS.start(), *ZOOMS.end()),
            layout: one_of(self.layout, LAYOUTS, &default.layout),
            text_size: if TEXT_SIZES.contains(&self.text_size) {
                self.text_size
            } else {
                default.text_size
            },
            mica: self.mica,
            cover_background: self.cover_background,
            cover_tint: self.cover_tint,
            waves: self.waves,
            transparency: one_of(self.transparency, TRANSPARENCIES, &default.transparency),
            palette: one_of(self.palette, PALETTES, &default.palette),
            corners: one_of(self.corners, CORNERS, &default.corners),
            arrangement: self.arrangement.sanitized(),
            modules: self.modules.sanitized(),
        }
    }
}

impl Modules {
    /// Columns that do not hold every module once give way to the first
    /// ones, with nothing folded nor hidden.
    fn sanitized(self) -> Self {
        let mut held: Vec<&str> = self.columns.iter().flatten().map(String::as_str).collect();
        held.sort_unstable();
        let mut wanted = MODULES.to_vec();
        wanted.sort_unstable();
        if held != wanted
            || self.columns.len() > MOST_COLUMNS
            || self.columns.iter().any(Vec::is_empty)
        {
            return Self::default();
        }
        let known = |ids: &[String]| {
            MODULES
                .iter()
                .filter(|id| ids.iter().any(|kept| kept == *id))
                .map(|&id| id.to_owned())
                .collect()
        };
        Self {
            folded: known(&self.folded),
            hidden: known(&self.hidden),
            columns: self.columns,
        }
    }
}

impl Arrangement {
    fn sanitized(self) -> Self {
        let default = Self::default();
        Self {
            player: one_of(self.player, PLAYER_PLACES, &default.player),
            menu: one_of(self.menu, MENU_PLACES, &default.menu),
            menu_width: self
                .menu_width
                .map(|width| width.clamp(*MENU_WIDTHS.start(), *MENU_WIDTHS.end())),
            now_width: self
                .now_width
                .map(|width| width.clamp(*NOW_WIDTHS.start(), *NOW_WIDTHS.end())),
        }
    }
}

impl Index {
    /// The appearance last saved, or the default one.
    pub fn appearance(&self) -> rusqlite::Result<Appearance> {
        let json: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [APPEARANCE],
                |r| r.get(0),
            )
            .optional()?;
        // One that no longer reads gives way to the default.
        Ok(json
            .and_then(|json| serde_json::from_str::<Appearance>(&json).ok())
            .map_or_else(Appearance::default, Appearance::sanitized))
    }

    pub fn save_appearance(&mut self, appearance: Appearance) -> rusqlite::Result<Appearance> {
        let appearance = appearance.sanitized();
        self.save_json(APPEARANCE, &appearance)?;
        Ok(appearance)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index() -> Index {
        Index::open_in_memory().unwrap()
    }

    fn ids(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|&id| id.to_owned()).collect()
    }

    #[test]
    fn default_until_saved_then_as_saved() {
        let mut index = index();
        assert_eq!(index.appearance().unwrap(), Appearance::default());
        let chosen = Appearance {
            theme: "dark".to_owned(),
            accent: "#2563EB".to_owned(),
            font: "atkinson".to_owned(),
            compact: true,
            high_contrast: true,
            reduce_motion: true,
            background_dim: 70,
            neon: Neon {
                enabled: true,
                color: "#22d3ee".to_owned(),
                speed: "fast".to_owned(),
            },
            zoom: 125,
            layout: "classic".to_owned(),
            text_size: 130,
            mica: true,
            cover_background: true,
            cover_tint: true,
            waves: false,
            transparency: "high".to_owned(),
            palette: "sakura".to_owned(),
            corners: "square".to_owned(),
            arrangement: Arrangement {
                player: "right".to_owned(),
                menu: "right".to_owned(),
                menu_width: Some(260),
                now_width: Some(400),
            },
            modules: Modules {
                columns: vec![
                    ids(&["library"]),
                    ids(&["queue", "player"]),
                    ids(&["equalizer"]),
                ],
                folded: ids(&["queue"]),
                hidden: ids(&["equalizer"]),
            },
        };
        let saved = index.save_appearance(chosen.clone()).unwrap();
        assert_eq!(saved.accent, "#2563eb", "kept in lower case");
        assert_eq!(index.appearance().unwrap(), saved);
        assert_eq!(
            saved,
            Appearance {
                accent: "#2563eb".to_owned(),
                ..chosen
            }
        );
    }

    /// KAN-79: an appearance kept before the waves came shows them.
    #[test]
    fn the_waves_show_unless_turned_off() {
        let before: Appearance = serde_json::from_str(r#"{"theme":"light"}"#).unwrap();
        assert!(before.waves);
        let off: Appearance = serde_json::from_str(r#"{"waves":false}"#).unwrap();
        assert!(!off.sanitized().waves);
    }

    #[test]
    fn unknown_values_give_way_to_the_defaults() {
        let odd = Appearance {
            theme: "sepia".to_owned(),
            accent: "red".to_owned(),
            font: "Comic Sans".to_owned(),
            palette: "aurora".to_owned(),
            background_dim: 200,
            neon: Neon {
                enabled: true,
                color: "#12345".to_owned(),
                speed: "warp".to_owned(),
            },
            zoom: 1000,
            layout: "grid".to_owned(),
            text_size: 120,
            transparency: "opaque".to_owned(),
            corners: "bevelled".to_owned(),
            arrangement: Arrangement {
                player: "floating".to_owned(),
                menu: "top".to_owned(),
                menu_width: Some(5),
                now_width: Some(9000),
            },
            ..Appearance::default()
        }
        .sanitized();
        let default = Appearance::default();
        assert_eq!(
            odd.arrangement,
            Arrangement {
                menu_width: Some(*MENU_WIDTHS.start()),
                now_width: Some(*NOW_WIDTHS.end()),
                ..Arrangement::default()
            },
            "where they were at first, as wide as they may be"
        );
        assert_eq!(odd.layout, default.layout);
        assert_eq!(odd.transparency, "glass");
        assert_eq!(odd.palette, "base");
        assert_eq!(odd.corners, "round");
        assert_eq!(odd.theme, default.theme);
        assert_eq!(odd.accent, default.accent);
        assert_eq!(odd.font, default.font);
        assert_eq!(odd.background_dim, *BACKGROUND_DIMS.end());
        assert_eq!(odd.neon.color, "", "the main colour");
        assert_eq!(odd.neon.speed, default.neon.speed);
        assert!(odd.neon.enabled);
        assert_eq!(odd.zoom, *ZOOMS.end());
        assert_eq!(odd.text_size, 100, "only the sizes offered");
        let small = Appearance {
            zoom: 10,
            ..Appearance::default()
        }
        .sanitized();
        assert_eq!(small.zoom, *ZOOMS.start());
    }

    /// KAN-157: every block has one place, or they all go back to theirs.
    #[test]
    fn a_damaged_arrangement_of_the_blocks_gives_way_to_the_first() {
        let kept = |columns: &[&[&str]]| {
            Modules {
                columns: columns.iter().map(|column| ids(column)).collect(),
                folded: ids(&["queue", "waves", "player"]),
                hidden: ids(&["library", "library"]),
            }
            .sanitized()
        };
        assert_eq!(
            kept(&[&["library", "queue"], &["equalizer", "player"]]),
            Modules {
                columns: vec![ids(&["library", "queue"]), ids(&["equalizer", "player"])],
                folded: ids(&["player", "queue"]),
                hidden: ids(&["library"]),
            },
            "in the blocks' own order, without what is unknown"
        );
        let all_damaged: [&[&[&str]]; 6] = [
            &[],
            &[&["player", "equalizer"], &["library"]],
            &[&["player", "equalizer", "queue"], &["library", "player"]],
            &[&["player", "equalizer", "queue"], &["library", "waves"]],
            &[&["player", "equalizer", "queue"], &["library"], &[]],
            &[&["player"], &["equalizer"], &["queue"], &["library"]],
        ];
        for damaged in all_damaged {
            assert_eq!(kept(damaged), Modules::default(), "{damaged:?}");
        }
    }

    /// The sizes of the text the Appearance page offers
    /// (src/lib/appearance.ts): the two lists stay the same.
    #[test]
    fn the_interface_offers_the_same_text_sizes() {
        let interface = include_str!("../../../src/lib/appearance.ts");
        // The values, past the list's type (`{ size: number; … }[]`).
        let declared = interface.find("export const TEXT_SIZES").unwrap();
        let start = declared + interface[declared..].find("= [").unwrap();
        let end = start + interface[start..].find("];").unwrap();
        let offered: Vec<u16> = interface[start..end]
            .split("size: ")
            .skip(1)
            .map(|rest| rest[..rest.find(',').unwrap()].parse().unwrap())
            .collect();
        assert_eq!(offered, TEXT_SIZES);
    }

    /// The ids of the list `name` declares in src/lib/appearance.ts.
    fn offered_ids(name: &str) -> Vec<&'static str> {
        ids_in(include_str!("../../../src/lib/appearance.ts"), name)
    }

    fn ids_in<'a>(interface: &'a str, name: &str) -> Vec<&'a str> {
        let declared = interface.find(&format!("export const {name}")).unwrap();
        let start = declared + interface[declared..].find("= [").unwrap();
        let end = start + interface[start..].find("\n];").unwrap();
        interface[start..end]
            .split("id: \"")
            .skip(1)
            .map(|rest| &rest[..rest.find('"').unwrap()])
            .collect()
    }

    /// The layouts, transparencies, fonts, palettes, corners and places the
    /// Appearance page offers (src/lib/appearance.ts, src/lib/arrangement.ts):
    /// the lists stay the same on both sides, and the widths. And the blocks
    /// of the Modules layout (src/lib/modules.ts).
    #[test]
    fn the_interface_offers_the_same_choices() {
        assert_eq!(offered_ids("LAYOUTS"), LAYOUTS);
        assert_eq!(offered_ids("TRANSPARENCIES"), TRANSPARENCIES);
        assert_eq!(offered_ids("FONTS"), FONTS);
        assert_eq!(offered_ids("PALETTES"), PALETTES);
        assert_eq!(offered_ids("CORNERS"), CORNERS);
        let arrangement = include_str!("../../../src/lib/arrangement.ts");
        assert_eq!(ids_in(arrangement, "PLAYER_PLACES"), PLAYER_PLACES);
        assert_eq!(ids_in(arrangement, "MENU_PLACES"), MENU_PLACES);
        for (column, widths) in [("menu", MENU_WIDTHS), ("now", NOW_WIDTHS)] {
            let limits = format!("  {column}: [{}, {}],", widths.start(), widths.end());
            assert!(arrangement.contains(&limits), "{limits}");
        }
        let modules = include_str!("../../../src/lib/modules.ts");
        assert_eq!(ids_in(modules, "MODULES"), MODULES);
        assert!(modules.contains(&format!("const MOST_COLUMNS = {MOST_COLUMNS};")));
        let first = Modules::default().columns;
        let written = serde_json::to_string(&first)
            .unwrap()
            .replace("\",\"", "\", \"");
        let written = written.replace("],[", "], [");
        assert!(
            modules.contains(&format!("columns: {written},")),
            "{written}"
        );
    }

    /// The colours the interface checks (src/lib/appearance.ts, the
    /// `surfaces` of each palette, KAN-117), for the glass of KAN-116 and
    /// the contrast of each palette, are those the page shows: src/styles/base.css
    /// for the base palette, src/themes.css for the others. And the image
    /// under the glass is saturated as the interface counts it
    /// (`GLASS_SATURATE`). The interface's tests cannot read the CSS.
    #[test]
    fn the_glass_checks_the_colours_the_page_shows() {
        /// What follows `start` in `text`, up to `end`.
        fn after<'a>(text: &'a str, start: &str, end: char) -> &'a str {
            let from = text.find(start).unwrap() + start.len();
            &text[from..from + text[from..].find(end).unwrap()]
        }
        /// The block `opening` opens in `text`.
        fn block<'a>(text: &'a str, opening: &str) -> &'a str {
            let from = text.find(opening).unwrap();
            &text[from..from + text[from..].find('}').unwrap()]
        }
        let interface = include_str!("../../../src/lib/appearance.ts");
        let page = include_str!("../../../src/styles/base.css");
        let themes = include_str!("../../../src/themes.css");
        let list = &interface[interface.find("export const PALETTES").unwrap()..];
        let list = &list[..list.find("\n];").unwrap()];
        let mut checked = 0;
        for palette in PALETTES {
            let entry = &list[list.find(&format!("id: \"{palette}\"")).unwrap()..];
            let entry = &entry[..entry.find("waves:").unwrap()];
            let modes = after(entry, "modes: [", ']');
            for (index, mode) in modes.split(", ").enumerate() {
                let mode = mode.trim_matches('"');
                let shown = match (*palette, mode) {
                    ("base", "light") => block(page, ":root {"),
                    ("base", _) => block(page, ":root[data-theme=\"dark\"] {"),
                    // The first mode in the palette's own block, the other
                    // in the block of its theme.
                    _ if index == 0 => {
                        block(themes, &format!(":root[data-palette=\"{palette}\"] {{"))
                    }
                    _ => block(
                        themes,
                        &format!(":root[data-palette=\"{palette}\"][data-theme=\"{mode}\"] {{"),
                    ),
                };
                let colours = block(entry, &format!("{mode}: {{"));
                for (name, variable) in [
                    ("bg", "bg"),
                    ("panel", "panel"),
                    ("border", "border"),
                    ("text", "text"),
                    ("muted", "muted"),
                    ("error", "error"),
                    ("ok", "ok"),
                    ("warningBg", "warning-bg"),
                    ("errorBg", "error-bg"),
                    ("dangerText", "danger-text"),
                ] {
                    assert_eq!(
                        after(shown, &format!("\n  --{variable}: "), ';'),
                        after(colours, &format!(" {name}: \""), '"'),
                        "{palette} {mode} {name}"
                    );
                }
                checked += 1;
            }
        }
        assert_eq!(checked, 25, "each palette in each of its modes");
        let saturate = after(interface, "export const GLASS_SATURATE = ", ';');
        assert!(
            page.contains(&format!("saturate({saturate})")),
            "{saturate}"
        );
    }

    #[test]
    fn a_colour_is_six_hex_digits() {
        assert_eq!(colour("#A78BFA").as_deref(), Some("#a78bfa"));
        for odd in ["a78bfa", "#a78bf", "#a78bfa0", "#g78bfa", "", "#"] {
            assert_eq!(colour(odd), None, "{odd}");
        }
    }

    #[test]
    fn missing_fields_keep_their_defaults_and_bad_json_the_whole_default() {
        let index = index();
        index
            .save_json(APPEARANCE, &serde_json::json!({ "theme": "light" }))
            .unwrap();
        // Saved before KAN-66: the médiathèque, the new layout; before
        // KAN-46: the text at its size, no Mica, no cover behind; before
        // KAN-116: the panels in Verre, more see-through than they were;
        // before KAN-150: their corners round, as they were; before KAN-155:
        // the menu on the left and the player at the bottom, as they were;
        // before KAN-157: the blocks of Modules in their first places.
        assert_eq!(
            index.appearance().unwrap(),
            Appearance {
                theme: "light".to_owned(),
                ..Appearance::default()
            }
        );
        assert_eq!(index.appearance().unwrap().layout, "library");
        assert_eq!(index.appearance().unwrap().transparency, "glass");
        assert_eq!(index.appearance().unwrap().corners, "round");
        // Only the place of the player, kept: the rest as at first.
        index
            .save_json(
                APPEARANCE,
                &serde_json::json!({ "arrangement": { "player": "top", "menuWidth": null } }),
            )
            .unwrap();
        assert_eq!(
            index.appearance().unwrap().arrangement,
            Arrangement {
                player: "top".to_owned(),
                ..Arrangement::default()
            }
        );
        index
            .save_json(APPEARANCE, &serde_json::json!({ "zoom": "big" }))
            .unwrap();
        assert_eq!(index.appearance().unwrap(), Appearance::default());
    }
}
