//! The numbers of the track and of the disc as the file wrote them
//! (KAN-140).
//!
//! A number is often written with a zero before it: « 01 », « 03/12 ».
//! lofty reads it as a number and writes it back so, « 1 »: in ID3v2 and
//! APE when it rewrites the block (the number goes through its generic
//! view), in Vorbis comments as soon as it reads them. The check of the copy
//! refused every MP3 so numbered, for a field nothing had changed; a FLAC or
//! an Ogg lost its zero without a word.
//!
//! Before a file is saved, a number and its total that still mean what the
//! file holds are put back as the file wrote them. A number changed (a
//! track renumbered) is written as lofty writes it.

use std::any::Any;
use std::borrow::Cow;
use std::fs;
use std::io::Seek;

use lofty::aac::AacFile;
use lofty::ape::{ApeFile, ApeTag};
use lofty::config::{ParseOptions, ParsingMode};
use lofty::file::AudioFile;
use lofty::flac::FlacFile;
use lofty::id3::v2::{FrameId, Id3v2Tag};
use lofty::iff::aiff::AiffFile;
use lofty::iff::wav::WavFile;
use lofty::mpeg::MpegFile;
use lofty::musepack::MpcFile;
use lofty::ogg::tag::VorbisComments;
use lofty::ogg::{OpusFile, SpeexFile, VorbisFile};
use lofty::wavpack::WavPackFile;

use super::{Refusal, failed, lofty_safely};

/// The ID3v2 frames of a number and its total.
const FRAMES: [&str; 2] = ["TRCK", "TPOS"];

/// The APE items of a number and its total.
const APE_ITEMS: [&str; 2] = ["Track", "Disc"];

/// The Vorbis comments of a number and of its total, which they keep apart
/// (the number may hold it too: « 3/12 »). The number first.
const VORBIS_FIELDS: [[&str; 3]; 2] = [
    ["TRACKNUMBER", "TRACKTOTAL", "TOTALTRACKS"],
    ["DISCNUMBER", "DISCTOTAL", "TOTALDISCS"],
];

/// Puts back in `audio`, about to be saved into `file`, the numbers that
/// `file` holds written otherwise, with the same meaning.
pub(super) fn as_written<F: AudioFile + 'static>(
    audio: &mut F,
    file: &mut fs::File,
) -> Result<(), Refusal> {
    let audio = audio as &mut dyn Any;
    macro_rules! each {
        ($($type:ty),*) => {
            $(
                if let Some(audio) = audio.downcast_mut::<$type>() {
                    return keep(audio, file);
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
    // MP4 keeps its numbers as numbers: nothing to put back.
    Ok(())
}

fn keep<F: Numbered>(audio: &mut F, file: &mut fs::File) -> Result<(), Refusal> {
    file.rewind().map_err(|e| failed(&e))?;
    // The fields as written: lofty reads Vorbis numbers as numbers unless
    // told not to. Leniently, as the file may only read so (KAN-97). A file
    // lofty does not read again this way has nothing put back: the check
    // decides.
    let options = ParseOptions::new()
        .parsing_mode(ParsingMode::BestAttempt)
        .implicit_conversions(false)
        .read_properties(false)
        .read_cover_art(false);
    let Ok(Ok(mut written)) = lofty_safely(|| F::read_from(file, options)) else {
        return Ok(());
    };
    if let (Some(now), Some(then)) = (audio.id3v2_block(), written.id3v2_block()) {
        keep_id3v2(now, then);
    }
    if let (Some(now), Some(then)) = (audio.ape_block(), written.ape_block()) {
        keep_ape(now, then);
    }
    if let (Some(now), Some(then)) = (audio.vorbis_block(), written.vorbis_block()) {
        keep_vorbis(now, then);
    }
    Ok(())
}

fn keep_id3v2(now: &mut Id3v2Tag, then: &Id3v2Tag) {
    for id in FRAMES {
        let id = FrameId::Valid(Cow::Borrowed(id));
        let (Some(text), Some(frame)) = (now.get_text(&id), then.get(&id)) else {
            continue;
        };
        if then
            .get_text(&id)
            .is_some_and(|written| same_numbers(text, written))
        {
            now.insert(frame.clone());
        }
    }
}

fn keep_ape(now: &mut ApeTag, then: &ApeTag) {
    for key in APE_ITEMS {
        let (Some(text), Some(item)) = (now.get(key).and_then(|i| i.value().text()), then.get(key))
        else {
            continue;
        };
        if item
            .value()
            .text()
            .is_some_and(|written| same_numbers(text, written))
        {
            now.insert(item.clone());
        }
    }
}

fn keep_vorbis(now: &mut VorbisComments, then: &VorbisComments) {
    for keys in VORBIS_FIELDS {
        let fields = |tag: &VorbisComments| -> Vec<(String, String)> {
            tag.items()
                .filter(|(key, _)| keys.iter().any(|k| key.eq_ignore_ascii_case(k)))
                .map(|(key, value)| (key.to_owned(), value.to_owned()))
                .collect()
        };
        let (fields_now, written) = (fields(now), fields(then));
        let meaning = vorbis_numbers(&written, keys[0]);
        if fields_now == written
            || meaning.is_none()
            || vorbis_numbers(&fields_now, keys[0]) != meaning
        {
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

/// A number and its total as a field writes them: « 3 », « 03/12 ». In
/// ID3v2.4, a zero byte may part them.
fn numbers(text: &str) -> Option<(u32, Option<u32>)> {
    let mut parts = text.splitn(2, ['/', '\0']);
    let number = parts.next()?.trim().parse().ok()?;
    let total = match parts.next() {
        Some(total) => Some(total.trim().parse().ok()?),
        None => None,
    };
    Some((number, total))
}

/// Two writings of the same number and total, differently.
fn same_numbers(now: &str, written: &str) -> bool {
    now != written && numbers(now).is_some_and(|n| numbers(written) == Some(n))
}

/// The number and its total that Vorbis fields mean: the number's field
/// (« 3 », « 3/12 »), the total from it, else from its own field.
fn vorbis_numbers(fields: &[(String, String)], number: &str) -> Option<(u32, Option<u32>)> {
    let is_number = |key: &str| key.eq_ignore_ascii_case(number);
    let (value, total) = numbers(&fields.iter().find(|(key, _)| is_number(key))?.1)?;
    let total = total.or_else(|| {
        fields
            .iter()
            .filter(|(key, _)| !is_number(key))
            .find_map(|(_, value)| value.trim().parse().ok())
    });
    Some((value, total))
}

/// The blocks of a file where lofty writes numbers its own way.
trait Numbered: AudioFile + 'static {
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

macro_rules! numbered {
    ($type:ty: $($block:ident => $get:ident),*) => {
        impl Numbered for $type {
            $(
                fn $block(&mut self) -> Option<&mut numbered!(@tag $block)> {
                    self.$get()
                }
            )*
        }
    };
    (@tag id3v2_block) => { Id3v2Tag };
    (@tag ape_block) => { ApeTag };
    (@tag vorbis_block) => { VorbisComments };
}

numbered!(MpegFile: id3v2_block => id3v2_mut, ape_block => ape_mut);
numbered!(AacFile: id3v2_block => id3v2_mut);
numbered!(WavFile: id3v2_block => id3v2_mut);
numbered!(AiffFile: id3v2_block => id3v2_mut);
numbered!(FlacFile: id3v2_block => id3v2_mut, vorbis_block => vorbis_comments_mut);
numbered!(ApeFile: id3v2_block => id3v2_mut, ape_block => ape_mut);
numbered!(MpcFile: id3v2_block => id3v2_mut, ape_block => ape_mut);
numbered!(WavPackFile: ape_block => ape_mut);

/// An Ogg file always has its Vorbis comments.
macro_rules! ogg_numbered {
    ($($type:ty),*) => {
        $(
            impl Numbered for $type {
                fn vorbis_block(&mut self) -> Option<&mut VorbisComments> {
                    Some(self.vorbis_comments_mut())
                }
            }
        )*
    };
}

ogg_numbered!(VorbisFile, OpusFile, SpeexFile);

#[cfg(test)]
mod tests;
