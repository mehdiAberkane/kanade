//! What a write leaves as the file wrote it (KAN-140, KAN-141).
//!
//! lofty reads some fields its own way, and writes them back so:
//! - a number written with a zero before it, « 01 », « 03/12 », comes back
//!   « 1 »: in ID3v2 and APE when lofty rewrites the block (the number goes
//!   through its generic view), in Vorbis comments as soon as it reads them.
//!   A number that does not read as one (« /1 », a website's name) is lost;
//! - a genre written as a reference to ID3v1's list, « (13) », comes back
//!   as its name, « Pop », and « (36)Game » as « (Game)Game »;
//! - the dates of an ID3v2.3 block (`TYER`, `TDAT`, `TIME`, `TORY`) become
//!   ID3v2.4 frames as lofty reads them. A year written as a whole date
//!   (« 2015.03.25 ») is lost or rewritten.
//!
//! Before a file is saved, it is read again without lofty's conversions, and
//! each of these fields the write does not touch is put back as the file
//! wrote it. A field the write changes is written as lofty writes it.
//!
//! Also here: which ID3v2 version the file's own block is in, kept when it
//! is written; and a language lofty cannot write (KAN-141).

use std::any::Any;
use std::borrow::Cow;
use std::fs;
use std::io::Seek;

use lofty::aac::AacFile;
use lofty::ape::{ApeFile, ApeTag};
use lofty::config::{ParseOptions, ParsingMode};
use lofty::file::AudioFile;
use lofty::flac::FlacFile;
use lofty::id3::v2::{Frame, FrameId, Id3v2Tag, Id3v2Version};
use lofty::iff::aiff::AiffFile;
use lofty::iff::wav::WavFile;
use lofty::mpeg::MpegFile;
use lofty::musepack::MpcFile;
use lofty::ogg::tag::VorbisComments;
use lofty::ogg::{OpusFile, SpeexFile, VorbisFile};
use lofty::prelude::ItemKey;
use lofty::tag::items::Lang;
use lofty::wavpack::WavPackFile;

use super::{Refusal, failed, lofty_safely};

/// The ID3v2 frames lofty writes its own way, in every version, and the
/// items that write them.
const FRAMES: [(&str, &[ItemKey]); 3] = [
    ("TRCK", &[ItemKey::TrackNumber, ItemKey::TrackTotal]),
    ("TPOS", &[ItemKey::DiscNumber, ItemKey::DiscTotal]),
    ("TCON", &[ItemKey::Genre]),
];

/// A field of numbers in APE and in Vorbis comments, and the items that
/// write it.
struct Numbers {
    ape: &'static str,
    /// The Vorbis comments of the number and of its total, which they keep
    /// apart (the number may hold it too: « 3/12 »). The number first.
    vorbis: [&'static str; 3],
    items: [ItemKey; 2],
}

const NUMBERS: [Numbers; 2] = [
    Numbers {
        ape: "Track",
        vorbis: ["TRACKNUMBER", "TRACKTOTAL", "TOTALTRACKS"],
        items: [ItemKey::TrackNumber, ItemKey::TrackTotal],
    },
    Numbers {
        ape: "Disc",
        vorbis: ["DISCNUMBER", "DISCTOTAL", "TOTALDISCS"],
        items: [ItemKey::DiscNumber, ItemKey::DiscTotal],
    },
];

/// The dates of an ID3v2.3 block lofty turns into others as it reads them:
/// the frames the file wrote, the one lofty makes of them, and the items
/// that write them. Kanade writes only the first: a year.
struct Converted {
    written: &'static [&'static str],
    made: &'static str,
    items: &'static [ItemKey],
}

const CONVERTED: [Converted; 2] = [
    Converted {
        written: &["TYER", "TDAT", "TIME"],
        made: "TDRC",
        items: &[ItemKey::Year, ItemKey::RecordingDate],
    },
    Converted {
        written: &["TORY"],
        made: "TDOR",
        items: &[ItemKey::OriginalReleaseDate],
    },
];

/// The language ID3v2 gives a text whose language is not known.
pub(super) const UNKNOWN_LANGUAGE: Lang = *b"XXX";

/// A text's language as lofty can write it: three letters. Some programs
/// write zeros, or bytes at random, which lofty reads but refuses to write
/// (KAN-141): Kanade writes the language ID3v2 gives an unknown one.
pub(super) fn writable(language: Lang) -> Lang {
    if language.iter().all(u8::is_ascii_alphabetic) {
        language
    } else {
        UNKNOWN_LANGUAGE
    }
}

/// Puts back in `audio`, about to be saved into `file`, what `file` holds
/// written otherwise and the write does not touch (the items `touched`).
/// Gives the version of the file's own ID3v2 block, if it has one.
pub(super) fn as_written<F: AudioFile + 'static>(
    audio: &mut F,
    file: &mut fs::File,
    touched: &[ItemKey],
) -> Result<Option<Id3v2Version>, Refusal> {
    let audio = audio as &mut dyn Any;
    macro_rules! each {
        ($($type:ty),*) => {
            $(
                if let Some(audio) = audio.downcast_mut::<$type>() {
                    return keep(audio, file, touched);
                }
            )*
        };
    }
    each!(
        MpegFile,
        AacFile,
        WavFile,
        AiffFile,
        FlacFile,
        ApeFile,
        MpcFile,
        WavPackFile,
        VorbisFile,
        OpusFile,
        SpeexFile
    );
    // MP4 keeps its numbers as numbers, and has no ID3v2: nothing to do.
    Ok(None)
}

fn keep<F: Blocks>(
    audio: &mut F,
    file: &mut fs::File,
    touched: &[ItemKey],
) -> Result<Option<Id3v2Version>, Refusal> {
    if let Some(tag) = audio.id3v2_block() {
        writable_languages(tag);
    }
    file.rewind().map_err(|e| failed(&e))?;
    // The fields as written: lofty converts them unless told not to.
    // Leniently, as the file may only read so (KAN-97). A file lofty does
    // not read again this way has nothing put back: the check decides.
    let options = ParseOptions::new()
        .parsing_mode(ParsingMode::BestAttempt)
        .implicit_conversions(false)
        .read_properties(false)
        .read_cover_art(false);
    let Ok(Ok(mut written)) = lofty_safely(|| F::read_from(file, options)) else {
        return Ok(None);
    };
    let version = written.id3v2_block().map(|tag| tag.original_version());
    if let (Some(now), Some(then)) = (audio.id3v2_block(), written.id3v2_block()) {
        keep_id3v2_frames(now, then, touched);
        if then.original_version() == Id3v2Version::V3 {
            keep_id3v23_frames(now, then, touched);
        }
    }
    if let (Some(now), Some(then)) = (audio.ape_block(), written.ape_block()) {
        keep_ape(now, then, touched);
    }
    if let (Some(now), Some(then)) = (audio.vorbis_block(), written.vorbis_block()) {
        keep_vorbis(now, then, touched);
    }
    Ok(version)
}

/// Whether the write touches one of `items`.
fn touches(touched: &[ItemKey], items: &[ItemKey]) -> bool {
    items.iter().any(|item| touched.contains(item))
}

fn frame_id(id: &'static str) -> FrameId<'static> {
    FrameId::Valid(Cow::Borrowed(id))
}

fn keep_id3v2_frames(now: &mut Id3v2Tag, then: &Id3v2Tag, touched: &[ItemKey]) {
    for (id, items) in FRAMES {
        if touches(touched, items) {
            continue;
        }
        if let Some(frame) = then.get(&frame_id(id)) {
            now.insert(frame.clone());
        }
    }
}

/// The dates and the people of an ID3v2.3 block, as the file wrote them:
/// what lofty made of them goes.
fn keep_id3v23_frames(now: &mut Id3v2Tag, then: &Id3v2Tag, touched: &[ItemKey]) {
    for converted in &CONVERTED {
        let frames: Vec<Frame<'static>> = converted
            .written
            .iter()
            .filter_map(|id| then.get(&frame_id(id)).cloned())
            .collect();
        if frames.is_empty() || touches(touched, converted.items) {
            continue;
        }
        let made = std::iter::once(converted.made).chain(converted.written.iter().copied());
        for id in made {
            now.remove(&frame_id(id)).for_each(drop);
        }
        for frame in frames {
            now.insert(frame);
        }
    }
}

fn keep_ape(now: &mut ApeTag, then: &ApeTag, touched: &[ItemKey]) {
    for numbers in &NUMBERS {
        if touches(touched, &numbers.items) {
            continue;
        }
        if let Some(item) = then.get(numbers.ape) {
            now.insert(item.clone());
        }
    }
}

fn keep_vorbis(now: &mut VorbisComments, then: &VorbisComments, touched: &[ItemKey]) {
    for numbers in &NUMBERS {
        if touches(touched, &numbers.items) {
            continue;
        }
        let fields = |tag: &VorbisComments| -> Vec<(String, String)> {
            tag.items()
                .filter(|(key, _)| numbers.vorbis.iter().any(|k| key.eq_ignore_ascii_case(k)))
                .map(|(key, value)| (key.to_owned(), value.to_owned()))
                .collect()
        };
        let (fields_now, written) = (fields(now), fields(then));
        if written.is_empty() || fields_now == written {
            continue;
        }
        for (key, _) in &fields_now {
            // Already gone when another case of the same key came first.
            now.remove(key).for_each(drop);
        }
        for (key, value) in written {
            now.push(key, value);
        }
    }
}

/// Each comment and unsynchronised text of `tag` in a language lofty can
/// write.
fn writable_languages(tag: &mut Id3v2Tag) {
    tag.retain_mut(|frame| {
        match frame {
            Frame::Comment(comment) => comment.language = writable(comment.language),
            Frame::UnsynchronizedText(text) => text.language = writable(text.language),
            _ => {}
        }
        true
    });
}

/// The blocks of a file where lofty writes fields its own way.
trait Blocks: AudioFile + 'static {
    fn id3v2_block(&mut self) -> Option<&mut Id3v2Tag> {
        None
    }
    fn ape_block(&mut self) -> Option<&mut ApeTag> {
        None
    }
    fn vorbis_block(&mut self) -> Option<&mut VorbisComments> {
        None
    }
}

macro_rules! blocks {
    ($type:ty: $($block:ident => $get:ident),*) => {
        impl Blocks for $type {
            $(
                fn $block(&mut self) -> Option<&mut blocks!(@tag $block)> {
                    self.$get()
                }
            )*
        }
    };
    (@tag id3v2_block) => { Id3v2Tag };
    (@tag ape_block) => { ApeTag };
    (@tag vorbis_block) => { VorbisComments };
}

blocks!(MpegFile: id3v2_block => id3v2_mut, ape_block => ape_mut);
blocks!(AacFile: id3v2_block => id3v2_mut);
blocks!(WavFile: id3v2_block => id3v2_mut);
blocks!(AiffFile: id3v2_block => id3v2_mut);
blocks!(FlacFile: id3v2_block => id3v2_mut, vorbis_block => vorbis_comments_mut);
blocks!(ApeFile: id3v2_block => id3v2_mut, ape_block => ape_mut);
blocks!(MpcFile: id3v2_block => id3v2_mut, ape_block => ape_mut);
blocks!(WavPackFile: ape_block => ape_mut);

/// An Ogg file always has its Vorbis comments.
macro_rules! ogg_blocks {
    ($($type:ty),*) => {
        $(
            impl Blocks for $type {
                fn vorbis_block(&mut self) -> Option<&mut VorbisComments> {
                    Some(self.vorbis_comments_mut())
                }
            }
        )*
    };
}

ogg_blocks!(VorbisFile, OpusFile, SpeexFile);

#[cfg(test)]
mod tests;
