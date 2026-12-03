//! What the covers of an album are (KAN-33): every picture in its tracks'
//! tags, told apart by its bytes, with its kind, its size and how many
//! tracks hold it; and the image of its folder. Read from the files, not
//! from the cache of thumbnails; a file only in the cloud is not read.

use std::collections::HashMap;
use std::fs;
use std::io::Cursor;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;

use image::ImageReader;
use lofty::picture::PictureType;
use serde::Serialize;

use super::covers::{fnv1a_bytes, folder_image_path, read_bounded};
use super::paths;
use super::track::{read_cover, read_pictures};

/// The key of a folder's image among an album's pictures.
pub const FOLDER_KEY: &str = "folder";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PictureKind {
    Front,
    Back,
    Leaflet,
    Media,
    Artist,
    Other,
}

impl PictureKind {
    fn of(picture_type: PictureType) -> Self {
        match picture_type {
            PictureType::CoverFront => Self::Front,
            PictureType::CoverBack => Self::Back,
            PictureType::Leaflet => Self::Leaflet,
            PictureType::Media => Self::Media,
            PictureType::LeadArtist | PictureType::Artist | PictureType::Band => Self::Artist,
            _ => Self::Other,
        }
    }
}

/// One picture of the album's tracks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PictureInfo {
    /// A print of its bytes: the same picture in several tracks is one.
    pub key: String,
    pub kind: PictureKind,
    pub mime: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub bytes: usize,
    /// The tracks that hold it.
    pub tracks: usize,
    /// Taken for a front cover in one track at least.
    pub front: bool,
}

/// The cover image of the album's folder (`cover.jpg`…).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub name: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub bytes: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumPictures {
    /// The tracks asked about.
    pub tracks: usize,
    /// Those whose file was read.
    pub read: usize,
    /// Read, and without a front cover.
    pub without: usize,
    /// The front covers first, then the others, as first met.
    pub pictures: Vec<PictureInfo>,
    pub folder: Option<FolderInfo>,
}

/// Whether the file may be read: there, and not only in the cloud.
fn readable(path: &Path) -> bool {
    fs::metadata(paths::for_io(path)).is_ok_and(|m| !paths::is_online_only(&m))
}

fn key_of(data: &[u8]) -> String {
    format!("{:016x}", fnv1a_bytes(data))
}

/// The image's width and height, read from its header only.
pub fn dimensions(bytes: &[u8]) -> (Option<u32>, Option<u32>) {
    catch_unwind(AssertUnwindSafe(|| {
        ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .ok()?
            .into_dimensions()
            .ok()
    }))
    .ok()
    .flatten()
    .map_or((None, None), |(w, h)| (Some(w), Some(h)))
}

/// The pictures of the files at `paths` (the album's tracks that are there),
/// `asked` tracks in all.
pub fn album_pictures(paths: &[&Path], asked: usize) -> AlbumPictures {
    let mut found = AlbumPictures {
        tracks: asked,
        ..AlbumPictures::default()
    };
    let mut at: HashMap<String, usize> = HashMap::new();
    for path in paths.iter().filter(|p| readable(p)) {
        let Some(pictures) = read_pictures(path) else {
            continue;
        };
        found.read += 1;
        if !pictures.iter().any(|(_, front)| *front) {
            found.without += 1;
        }
        let mut seen_here = Vec::new();
        for (picture, front) in pictures {
            let key = key_of(picture.data());
            let index = *at.entry(key.clone()).or_insert_with(|| {
                let (width, height) = dimensions(picture.data());
                found.pictures.push(PictureInfo {
                    key: key.clone(),
                    kind: PictureKind::of(picture.pic_type()),
                    mime: picture.mime_type().map(|m| m.as_str().to_owned()),
                    width,
                    height,
                    bytes: picture.data().len(),
                    tracks: 0,
                    front: false,
                });
                found.pictures.len() - 1
            });
            let info = &mut found.pictures[index];
            info.front |= front;
            // An MP4 types no picture: its cover is a front cover all the same.
            if front {
                info.kind = PictureKind::Front;
            }
            if !seen_here.contains(&index) {
                seen_here.push(index);
                info.tracks += 1;
            }
        }
    }
    // Front covers first, each group as first met.
    found.pictures.sort_by_key(|p| !p.front);
    found.folder = paths
        .iter()
        .find_map(|p| folder_image_path(p))
        .and_then(|image| {
            let bytes = read_bounded(&image)?;
            let (width, height) = dimensions(&bytes);
            Some(FolderInfo {
                name: image
                    .file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
                width,
                height,
                bytes: bytes.len() as u64,
            })
        });
    found
}

/// The cover Kanade shows for the file (its front cover, else its first
/// picture), unless it is not there or only in the cloud.
pub fn shown_cover(path: &Path) -> Option<Vec<u8>> {
    if readable(path) {
        read_cover(path)
    } else {
        None
    }
}

/// The bytes of the picture `key` of the files at `paths`, or of their
/// folder's image (`FOLDER_KEY`).
pub fn picture_bytes(paths: &[&Path], key: &str) -> Option<Vec<u8>> {
    if key == FOLDER_KEY {
        return paths
            .iter()
            .find_map(|p| folder_image_path(p))
            .and_then(|image| read_bounded(&image));
    }
    paths
        .iter()
        .filter(|p| readable(p))
        .filter_map(|p| read_pictures(p))
        .flatten()
        .find(|(picture, _)| key_of(picture.data()) == key)
        .map(|(picture, _)| picture.into_data())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::library::cover_write::{jpeg_cover, write_cover};
    use crate::library::track::tests::{PNG_1X1, stamp_of, tagged_copy};

    fn jpeg() -> Vec<u8> {
        let image = image::RgbImage::from_pixel(30, 20, image::Rgb([10, 200, 90]));
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90)
            .encode_image(&image)
            .unwrap();
        out
    }

    #[test]
    fn lists_each_picture_once_with_its_tracks_and_the_folders_image() {
        let dir = tempfile::tempdir().unwrap();
        let paths: Vec<_> = ["a.mp3", "b.flac", "c.m4a"]
            .iter()
            .map(|name| {
                let path = dir.path().join(name);
                tagged_copy(&format!("tone.{}", &name[2..]), &path, name);
                path
            })
            .collect();
        // The third track gets another cover: two front covers in all.
        let other = jpeg();
        write_cover(
            &paths[2],
            stamp_of(&paths[2]),
            Some(&jpeg_cover(other.clone())),
        )
        .unwrap();
        fs::write(dir.path().join("Cover.JPG"), jpeg()).unwrap();
        let refs: Vec<&Path> = paths.iter().map(PathBuf::as_path).collect();
        let found = album_pictures(&refs, 4);
        assert_eq!((found.tracks, found.read, found.without), (4, 3, 0));
        let shown: Vec<(usize, usize, bool, PictureKind)> = found
            .pictures
            .iter()
            .map(|p| (p.bytes, p.tracks, p.front, p.kind))
            .collect();
        assert_eq!(
            shown,
            [
                (PNG_1X1.len(), 2, true, PictureKind::Front),
                (other.len(), 1, true, PictureKind::Front),
            ]
        );
        assert_eq!(
            (found.pictures[0].width, found.pictures[0].height),
            (Some(1), Some(1))
        );
        assert_eq!(found.pictures[0].mime.as_deref(), Some("image/png"));
        let folder = found.folder.unwrap();
        assert_eq!(
            (folder.name.as_str(), folder.width, folder.height),
            ("Cover.JPG", Some(30), Some(20))
        );

        assert_eq!(picture_bytes(&refs, &found.pictures[1].key), Some(other));
        assert_eq!(picture_bytes(&refs, FOLDER_KEY), Some(jpeg()));
        assert_eq!(picture_bytes(&refs, "0000000000000000"), None);

        // Without its cover, a track counts among those without.
        write_cover(&paths[0], stamp_of(&paths[0]), None).unwrap();
        assert_eq!(album_pictures(&refs, 3).without, 1);
        let gone = dir.path().join("gone.mp3");
        assert_eq!(album_pictures(&[gone.as_path()], 1).read, 0);
    }

    #[test]
    fn tells_the_kinds_apart() {
        assert_eq!(PictureKind::of(PictureType::CoverBack), PictureKind::Back);
        assert_eq!(PictureKind::of(PictureType::Leaflet), PictureKind::Leaflet);
        assert_eq!(PictureKind::of(PictureType::Media), PictureKind::Media);
        assert_eq!(PictureKind::of(PictureType::Band), PictureKind::Artist);
        assert_eq!(PictureKind::of(PictureType::Icon), PictureKind::Other);
        assert_eq!(dimensions(b"not an image"), (None, None));
    }
}
