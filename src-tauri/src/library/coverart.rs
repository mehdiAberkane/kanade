//! Cover Art Archive (KAN-69): the images of an album's edition, found by
//! MusicBrainz (library/musicbrainz.rs), on the user's demand only.
//!
//! What Cover Art Archive receives: the edition's identifier (a MusicBrainz
//! release), with Kanade's name (online.rs). It keeps its files at the
//! Internet Archive (archive.org), where it sends each request: both see
//! the computer's IP address, as any website does. Nothing about the files.
//!
//! What comes back is data: so many images at most, an image's identifier
//! made of digits only, its comment read as a tag. Kanade makes each
//! address itself, of the edition's and the image's identifiers: never one
//! the answer gives. Every image is decoded and made anew before it is
//! shown or written (covers.rs).

use std::collections::HashMap;

use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};

use super::album_covers::PictureKind;
use super::covers::CoverSize;
use super::musicbrainz::{is_mbid, text};
use super::scan::LibraryError;
use super::service::LibraryService;
use crate::online::{Fetch, NetError, Url};

const API: &str = "https://coverartarchive.org/release/";
/// The images of an edition listed: a booklet's pages, not a scan archive.
const MAX_IMAGES: usize = 40;
/// An image's identifier: digits, far fewer than this.
const MAX_ID_DIGITS: usize = 20;
/// The width of the image shown in the list.
const SMALL: u32 = 250;
/// The image taken for a cover, when Cover Art Archive has it this large;
/// else `MEDIUM`. Its original can weigh megabytes, more than `MAX_BODY`.
const LARGE: u32 = 1200;
const MEDIUM: u32 = 500;

/// An image of an edition, as the interface lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineImage {
    /// Cover Art Archive's identifier: digits only.
    pub id: String,
    pub kind: PictureKind,
    /// What it shows, as its sender wrote it: « Digipak », « page 3 ».
    pub comment: Option<String>,
    /// The width of its version taken for a cover.
    #[serde(skip)]
    pub large: u32,
}

/// The images Cover Art Archive has of `release`, the front cover first;
/// none when it has none.
pub async fn images<F: Fetch>(fetch: &F, release: &str) -> Result<Vec<OnlineImage>, NetError> {
    if !is_mbid(release) {
        return Err(NetError::NotAllowed);
    }
    match fetch.get(address(release)).await {
        Ok(body) => read(&body),
        // An edition without images.
        Err(NetError::Status { code: 404 }) => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

/// `image` of `release`, as Cover Art Archive sends it: a JPEG to decode,
/// `SMALL` wide for the list, its `large` version for a cover.
pub async fn image<F: Fetch>(
    fetch: &F,
    release: &str,
    image: &OnlineImage,
    size: CoverSize,
) -> Result<Vec<u8>, NetError> {
    if !is_mbid(release) || !is_image_id(&image.id) {
        return Err(NetError::NotAllowed);
    }
    let width = match size {
        CoverSize::Small => SMALL,
        CoverSize::Large => image.large,
    };
    fetch
        .get(address(&format!("{release}/{}-{width}.jpg", image.id)))
        .await
}

fn address(path: &str) -> Url {
    // `path` is made here, of identifiers checked by `is_mbid` and
    // `is_image_id`.
    Url::parse(&format!("{API}{path}")).expect("a Cover Art Archive address")
}

fn is_image_id(id: &str) -> bool {
    (1..=MAX_ID_DIGITS).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit())
}

fn read(body: &[u8]) -> Result<Vec<OnlineImage>, NetError> {
    let listing: Listing = serde_json::from_slice(body).map_err(|_| NetError::BadResponse)?;
    // Each image read on its own: one Kanade cannot read is left, not all.
    let mut images: Vec<OnlineImage> = listing
        .images
        .unwrap_or_default()
        .into_iter()
        .filter_map(|image| serde_json::from_value::<Image>(image).ok()?.read())
        .take(MAX_IMAGES)
        .collect();
    // The front cover first; the others in Cover Art Archive's order.
    images.sort_by_key(|image| image.kind != PictureKind::Front);
    Ok(images)
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Listing {
    images: Option<Vec<serde_json::Value>>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Image {
    id: Option<ImageId>,
    front: bool,
    back: bool,
    types: Vec<String>,
    comment: Option<String>,
    /// The versions it has, by width: « 250 », « 500 », « 1200 ».
    thumbnails: Option<HashMap<String, IgnoredAny>>,
}

/// Cover Art Archive writes its identifiers as numbers, older answers as
/// texts.
#[derive(Deserialize)]
#[serde(untagged)]
enum ImageId {
    Number(u64),
    Text(String),
}

impl Image {
    fn read(self) -> Option<OnlineImage> {
        let id = match self.id? {
            ImageId::Number(n) => n.to_string(),
            ImageId::Text(text) => text,
        };
        if !is_image_id(&id) {
            return None;
        }
        let typed = |name: &str| self.types.iter().any(|t| t == name);
        let kind = if self.front || typed("Front") {
            PictureKind::Front
        } else if self.back || typed("Back") {
            PictureKind::Back
        } else if typed("Booklet") || typed("Liner") {
            PictureKind::Leaflet
        } else if typed("Medium") {
            PictureKind::Media
        } else {
            PictureKind::Other
        };
        let large = if self
            .thumbnails
            .as_ref()
            .is_some_and(|sizes| sizes.contains_key(&LARGE.to_string()))
        {
            LARGE
        } else {
            MEDIUM
        };
        Some(OnlineImage {
            id,
            kind,
            comment: text(self.comment),
            large,
        })
    }
}

impl LibraryService {
    /// Refused while the search online is off (Réglages): nothing leaves
    /// the PC until the user turns it on.
    pub fn online_allowed(&self) -> Result<(), LibraryError> {
        if self.settings()?.online_lookup {
            Ok(())
        } else {
            Err(LibraryError::OnlineOff)
        }
    }

    /// The images Cover Art Archive has of `release`.
    pub async fn online_images<F: Fetch>(
        &self,
        fetch: &F,
        release: &str,
    ) -> Result<Vec<OnlineImage>, LibraryError> {
        self.online_allowed()?;
        images(fetch, release)
            .await
            .map_err(|error| LibraryError::Online { error })
    }

    /// `found`'s bytes, as Cover Art Archive sends them: not yet decoded.
    pub async fn online_image<F: Fetch>(
        &self,
        fetch: &F,
        release: &str,
        found: &OnlineImage,
        size: CoverSize,
    ) -> Result<Vec<u8>, LibraryError> {
        self.online_allowed()?;
        image(fetch, release, found, size)
            .await
            .map_err(|error| LibraryError::Online { error })
    }
}

#[cfg(test)]
mod tests;
