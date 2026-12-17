//! The update being installed (KAN-133). The installer closes Kanade, which
//! cannot follow it: Kanade keeps the version it leaves and the one it goes
//! to. Started again on the one it left, it says that the other did not
//! install (refused, cancelled, stuck), once. For this PC only, out of the
//! data's backup.

use serde::{Deserialize, Serialize};

use super::index::Index;

const UPDATING: &str = "updating";

#[derive(Serialize, Deserialize)]
struct Updating {
    from: String,
    to: String,
}

/// Whether `text` reads as a version (« 0.20.0 », « 1.0.0-beta.1 »): it
/// comes from GitHub through the interface, and is shown as it is.
fn is_version(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-+".contains(&b))
}

impl Index {
    /// The installer of `to` is about to start, from the version `from`.
    pub fn save_updating(&self, from: &str, to: &str) -> rusqlite::Result<()> {
        if !is_version(to) {
            return Ok(());
        }
        let (from, to) = (from.to_owned(), to.to_owned());
        self.save_json(UPDATING, &Updating { from, to })
    }

    /// The version that did not install, when Kanade still runs the one it
    /// left; told once.
    pub fn take_unfinished_update(&self, running: &str) -> rusqlite::Result<Option<String>> {
        let updating: Option<Updating> = self.json(UPDATING)?;
        self.conn
            .execute("DELETE FROM settings WHERE key = ?1", [UPDATING])?;
        Ok(updating
            .filter(|updating| updating.from == running)
            .map(|updating| updating.to))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_update_that_did_not_install_is_told_once() {
        let index = Index::open_in_memory().unwrap();
        assert_eq!(index.take_unfinished_update("0.19.1").unwrap(), None);
        index.save_updating("0.19.1", "0.20.0").unwrap();
        assert_eq!(
            index.take_unfinished_update("0.19.1").unwrap().as_deref(),
            Some("0.20.0")
        );
        assert_eq!(index.take_unfinished_update("0.19.1").unwrap(), None);
    }

    /// Installed, by the update or by hand: nothing to say, then nor later.
    #[test]
    fn an_update_that_installed_is_forgotten() {
        let index = Index::open_in_memory().unwrap();
        index.save_updating("0.19.1", "0.20.0").unwrap();
        assert_eq!(index.take_unfinished_update("0.20.0").unwrap(), None);
        assert_eq!(index.take_unfinished_update("0.19.1").unwrap(), None);
    }

    #[test]
    fn only_a_version_is_kept() {
        let index = Index::open_in_memory().unwrap();
        let long = "1".repeat(65);
        for text in ["", "<b>1</b>", "0.20.0 ou pas", &long] {
            index.save_updating("0.19.1", text).unwrap();
            assert_eq!(index.take_unfinished_update("0.19.1").unwrap(), None);
        }
        index.save_updating("0.19.1", "1.0.0-beta.1+7").unwrap();
        assert!(index.take_unfinished_update("0.19.1").unwrap().is_some());
    }

    /// Windows Installer asks for a restore point before it installs, and
    /// waits for it without end when the service that makes them is stuck:
    /// the MSI goes without. In the fragment that Tauri links, the one of a
    /// component it names; the MSI built is checked by scripts/check-msi.ps1.
    #[test]
    fn the_msi_asks_for_no_restore_point() {
        let fragment = include_str!("../../windows/associations.wxs");
        assert_eq!(fragment.matches("<Fragment>").count(), 1);
        assert!(fragment.contains(r#"<Property Id="MSIFASTINSTALL" Value="1" />"#));
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let wix = &config["bundle"]["windows"]["wix"];
        assert_eq!(wix["fragmentPaths"][0], "windows/associations.wxs");
        let component = wix["componentRefs"][0].as_str().unwrap();
        assert!(fragment.contains(&format!(r#"<Component Id="{component}""#)));
    }
}
