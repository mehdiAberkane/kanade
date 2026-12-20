//! Lighter covers in the audio files (KAN-58): the pictures bigger than a
//! size chosen (or heavier than `HEAVY_BYTES`) made a smaller JPEG, the
//! pictures other than the cover taken out, or all of them. Written by the
//! safe path of the tags (tag_write.rs), like the cover of KAN-33: a copy
//! edited, read again and checked, then one rename.
//!
//! A file's pictures are seen block by block (ID3v2, APE, an MP4's, the
//! Vorbis comments with a FLAC's own pictures), each with its list in
//! order. A change gives each block its new list; the undo gives it back
//! the one it had (cover_changes.rs keeps them aside).

use std::collections::HashMap;
use std::fs;
use std::io::Seek;
use std::path::Path;
use std::ptr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use lofty::aac::AacFile;
use lofty::ape::ApeFile;
use lofty::config::ParsingMode;
use lofty::file::{FileType, TaggedFile};
use lofty::flac::FlacFile;
use lofty::iff::aiff::AiffFile;
use lofty::iff::wav::WavFile;
use lofty::mp4::{Ilst, Mp4File};
use lofty::mpeg::MpegFile;
use lofty::musepack::MpcFile;
use lofty::ogg::{OggPictureStorage, OpusFile, SpeexFile, VorbisFile};
use lofty::picture::{MimeType, Picture, PictureInformation};
use lofty::prelude::*;
use lofty::tag::{Tag, TagType};
use lofty::wavpack::WavPackFile;
use serde::{Deserialize, Serialize};

use super::album_covers::dimensions;
use super::cover_write::front_covers;
use super::covers::{self, fnv1a_bytes};
use super::fingerprint;
use super::rating::Rated;
use super::scan::LibraryError;
use super::tag_write::{
    Refusal, Rewrite, Tagged, lofty_safely, parse_options, same, same_audio, save, save_unpadded,
    unreadable,
};

/// The sizes a picture may be brought down to, its longest side in pixels.
pub const SIZES: [u32; 5] = [800, 1_000, 1_200, 1_500, 2_000];
/// A picture heavier than this is made lighter even when it is not bigger
/// than the size chosen: Santé's « Pochettes trop lourdes » (docs/sante.md).
pub const HEAVY_BYTES: usize = 1_048_576;
/// What the pictures made lighter may weigh in memory, kept between the
/// estimate and the writing: past it, they are made again.
const MEMO_BYTES: usize = 256 * 1024 * 1024;

/// Which pictures go.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Strip {
    None,
    /// Every picture but the cover (the back, the leaflet, the disc…).
    Others,
    /// Every picture, the cover too.
    All,
}

/// What lightening the covers does, as the interface asks it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LightenOptions {
    /// The longest side the pictures are brought down to, one of `SIZES`.
    pub shrink: Option<u32>,
    pub strip: Strip,
}

impl LightenOptions {
    /// Refused unless it does something, with a size of `SIZES`.
    pub fn checked(self) -> Result<Self, LibraryError> {
        let size_known = self.shrink.is_none_or(|size| SIZES.contains(&size));
        if !size_known || (self.shrink.is_none() && self.strip == Strip::None) {
            return Err(LibraryError::InvalidLighten);
        }
        Ok(self)
    }
}

/// The pictures of a file, block by block: those that hold any, in order.
pub(super) type Blocks = Vec<(TagType, Vec<Picture>)>;

/// The pictures of each block of `file` that holds any.
pub(super) fn blocks_of(file: &TaggedFile) -> Blocks {
    file.tags()
        .iter()
        .filter(|tag| !tag.pictures().is_empty())
        .map(|tag| (tag.tag_type(), tag.pictures().to_vec()))
        .collect()
}

/// What a file's pictures become.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct PicturesChange {
    pub(super) before: Blocks,
    pub(super) after: Blocks,
    /// Its pictures written in base64 (an Ogg's): a third heavier.
    pub(super) base64: bool,
}

/// What a change does to one file, counted.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Counted {
    pub(super) removed: usize,
    pub(super) shrunk: usize,
    pub(super) bytes_before: u64,
    pub(super) bytes_after: u64,
}

impl PicturesChange {
    pub(super) fn counted(&self) -> Counted {
        let (before, after) = (flat(&self.before), flat(&self.after));
        let weight = |list: &[&Picture]| list.iter().map(|p| in_file(p, self.base64)).sum();
        Counted {
            removed: before.len().saturating_sub(after.len()),
            shrunk: after
                .iter()
                .filter(|p| !before.iter().any(|b| b.data() == p.data()))
                .count(),
            bytes_before: weight(&before),
            bytes_after: weight(&after),
        }
    }
}

/// What a picture weighs in its file: its bytes, or in an Ogg its block
/// (32 bytes of sizes, its type of file and description) in base64, in a
/// comment of its own, and one byte more every 255 to cut it into pages.
fn in_file(picture: &Picture, base64: bool) -> u64 {
    let bytes = picture.data().len() as u64;
    if !base64 {
        return bytes;
    }
    let mime = picture.mime_type().map_or(0, |m| m.as_str().len() as u64);
    let description = picture.description().map_or(0, |d| d.len() as u64);
    let block = 32 + mime + description + bytes;
    let comment = 4 + "METADATA_BLOCK_PICTURE=".len() as u64 + 4 * block.div_ceil(3);
    comment + comment / 255
}

/// Every picture of `blocks`, in their order.
fn flat(blocks: &Blocks) -> Vec<&Picture> {
    blocks.iter().flat_map(|(_, list)| list.iter()).collect()
}

/// The pictures made lighter, kept by their print, their length and the
/// size asked: the estimate makes them, the writing finds them. And the
/// estimate running, stopped when a newer one starts or the window closes.
#[derive(Default)]
pub struct Lightening {
    memo: Mutex<Memo>,
    run: AtomicU64,
}

/// A picture made lighter: its print, its length, the size asked.
type MemoKey = (u64, usize, u32);

#[derive(Default)]
struct Memo {
    found: HashMap<MemoKey, Option<Arc<Vec<u8>>>>,
    bytes: usize,
}

impl Lightening {
    /// A new estimate: the one running stops.
    pub fn begin(&self) -> u64 {
        self.run.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Whether the estimate `run` is still the last one.
    pub fn current(&self, run: u64) -> bool {
        self.run.load(Ordering::SeqCst) == run
    }

    /// The estimate running stops.
    pub fn stop(&self) {
        self.run.fetch_add(1, Ordering::SeqCst);
    }

    /// `picture` made lighter for `max`: a JPEG of quality 90 whose longest
    /// side is at most `max`, when the picture is bigger than that or
    /// heavier than `HEAVY_BYTES`, and only if the JPEG weighs less. None:
    /// it stays as it is.
    fn lighter(&self, picture: &Picture, max: u32) -> Option<Picture> {
        let data = picture.data();
        let big = matches!(dimensions(data), (Some(w), Some(h)) if w.max(h) > max);
        if !big && data.len() <= HEAVY_BYTES {
            return None;
        }
        let key = (fnv1a_bytes(data), data.len(), max);
        let known = self
            .memo
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .found
            .get(&key)
            .cloned();
        let jpeg = match known {
            Some(found) => found,
            None => {
                // Made outside the lock: another estimate may read meanwhile.
                let made = covers::reduce(data, max)
                    .filter(|jpeg| jpeg.len() < data.len())
                    .map(Arc::new);
                let mut memo = self.memo.lock().unwrap_or_else(PoisonError::into_inner);
                let weight = made.as_ref().map_or(0, |jpeg| jpeg.len());
                if memo.bytes + weight > MEMO_BYTES {
                    memo.found.clear();
                    memo.bytes = 0;
                }
                memo.bytes += weight;
                memo.found.insert(key, made.clone());
                made
            }
        }?;
        let mut lighter = Picture::unchecked(jpeg.to_vec())
            .pic_type(picture.pic_type())
            .mime_type(MimeType::Jpeg);
        if let Some(description) = picture.description() {
            lighter = lighter.description(description.to_owned());
        }
        Some(lighter.build())
    }
}

/// The pictures kept when the others go: the front covers, else the first
/// picture (Kanade shows it as the cover, track.rs).
fn covers_kept(file: &TaggedFile) -> Vec<&Picture> {
    let fronts = front_covers(file);
    if fronts.is_empty() {
        file.tags().iter().flat_map(Tag::pictures).take(1).collect()
    } else {
        fronts
    }
}

/// The covers of a file made lighter as `options` say.
pub(super) struct Lighten<'a> {
    pub(super) options: LightenOptions,
    pub(super) lightening: &'a Lightening,
}

impl Lighten<'_> {
    fn lightened(&self, file: &TaggedFile) -> Blocks {
        let kept = covers_kept(file);
        let stays = |picture: &Picture| match self.options.strip {
            Strip::None => true,
            Strip::Others => kept.iter().any(|k| ptr::eq(*k, picture)),
            Strip::All => false,
        };
        file.tags()
            .iter()
            .filter(|tag| !tag.pictures().is_empty())
            .map(|tag| {
                let pictures = tag
                    .pictures()
                    .iter()
                    .filter(|p| stays(p))
                    .map(|p| {
                        self.options
                            .shrink
                            .and_then(|max| self.lightening.lighter(p, max))
                            .unwrap_or_else(|| p.clone())
                    })
                    .collect();
                (tag.tag_type(), pictures)
            })
            .collect()
    }
}

impl Rewrite for Lighten<'_> {
    type Plan = PicturesChange;

    fn plan(&self, before: &Tagged) -> Result<Option<Self::Plan>, Refusal> {
        let was = blocks_of(&before.file);
        let after = self.lightened(&before.file);
        let base64 = matches!(
            before.file.file_type(),
            FileType::Vorbis | FileType::Opus | FileType::Speex
        );
        Ok((after != was).then_some(PicturesChange {
            before: was,
            after,
            base64,
        }))
    }

    fn edit(
        &self,
        io: &mut fs::File,
        file_type: FileType,
        mode: ParsingMode,
        plan: &Self::Plan,
    ) -> Result<(), Refusal> {
        edit_pictures(io, file_type, mode, &plan.after)
    }

    fn check(&self, before: &Tagged, after: &Tagged, plan: &Self::Plan) -> Result<(), Refusal> {
        check_pictures(before, after, &plan.after)
    }

    fn check_sound(
        &self,
        original: &Path,
        copy: &Path,
        file_type: FileType,
    ) -> Result<(), Refusal> {
        same_sound(original, copy, file_type)
    }
}

/// The pictures a file held before a change, given back to its blocks.
pub(super) struct Restore(pub(super) Blocks);

impl Rewrite for Restore {
    type Plan = ();

    fn plan(&self, before: &Tagged) -> Result<Option<()>, Refusal> {
        let now = blocks_of(&before.file);
        let already = self
            .0
            .iter()
            .all(|(tag_type, list)| wanted(&now, *tag_type).unwrap_or_default() == list.as_slice());
        Ok((!already).then_some(()))
    }

    fn edit(
        &self,
        io: &mut fs::File,
        file_type: FileType,
        mode: ParsingMode,
        (): &(),
    ) -> Result<(), Refusal> {
        edit_pictures(io, file_type, mode, &self.0)
    }

    fn check(&self, before: &Tagged, after: &Tagged, (): &()) -> Result<(), Refusal> {
        check_pictures(before, after, &self.0)
    }

    fn check_sound(
        &self,
        original: &Path,
        copy: &Path,
        file_type: FileType,
    ) -> Result<(), Refusal> {
        same_sound(original, copy, file_type)
    }
}

/// An MP4 made smaller has its sound moved, and the table of where it is
/// rewritten by lofty: the copy must decode as the original does.
fn same_sound(original: &Path, copy: &Path, file_type: FileType) -> Result<(), Refusal> {
    if file_type != FileType::Mp4 {
        return Ok(());
    }
    // A copy that cannot be checked is not taken: without the original's
    // print, two missing prints would look the same (KAN-98).
    let Some(print) = fingerprint::print(original) else {
        return Err(Refusal::Failed {
            message: "the sound of the file could not be decoded to check the copy".to_owned(),
        });
    };
    if fingerprint::print(copy) == Some(print) {
        return Ok(());
    }
    Err(Refusal::Failed {
        message: "the copy written differs: the sound".to_owned(),
    })
}

/// An MP4's tag given `pictures`. lofty fills a tag that got smaller with a
/// `free` atom, the file as big as before, unless the tag goes: it goes
/// first, the file made smaller, then comes back without padding.
fn mp4_pictures(io: &mut fs::File, mode: ParsingMode, pictures: &[Picture]) -> Result<(), Refusal> {
    let read = |io: &mut fs::File| {
        io.rewind().map_err(|e| Refusal::Failed {
            message: e.to_string(),
        })?;
        Mp4File::read_from(io, parse_options(mode)).map_err(|e| unreadable(&e))
    };
    let mut f = read(io)?;
    let ilst = match f.remove_ilst() {
        Some(tag) => with_pictures(tag, pictures),
        None if !pictures.is_empty() => with_pictures(Ilst::default(), pictures),
        None => return Ok(()),
    };
    f.set_ilst(Ilst::default());
    save_unpadded(&mut f, io)?;
    let mut f = read(io)?;
    f.set_ilst(ilst);
    save_unpadded(&mut f, io)
}

/// The pictures `blocks` lists for the block `tag_type`, if it lists it.
fn wanted(blocks: &Blocks, tag_type: TagType) -> Option<&[Picture]> {
    blocks
        .iter()
        .find(|(t, _)| *t == tag_type)
        .map(|(_, pictures)| pictures.as_slice())
}

/// `tag` holding `pictures`, and no other: lofty keeps aside what a generic
/// `Tag` cannot hold, and puts it back. The ratings, which lofty would
/// round or drop, are kept aside by Kanade (rating.rs).
fn with_pictures<T>(mut tag: T, pictures: &[Picture]) -> T
where
    T: SplitTag + Rated,
    T::Remainder: MergeTag<Merged = T>,
{
    let ratings = tag.take();
    let (rest, mut generic) = tag.split_tag();
    while !generic.pictures().is_empty() {
        generic.remove_picture(0);
    }
    for picture in pictures {
        generic.push_picture(picture.clone());
    }
    let mut edited = rest.merge_tag(generic);
    edited.put_back(ratings, None, false);
    edited
}

/// Pictures stored the Ogg way (a FLAC's own, Vorbis comments): `pictures`
/// in place of those there.
fn ogg_pictures(storage: &mut impl OggPictureStorage, pictures: &[Picture]) {
    let _ = storage.remove_pictures();
    for picture in pictures {
        let info = PictureInformation::from_picture(picture).unwrap_or_default();
        // Only an icon replaces another, and the file held one at most.
        let _ = storage.insert_picture(picture.clone(), Some(info));
    }
}

/// Reads the file as `$file` and gives each of its blocks listed in
/// `$blocks` those pictures (a block missing is made when it gets some),
/// then saves it.
macro_rules! pictures_file {
    ($file:ty, $io:ident, $mode:ident, $blocks:ident,
     [$($remove:ident / $set:ident as $tag_type:expr),+]) => {{
        let mut f = <$file>::read_from($io, parse_options($mode)).map_err(|e| unreadable(&e))?;
        $(
            if let Some(pictures) = wanted($blocks, $tag_type) {
                match f.$remove() {
                    Some(tag) => {
                        f.$set(with_pictures(tag, pictures));
                    }
                    None if !pictures.is_empty() => {
                        f.$set(with_pictures(Default::default(), pictures));
                    }
                    None => {}
                }
            }
        )+
        save(&mut f, $io)
    }};
}

/// The same for an Ogg file, whose Vorbis comments are always there.
macro_rules! pictures_ogg {
    ($file:ty, $io:ident, $mode:ident, $blocks:ident) => {{
        let mut f = <$file>::read_from($io, parse_options($mode)).map_err(|e| unreadable(&e))?;
        if let Some(pictures) = wanted($blocks, TagType::VorbisComments) {
            let mut tag = f.remove_vorbis_comments();
            ogg_pictures(&mut tag, pictures);
            f.set_vorbis_comments(tag);
        }
        save(&mut f, $io)
    }};
}

fn edit_pictures(
    io: &mut fs::File,
    file_type: FileType,
    mode: ParsingMode,
    blocks: &Blocks,
) -> Result<(), Refusal> {
    lofty_safely(|| match file_type {
        FileType::Mpeg => pictures_file!(
            MpegFile,
            io,
            mode,
            blocks,
            [
                remove_id3v2 / set_id3v2 as TagType::Id3v2,
                remove_ape / set_ape as TagType::Ape
            ]
        ),
        FileType::Aac => pictures_file!(
            AacFile,
            io,
            mode,
            blocks,
            [remove_id3v2 / set_id3v2 as TagType::Id3v2]
        ),
        FileType::Wav => pictures_file!(
            WavFile,
            io,
            mode,
            blocks,
            [remove_id3v2 / set_id3v2 as TagType::Id3v2]
        ),
        FileType::Aiff => pictures_file!(
            AiffFile,
            io,
            mode,
            blocks,
            [remove_id3v2 / set_id3v2 as TagType::Id3v2]
        ),
        FileType::WavPack => pictures_file!(
            WavPackFile,
            io,
            mode,
            blocks,
            [remove_ape / set_ape as TagType::Ape]
        ),
        FileType::Ape => pictures_file!(
            ApeFile,
            io,
            mode,
            blocks,
            [
                remove_ape / set_ape as TagType::Ape,
                remove_id3v2 / set_id3v2 as TagType::Id3v2
            ]
        ),
        FileType::Mpc => pictures_file!(
            MpcFile,
            io,
            mode,
            blocks,
            [
                remove_ape / set_ape as TagType::Ape,
                remove_id3v2 / set_id3v2 as TagType::Id3v2
            ]
        ),
        FileType::Mp4 => match wanted(blocks, TagType::Mp4Ilst) {
            Some(pictures) => mp4_pictures(io, mode, pictures),
            None => Ok(()),
        },
        FileType::Flac => {
            let mut f = FlacFile::read_from(io, parse_options(mode)).map_err(|e| unreadable(&e))?;
            // lofty shows a FLAC's own pictures with its Vorbis comments.
            if let Some(pictures) = wanted(blocks, TagType::VorbisComments) {
                if let Some(mut comments) = f.remove_vorbis_comments() {
                    let _ = comments.remove_pictures();
                    f.set_vorbis_comments(comments);
                }
                ogg_pictures(&mut f, pictures);
            }
            if let Some(pictures) = wanted(blocks, TagType::Id3v2) {
                match f.remove_id3v2() {
                    Some(tag) => {
                        f.set_id3v2(with_pictures(tag, pictures));
                    }
                    None if !pictures.is_empty() => {
                        f.set_id3v2(with_pictures(Default::default(), pictures));
                    }
                    None => {}
                }
            }
            save(&mut f, io)
        }
        FileType::Vorbis => pictures_ogg!(VorbisFile, io, mode, blocks),
        FileType::Opus => pictures_ogg!(OpusFile, io, mode, blocks),
        FileType::Speex => pictures_ogg!(SpeexFile, io, mode, blocks),
        _ => Err(Refusal::Unsupported),
    })?
}

/// The copy is the file with each block's pictures as `blocks` lists them,
/// and nothing else changed: the same audio and rating, every block still
/// there with its items, the blocks not listed with their pictures.
fn check_pictures(before: &Tagged, after: &Tagged, blocks: &Blocks) -> Result<(), Refusal> {
    let differs = |what: &str| {
        Err(Refusal::Failed {
            message: format!("the copy written differs: {what}"),
        })
    };
    if after.stars != before.stars {
        return differs("the rating");
    }
    let (before, after) = (&before.file, &after.file);
    if !same_audio(before, after) {
        return differs("audio properties");
    }
    for tag in before.tags() {
        let Some(written) = after.tag(tag.tag_type()) else {
            // A block left with no item nor picture is not written.
            let emptied = wanted(blocks, tag.tag_type()).is_some_and(<[Picture]>::is_empty);
            if tag.items().next().is_none() && emptied {
                continue;
            }
            return differs("a block of tags is missing");
        };
        if !same(tag.items().collect(), written.items().collect()) {
            return differs("items");
        }
    }
    let primary = before.primary_tag_type();
    let added = after.tags().iter().any(|tag| {
        let t = tag.tag_type();
        let given = wanted(blocks, t).is_some_and(|list| !list.is_empty());
        before.tag(t).is_none() && t != primary && !given
    });
    if added {
        return differs("a block of tags was added");
    }
    let mp4 = before.file_type() == FileType::Mp4;
    let types = before.tags().iter().chain(after.tags()).map(Tag::tag_type);
    for tag_type in types.chain(blocks.iter().map(|(t, _)| *t)) {
        let now = after.tag(tag_type).map_or(&[][..], Tag::pictures);
        let expected = wanted(blocks, tag_type)
            .unwrap_or_else(|| before.tag(tag_type).map_or(&[][..], Tag::pictures));
        let as_expected = if mp4 {
            // An MP4 keeps no type nor description: its pictures by their
            // bytes, in order.
            now.len() == expected.len()
                && now
                    .iter()
                    .zip(expected)
                    .all(|(a, b)| a.data() == b.data() && a.mime_type() == b.mime_type())
        } else {
            same(expected.iter().collect(), now.iter().collect())
        };
        if !as_expected {
            return differs("the pictures");
        }
    }
    Ok(())
}

/// A block's name in the journal of the covers.
pub(super) fn block_name(tag_type: TagType) -> &'static str {
    match tag_type {
        TagType::Id3v2 => "id3v2",
        TagType::Ape => "ape",
        TagType::VorbisComments => "vorbis",
        TagType::Mp4Ilst => "mp4",
        _ => "other",
    }
}

/// The block a name of the journal stands for.
pub(super) fn block_of(name: &str) -> Option<TagType> {
    match name {
        "id3v2" => Some(TagType::Id3v2),
        "ape" => Some(TagType::Ape),
        "vorbis" => Some(TagType::VorbisComments),
        "mp4" => Some(TagType::Mp4Ilst),
        _ => None,
    }
}

#[cfg(test)]
mod tests;
