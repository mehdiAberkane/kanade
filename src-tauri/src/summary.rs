//! What the interface makes and the user saves where they choose: the
//! statistics' summary (KAN-36), as text or as the PNG picture it drew, and
//! the list shown, as CSV (KAN-94). Only these come in: a text of a
//! reasonable size, bytes that start as a PNG does. Nothing is read back.

use std::path::Path;

use crate::library::LibraryError;
use crate::library::whole_file::{self, Over};

/// Far above a summary's few kilobytes.
pub const MAX_TEXT_BYTES: usize = 1024 * 1024;
/// Far above the list of 50,000 tracks with every column, about 15 MB.
pub const MAX_LIST_BYTES: usize = 256 * 1024 * 1024;
/// Far above a summary picture's few hundred kilobytes.
pub const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// A text the interface made, refused when it is far too long.
pub fn check_text(text: &str, max_bytes: usize) -> Result<(), LibraryError> {
    if text.len() > max_bytes {
        return Err(LibraryError::NotASummary);
    }
    Ok(())
}

/// A PNG the interface drew, refused when it is not one or far too big.
pub fn check_image(png: &[u8]) -> Result<(), LibraryError> {
    if png.len() > MAX_IMAGE_BYTES || !png.starts_with(&PNG_SIGNATURE) {
        return Err(LibraryError::NotASummary);
    }
    Ok(())
}

/// Writes it to the file the user chose.
pub fn write(to: &Path, bytes: &[u8]) -> Result<(), LibraryError> {
    // Written whole (KAN-109): the file chosen over in the dialog stays as
    // it was if the write is cut short.
    whole_file::write(to, bytes, Over::Replace).map_err(|e| LibraryError::Io {
        message: e.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn takes_a_text_of_reasonable_size_and_a_real_png() {
        assert_eq!(check_text("50 000 morceaux", MAX_TEXT_BYTES), Ok(()));
        let long = "x".repeat(MAX_TEXT_BYTES + 1);
        assert_eq!(
            check_text(&long, MAX_TEXT_BYTES),
            Err(LibraryError::NotASummary)
        );
        assert_eq!(check_text(&long, MAX_LIST_BYTES), Ok(()));
        let mut png = PNG_SIGNATURE.to_vec();
        png.extend_from_slice(b"IHDR");
        assert_eq!(check_image(&png), Ok(()));
        assert_eq!(check_image(b"GIF89a"), Err(LibraryError::NotASummary));
        let mut huge = PNG_SIGNATURE.to_vec();
        huge.resize(MAX_IMAGE_BYTES + 1, 0);
        assert_eq!(check_image(&huge), Err(LibraryError::NotASummary));
    }

    #[test]
    fn writes_where_told_and_says_why_it_could_not() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("résumé.txt");
        write(&to, b"Kanade").unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"Kanade");
        assert!(matches!(
            write(&dir.path().join("absent").join("x.txt"), b"x"),
            Err(LibraryError::Io { .. })
        ));
    }
}
