//! A front cover written into the audio files (KAN-33), by the safe path of
//! the tags (tag_write.rs): a copy edited, read again and checked, then one
//! rename. A failure at any step leaves the original as it was.
//!
//! The cover goes into the block the format reads its pictures from (ID3v2,
//! a FLAC's own pictures, an MP4's, the Vorbis comments of an Ogg file,
//! APE), the block made from the others when missing. The front covers
//! there before are taken out of every block; every other picture and item
//! stays as it was. An MP4 does not type its pictures: its cover is its
//! first one, replaced in place.

use std::fs;
use std::path::Path;

use lofty::aac::AacFile;
use lofty::ape::ApeFile;
use lofty::config::ParsingMode;
use lofty::file::{FileType, TaggedFile};
use lofty::flac::FlacFile;
use lofty::iff::aiff::AiffFile;
use lofty::iff::wav::WavFile;
use lofty::mp4::Mp4File;
use lofty::mpeg::MpegFile;
use lofty::musepack::MpcFile;
use lofty::ogg::{OggPictureStorage, OpusFile, SpeexFile, VorbisFile};
use lofty::picture::{MimeType, Picture, PictureInformation, PictureType};
use lofty::prelude::*;
use lofty::tag::{Tag, TagType};
use lofty::wavpack::WavPackFile;

use super::rating::Rated;
use super::tag_write::{
    Refusal, Rewrite, Tagged, lofty_safely, parse_options, rewrite, rewrite_keeping, same,
    same_audio, save, seed, to_tag, unreadable,
};
use super::track::{FileStamp, Track};

/// A file whose cover was written: the cover found before (for the undo),
/// and the file as the index now keeps it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoverWritten {
    pub before: Option<Picture>,
    pub track: Track,
}

/// A JPEG made by Kanade (covers.rs, `prepare`), as a front cover.
pub fn jpeg_cover(jpeg: Vec<u8>) -> Picture {
    Picture::unchecked(jpeg)
        .pic_type(PictureType::CoverFront)
        .mime_type(MimeType::Jpeg)
        .build()
}

/// Puts `cover` as the front cover of the file at `path`, which the index
/// knows with `stamp`; `None` takes its front covers out (the undo of a
/// file that had none). `None` back when the file already was so.
pub fn write_cover(
    path: &Path,
    stamp: FileStamp,
    cover: Option<&Picture>,
) -> Result<Option<CoverWritten>, Refusal> {
    let front = FrontCover {
        cover: cover.cloned(),
    };
    Ok(rewrite(path, stamp, &front)?.map(|(before, track)| CoverWritten { before, track }))
}

/// `write_cover`, with `keep` given the front cover found before, to keep
/// it aside before the file changes (KAN-83): refused by it, the file is
/// left as it was.
pub fn write_cover_keeping<K>(
    path: &Path,
    stamp: FileStamp,
    cover: &Picture,
    keep: impl FnOnce(Option<&Picture>) -> Result<K, Refusal>,
) -> Result<Option<(K, Track)>, Refusal> {
    let front = FrontCover {
        cover: Some(cover.clone()),
    };
    Ok(
        rewrite_keeping(path, stamp, &front, |before| keep(before.as_ref()))?
            .map(|(_, kept, track)| (kept, track)),
    )
}

struct FrontCover {
    cover: Option<Picture>,
}

/// The front covers of a file, as Kanade shows them (track.rs,
/// `read_cover`): its pictures typed so, or an MP4's first.
pub(super) fn front_covers(file: &TaggedFile) -> Vec<&Picture> {
    let pictures = file.tags().iter().flat_map(Tag::pictures);
    if file.file_type() == FileType::Mp4 {
        pictures.take(1).collect()
    } else {
        pictures
            .filter(|p| p.pic_type() == PictureType::CoverFront)
            .collect()
    }
}

/// The same image: its bytes and its type of file. An MP4 keeps no type
/// nor description for its pictures.
fn same_image(a: &Picture, b: &Picture) -> bool {
    a.data() == b.data() && a.mime_type() == b.mime_type()
}

impl Rewrite for FrontCover {
    /// The cover found before.
    type Plan = Option<Picture>;

    fn plan(&self, before: &Tagged) -> Result<Option<Self::Plan>, Refusal> {
        let found = front_covers(&before.file);
        let already = match (&self.cover, found.as_slice()) {
            (None, []) => true,
            (Some(cover), [one]) => same_image(cover, one),
            _ => false,
        };
        if already {
            return Ok(None);
        }
        Ok(Some(found.first().map(|p| (*p).clone())))
    }

    fn edit(
        &self,
        io: &mut fs::File,
        file_type: FileType,
        mode: ParsingMode,
        _: &Self::Plan,
    ) -> Result<(), Refusal> {
        edit_front(io, file_type, mode, self.cover.as_ref())
    }

    fn check(&self, before: &Tagged, after: &Tagged, _: &Self::Plan) -> Result<(), Refusal> {
        if after.stars != before.stars {
            return Err(Refusal::Failed {
                message: "the copy written differs: the rating".to_owned(),
            });
        }
        check_cover(&before.file, &after.file, self.cover.as_ref())
    }
}

/// `tag` with its front covers taken out, and `cover` in their place: lofty
/// keeps aside what a generic `Tag` cannot hold, and puts it back. The
/// ratings, which lofty would round or drop, are kept aside by Kanade
/// (rating.rs).
fn with_front<T>(mut tag: T, cover: Option<&Picture>) -> T
where
    T: SplitTag + Rated,
    T::Remainder: MergeTag<Merged = T>,
{
    let ratings = tag.take();
    let (rest, mut generic) = tag.split_tag();
    generic.remove_picture_type(PictureType::CoverFront);
    if let Some(cover) = cover {
        generic.push_picture(cover.clone());
    }
    let mut edited = rest.merge_tag(generic);
    edited.put_back(ratings, None, false);
    edited
}

/// An MP4's pictures with `cover` as the first, in place of the one there.
fn with_first<T>(mut tag: T, cover: Option<&Picture>) -> T
where
    T: SplitTag + Rated,
    T::Remainder: MergeTag<Merged = T>,
{
    let ratings = tag.take();
    let (rest, mut generic) = tag.split_tag();
    if !generic.pictures().is_empty() {
        generic.remove_picture(0);
    }
    let others: Vec<Picture> = generic.pictures().to_vec();
    generic.remove_picture_type(PictureType::Other);
    for picture in cover.into_iter().cloned().chain(others) {
        generic.push_picture(picture);
    }
    let mut edited = rest.merge_tag(generic);
    edited.put_back(ratings, None, false);
    edited
}

/// Pictures stored the Ogg way (a FLAC's own, Vorbis comments): the front
/// covers out, `cover` in.
fn ogg_front(storage: &mut impl OggPictureStorage, cover: Option<&Picture>) {
    storage.remove_picture_type(PictureType::CoverFront);
    if let Some(cover) = cover {
        let info = PictureInformation::from_picture(cover).unwrap_or_default();
        // Only an icon replaces another: never a front cover.
        let _ = storage.insert_picture(cover.clone(), Some(info));
    }
}

/// Reads the file as `$file`, puts the cover into its first block (made
/// from the `$seed` blocks when missing), takes the front covers out of
/// the other blocks that hold pictures, then saves it.
macro_rules! front_file {
    ($file:ty, $io:ident, $mode:ident, $cover:ident,
     first: $remove:ident / $set:ident as $tag_type:expr, seeded from [$($seed:ident),*],
     others: [$($remove_other:ident / $set_other:ident),*]) => {{
        let mut f = <$file>::read_from($io, parse_options($mode)).map_err(|e| unreadable(&e))?;
        let first = f
            .$remove()
            .unwrap_or_else(|| seed($tag_type, [$(f.$seed().map(to_tag)),*]).into());
        f.$set(with_front(first, $cover));
        $(
            if let Some(tag) = f.$remove_other() {
                f.$set_other(with_front(tag, None));
            }
        )*
        save(&mut f, $io)
    }};
}

/// The same for an Ogg file, whose Vorbis comments are always there.
macro_rules! front_ogg {
    ($file:ty, $io:ident, $mode:ident, $cover:ident) => {{
        let mut f = <$file>::read_from($io, parse_options($mode)).map_err(|e| unreadable(&e))?;
        let mut tag = f.remove_vorbis_comments();
        ogg_front(&mut tag, $cover);
        f.set_vorbis_comments(tag);
        save(&mut f, $io)
    }};
}

fn edit_front(
    io: &mut fs::File,
    file_type: FileType,
    mode: ParsingMode,
    cover: Option<&Picture>,
) -> Result<(), Refusal> {
    lofty_safely(|| match file_type {
        FileType::Mpeg => front_file!(MpegFile, io, mode, cover,
            first: remove_id3v2 / set_id3v2 as TagType::Id3v2, seeded from [id3v1, ape],
            others: [remove_ape / set_ape]),
        FileType::Aac => front_file!(AacFile, io, mode, cover,
            first: remove_id3v2 / set_id3v2 as TagType::Id3v2, seeded from [id3v1],
            others: []),
        FileType::Wav => front_file!(WavFile, io, mode, cover,
            first: remove_id3v2 / set_id3v2 as TagType::Id3v2, seeded from [riff_info],
            others: []),
        FileType::Aiff => front_file!(AiffFile, io, mode, cover,
            first: remove_id3v2 / set_id3v2 as TagType::Id3v2, seeded from [text_chunks],
            others: []),
        FileType::WavPack => front_file!(WavPackFile, io, mode, cover,
            first: remove_ape / set_ape as TagType::Ape, seeded from [id3v1],
            others: []),
        FileType::Ape => front_file!(ApeFile, io, mode, cover,
            first: remove_ape / set_ape as TagType::Ape, seeded from [id3v2, id3v1],
            others: [remove_id3v2 / set_id3v2]),
        FileType::Mpc => front_file!(MpcFile, io, mode, cover,
            first: remove_ape / set_ape as TagType::Ape, seeded from [id3v2, id3v1],
            others: [remove_id3v2 / set_id3v2]),
        FileType::Mp4 => {
            let mut f = Mp4File::read_from(io, parse_options(mode)).map_err(|e| unreadable(&e))?;
            let ilst = f.remove_ilst().unwrap_or_default();
            f.set_ilst(with_first(ilst, cover));
            save(&mut f, io)
        }
        FileType::Flac => {
            let mut f = FlacFile::read_from(io, parse_options(mode)).map_err(|e| unreadable(&e))?;
            if let Some(mut comments) = f.remove_vorbis_comments() {
                ogg_front(&mut comments, None);
                f.set_vorbis_comments(comments);
            }
            if let Some(tag) = f.remove_id3v2() {
                f.set_id3v2(with_front(tag, None));
            }
            ogg_front(&mut f, cover);
            save(&mut f, io)
        }
        FileType::Vorbis => front_ogg!(VorbisFile, io, mode, cover),
        FileType::Opus => front_ogg!(OpusFile, io, mode, cover),
        FileType::Speex => front_ogg!(SpeexFile, io, mode, cover),
        _ => Err(Refusal::Unsupported),
    })?
}

/// The copy is the file with its cover, and nothing else changed: the same
/// audio, every block still there with its items and its other pictures,
/// and `cover` as its only front cover (none when `None`).
fn check_cover(
    before: &TaggedFile,
    after: &TaggedFile,
    cover: Option<&Picture>,
) -> Result<(), Refusal> {
    let differs = |what: &str| {
        Err(Refusal::Failed {
            message: format!("the copy written differs: {what}"),
        })
    };
    if !same_audio(before, after) {
        return differs("audio properties");
    }
    let mp4 = before.file_type() == FileType::Mp4;
    let fronts_before = front_covers(before);
    let others = |file: &TaggedFile, fronts: &[&Picture]| -> Vec<(TagType, Picture)> {
        file.tags()
            .iter()
            .flat_map(|t| t.pictures().iter().map(move |p| (t.tag_type(), p)))
            .filter(|(_, p)| !fronts.iter().any(|f| std::ptr::eq(*f, *p)))
            .map(|(tag_type, p)| (tag_type, p.clone()))
            .collect()
    };
    for tag in before.tags() {
        let Some(written) = after.tag(tag.tag_type()) else {
            // A block left with nothing but its front cover is not written.
            let only_fronts = tag
                .pictures()
                .iter()
                .all(|p| fronts_before.iter().any(|f| std::ptr::eq(*f, p)));
            if tag.items().next().is_none() && only_fronts {
                continue;
            }
            return differs("a block of tags is missing");
        };
        if !same(tag.items().collect(), written.items().collect()) {
            return differs("items");
        }
    }
    let primary = before.primary_tag_type();
    if after
        .tags()
        .iter()
        .any(|t| t.tag_type() != primary && before.tag(t.tag_type()).is_none())
    {
        return differs("a block of tags was added");
    }
    let fronts_after = front_covers(after);
    let kept_before: Vec<Picture> = others(before, &fronts_before)
        .into_iter()
        .map(|(_, p)| p)
        .collect();
    let kept_after: Vec<Picture> = others(after, &fronts_after)
        .into_iter()
        .map(|(_, p)| p)
        .collect();
    let kept_same = if mp4 {
        kept_before.len() == kept_after.len()
            && kept_before
                .iter()
                .zip(&kept_after)
                .all(|(a, b)| same_image(a, b))
    } else {
        same(kept_before.iter().collect(), kept_after.iter().collect())
    };
    if !kept_same {
        return differs("other pictures");
    }
    let written = match (cover, fronts_after.as_slice()) {
        (None, []) => true,
        (Some(cover), [one]) => same_image(cover, one),
        _ => false,
    };
    if !written {
        return differs("the cover");
    }
    Ok(())
}

#[cfg(test)]
mod tests;
