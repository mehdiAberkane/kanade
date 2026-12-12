use lofty::TextEncoding;

use super::*;

const MEDIAMONKEY: &str = "no@email";
const WINAMP: &str = "rating@winamp.com";

/// The values each program writes for 1 to 5 stars in a POPM frame, and
/// half stars (MediaMonkey, MusicBee).
#[test]
fn a_popm_rating_reads_as_the_stars_of_the_program_that_wrote_it() {
    for email in [WMP_EMAIL, "MusicBee", MEDIAMONKEY, WINAMP, "foobar2000"] {
        for (stars, value) in [(1, 1), (2, 64), (3, 128), (4, 196), (5, 255)] {
            assert_eq!(from_popm(email, value), Some(stars), "{email} {value}");
            assert_eq!(to_popm(email, stars), value);
        }
    }
    for (stars, value) in [(1, 51), (2, 102), (3, 153), (4, 204), (5, 255)] {
        assert_eq!(from_popm(PICARD_EMAIL, value), Some(stars));
        assert_eq!(to_popm(PICARD_EMAIL, stars), value);
    }
    // MediaMonkey's half stars round up.
    for (value, stars) in [(13, 1), (54, 2), (118, 3), (186, 4), (242, 5)] {
        assert_eq!(from_popm(MEDIAMONKEY, value), Some(stars), "{value}");
    }
    // A play counter only.
    assert_eq!(from_popm(WMP_EMAIL, 0), None);
    assert_eq!(from_popm(PICARD_EMAIL, 0), None);
    assert_eq!(from_popm(PICARD_EMAIL, 52), Some(2));
    assert_eq!(to_popm(WMP_EMAIL, 9), 255, "clamped");
}

/// A WMA's `WM/SharedUserRating`, as Windows Media Player writes it; a
/// value between two rounds a half star up (KAN-100).
#[test]
fn a_wma_rating_reads_as_windows_media_player_writes_it() {
    for (stars, value) in [(1, 1), (2, 25), (3, 50), (4, 75), (5, 99)] {
        assert_eq!(from_shared_user_rating(value), Some(stars), "{value}");
    }
    for (value, stars) in [(12, 1), (13, 2), (37, 2), (38, 3), (62, 3), (63, 4)] {
        assert_eq!(from_shared_user_rating(value), Some(stars), "{value}");
    }
    for (value, stars) in [(86, 4), (87, 5), (100, 5)] {
        assert_eq!(from_shared_user_rating(value), Some(stars), "{value}");
    }
    assert_eq!(from_shared_user_rating(0), None);
    assert_eq!(from_shared_user_rating(101), None);
    assert_eq!(from_shared_user_rating(u64::MAX), None);
}

#[test]
fn a_text_rating_reads_whatever_its_scale() {
    // foobar2000: 1 to 5.
    for stars in 1..=5 {
        assert_eq!(from_text(&stars.to_string()), Some(stars));
    }
    // MusicBee, MediaMonkey: 0 to 100, halves included.
    for (text, stars) in [
        ("10", 1),
        ("20", 1),
        ("30", 2),
        ("40", 2),
        ("60", 3),
        ("80", 4),
        ("90", 5),
        ("100", 5),
    ] {
        assert_eq!(from_text(text), Some(stars), "{text}");
    }
    // FMPS and Quod Libet: 0.0 to 1.0.
    for (text, stars) in [("0.2", 1), ("0.5", 3), ("0.8", 4), ("1.0", 5), ("0,6", 3)] {
        assert_eq!(from_text(text), Some(stars), "{text}");
    }
    assert_eq!(from_text("4.5"), Some(5));
    assert_eq!(from_text("50.5"), Some(3));
    assert_eq!(from_text(" 196 "), Some(4), "a POPM value as text");
    for none in [
        "", "0", "0.0", "-3", "-0.5", "abc", "300", "101.5", "NaN", "inf",
    ] {
        assert_eq!(from_text(none), None, "{none}");
    }
    assert_eq!(from_fraction("0.6"), Some(3));
    assert_eq!(from_fraction("1,0"), Some(5));
    for none in ["0", "1.2", "60", "x"] {
        assert_eq!(from_fraction(none), None, "{none}");
    }
}

#[test]
fn stars_are_written_in_the_scale_of_the_field_they_replace() {
    assert_eq!(like("3", 4), "4");
    assert_eq!(like("60", 4), "80");
    assert_eq!(like("0.6", 4), "0.8");
    assert_eq!(like("128", 4), "80", "a POPM value as text: on 100");
    assert_eq!(like("", 4), "80", "on 100 when the field says nothing");
    assert_eq!(like("x", 1), "20");
    // Read back as written.
    for stars in 1..=5 {
        for existing in ["3", "60", "0.6", "128", ""] {
            assert_eq!(from_text(&like(existing, stars)), Some(stars));
        }
    }
}

fn popms(tag: &Id3v2Tag) -> Vec<Popm> {
    tag.iter()
        .filter_map(|f| match f {
            Frame::Popularimeter(p) => Some((p.email.to_string(), p.rating, p.counter)),
            _ => None,
        })
        .collect()
}

#[test]
fn an_id3v2_block_reads_windows_popm_first_then_the_others() {
    let mut tag = Id3v2Tag::new();
    assert_eq!(tag.stars(), None);
    tag.insert(txxx("RATING", "2"));
    assert_eq!(tag.stars(), Some(2));
    tag.insert(txxx("FMPS_Rating", "0.6"));
    assert_eq!(tag.stars(), Some(3));
    tag.insert(popm(MEDIAMONKEY, 0, 12));
    assert_eq!(tag.stars(), Some(3), "a play counter is no rating");
    tag.insert(popm("MusicBee", 196, 0));
    assert_eq!(tag.stars(), Some(4));
    tag.insert(popm(WMP_EMAIL, 255, 0));
    assert_eq!(tag.stars(), Some(5));
}

#[test]
fn an_id3v2_block_gets_its_ratings_back_as_they_were_or_written() {
    let mut tag = Id3v2Tag::new();
    tag.insert(popm(MEDIAMONKEY, 54, 7));
    tag.insert(popm(PICARD_EMAIL, 0, 3));
    tag.insert(txxx("FMPS_Rating", "0.4"));
    tag.insert(txxx("rating", "40"));
    tag.insert(txxx("Other", "kept"));
    let before = popms(&tag);

    let aside = tag.take();
    assert_eq!(aside.len(), 4);
    assert_eq!(tag.stars(), None);
    assert_eq!(tag.get_user_text("Other"), Some("kept"));
    tag.put_back(aside, None, true);
    assert_eq!(popms(&tag), before, "half star and counter kept");
    assert_eq!(tag.get_user_text("FMPS_Rating"), Some("0.4"));

    let aside = tag.take();
    tag.put_back(aside, Some(Some(4)), false);
    assert_eq!(
        popms(&tag),
        vec![
            (MEDIAMONKEY.to_owned(), 196, 7),
            (PICARD_EMAIL.to_owned(), 204, 3)
        ]
    );
    assert_eq!(tag.get_user_text("FMPS_Rating"), Some("0.8"));
    assert_eq!(tag.get_user_text("rating"), Some("80"));
    assert_eq!(tag.stars(), Some(4));

    // Removed: the counters stay, the rest goes.
    let aside = tag.take();
    tag.put_back(aside, Some(None), true);
    assert_eq!(
        popms(&tag),
        vec![
            (MEDIAMONKEY.to_owned(), 0, 7),
            (PICARD_EMAIL.to_owned(), 0, 3)
        ]
    );
    assert_eq!(tag.get_user_text("FMPS_Rating"), None);
    assert_eq!(tag.stars(), None);

    // Without a rating, the main block gets Windows' POPM; another none.
    let mut empty = Id3v2Tag::new();
    let aside = empty.take();
    empty.put_back(aside, Some(Some(3)), false);
    assert_eq!(empty.stars(), None);
    let aside = empty.take();
    empty.put_back(aside, Some(Some(3)), true);
    assert_eq!(popms(&empty), vec![(WMP_EMAIL.to_owned(), 128, 0)]);
    let aside = empty.take();
    empty.put_back(aside, Some(None), true);
    assert!(popms(&empty).is_empty(), "nothing left in it: it goes");
}

#[test]
fn vorbis_comments_read_and_write_each_rating_in_its_scale() {
    let mut tag = VorbisComments::default();
    tag.push("FMPS_RATING".into(), "0.2".into());
    assert_eq!(tag.stars(), Some(1));
    tag.push("RATING:quodlibet@lists.sacredchao.net".into(), "0.6".into());
    assert_eq!(tag.stars(), Some(3));
    tag.push("rating".into(), "5".into());
    assert_eq!(tag.stars(), Some(5), "foobar2000's RATING first");
    tag.push("TITLE".into(), "Un".into());

    let aside = tag.take();
    assert_eq!(aside.len(), 3);
    assert_eq!(tag.stars(), None);
    tag.put_back(aside, None, true);
    assert_eq!(tag.get("rating"), Some("5"));
    assert_eq!(tag.get("TITLE"), Some("Un"));

    let aside = tag.take();
    tag.put_back(aside, Some(Some(2)), true);
    assert_eq!(tag.get("RATING"), Some("2"));
    assert_eq!(
        tag.get("RATING:quodlibet@lists.sacredchao.net"),
        Some("0.4")
    );
    assert_eq!(tag.get("FMPS_RATING"), Some("0.4"));

    let aside = tag.take();
    tag.put_back(aside, Some(None), true);
    assert_eq!(tag.stars(), None);
    assert_eq!(tag.items().count(), 1);

    let aside = tag.take();
    tag.put_back(aside, Some(Some(4)), true);
    assert_eq!(tag.get("RATING"), Some("80"), "on 100, as chosen");
    let mut other = VorbisComments::default();
    let aside = other.take();
    other.put_back(aside, Some(Some(4)), false);
    assert_eq!(other.items().count(), 0);
}

fn rate(ilst: &Ilst) -> Option<String> {
    ilst.get(&MP4_RATE)?
        .data()
        .find_map(atom_text)
        .map(Cow::into_owned)
}

#[test]
fn an_mp4_reads_and_writes_its_rate_atom() {
    let mut ilst = Ilst::default();
    assert_eq!(ilst.stars(), None);
    ilst.insert(Atom::new(MP4_RATE, AtomData::UTF8("60".into())));
    assert_eq!(ilst.stars(), Some(3));

    let aside = ilst.take();
    assert_eq!(ilst.stars(), None);
    ilst.put_back(aside, None, true);
    assert_eq!(ilst.stars(), Some(3));
    let aside = ilst.take();
    ilst.put_back(aside, Some(Some(5)), true);
    assert_eq!(rate(&ilst).as_deref(), Some("100"));
    let aside = ilst.take();
    ilst.put_back(aside, Some(None), true);
    assert_eq!(rate(&ilst), None);
    let aside = ilst.take();
    ilst.put_back(aside, Some(Some(1)), false);
    assert_eq!(rate(&ilst), None);
    let aside = ilst.take();
    ilst.put_back(aside, Some(Some(1)), true);
    assert_eq!(ilst.stars(), Some(1));

    let mut numbers = Ilst::default();
    numbers.insert(Atom::new(MP4_RATE, AtomData::UnsignedInteger(80)));
    assert_eq!(numbers.stars(), Some(4));
    let mut signed = Ilst::default();
    signed.insert(Atom::new(MP4_RATE, AtomData::SignedInteger(40)));
    assert_eq!(signed.stars(), Some(2));
    let mut other = Ilst::default();
    other.insert(Atom::new(MP4_RATE, AtomData::Bool(true)));
    assert_eq!(other.stars(), None);
}

#[test]
fn an_ape_tag_reads_and_writes_its_rating_item() {
    let mut tag = ApeTag::default();
    assert_eq!(tag.stars(), None);
    tag.insert(ApeItem::new("RATING".into(), ItemValue::Text("3".into())).unwrap());
    assert_eq!(tag.stars(), Some(3));

    let aside = tag.take();
    assert_eq!(tag.stars(), None);
    tag.put_back(aside, None, false);
    assert_eq!(tag.stars(), Some(3));
    let aside = tag.take();
    tag.put_back(aside, Some(Some(4)), false);
    let item = tag.get(APE_RATING).unwrap();
    assert_eq!(ape_text(item), Some("4"), "foobar2000's scale kept");
    assert_eq!(item.key(), "RATING");
    let aside = tag.take();
    tag.put_back(aside, Some(None), true);
    assert_eq!(tag.stars(), None);
    let aside = tag.take();
    tag.put_back(aside, Some(Some(2)), false);
    assert_eq!(tag.stars(), None, "only the main block gets one");
    let aside = tag.take();
    tag.put_back(aside, Some(Some(2)), true);
    assert_eq!(tag.get(APE_RATING).and_then(ape_text), Some("40"));

    let mut binary = ApeTag::default();
    binary.insert(ApeItem::new("Rating".into(), ItemValue::Binary(vec![3])).unwrap());
    assert_eq!(binary.stars(), None);
}

#[test]
fn the_blocks_without_ratings_keep_nothing_aside() {
    let mut id3v1 = Id3v1Tag::default();
    id3v1.take();
    id3v1.put_back((), Some(Some(5)), true);
    assert_eq!(id3v1.stars(), None);
    assert!(is_rating_key("Rating:foo@bar"));
    assert!(!is_rating_key("RATINGS"));
    assert!(!is_rating_key("é"));
}

/// A POPM frame: its email, rating and play counter.
pub(crate) type Popm = (String, u8, u64);

/// The ratings of a file, as `ratings_of` reads them.
pub(crate) type FileRatings = (Vec<Popm>, Vec<(String, String)>);

/// A block of ratings to put into a file, as a player writes it.
pub(crate) enum Ratings {
    /// Frames added to the ID3v2 block of an MP3 or a WAV.
    Id3v2(Vec<Frame<'static>>),
    /// Fields added to the Vorbis comments of a FLAC, an Ogg or an Opus.
    Vorbis(Vec<(&'static str, &'static str)>),
    /// An MP4's `rate` atom.
    Mp4(AtomData),
    /// The `Rating` item of an MP3's APE block.
    Ape(&'static str),
}

pub(crate) fn popm(email: &str, rating: u8, counter: u64) -> Frame<'static> {
    Frame::Popularimeter(PopularimeterFrame::new(email.to_owned(), rating, counter))
}

pub(crate) fn txxx(description: &str, content: &str) -> Frame<'static> {
    Frame::UserText(ExtendedTextFrame::new(
        TextEncoding::UTF8,
        description.to_owned(),
        content.to_owned(),
    ))
}

/// Rewrites the file at `path` as its own type, as `edit` changes it.
fn rewritten<F: lofty::file::AudioFile>(path: &std::path::Path, edit: impl FnOnce(&mut F)) {
    let mut audio = {
        let mut file = std::fs::File::open(path).unwrap();
        F::read_from(&mut file, lofty::config::ParseOptions::new()).unwrap()
    };
    edit(&mut audio);
    audio
        .save_to_path(path, lofty::config::WriteOptions::default())
        .unwrap();
}

/// Adds `ratings` to the file at `path`, its other tags kept.
pub(crate) fn add_ratings(path: &std::path::Path, ratings: Ratings) {
    use lofty::flac::FlacFile;
    use lofty::iff::wav::WavFile;
    use lofty::mp4::Mp4File;
    use lofty::mpeg::MpegFile;
    use lofty::ogg::{OpusFile, VorbisFile};

    let extension = path.extension().unwrap().to_str().unwrap();
    match (ratings, extension) {
        (Ratings::Id3v2(frames), "mp3") => rewritten::<MpegFile>(path, |f| {
            let mut tag = f.id3v2().cloned().unwrap_or_default();
            frames.into_iter().for_each(|frame| drop(tag.insert(frame)));
            f.set_id3v2(tag);
        }),
        (Ratings::Id3v2(frames), "wav") => rewritten::<WavFile>(path, |f| {
            let mut tag = f.id3v2().cloned().unwrap_or_default();
            frames.into_iter().for_each(|frame| drop(tag.insert(frame)));
            f.set_id3v2(tag);
        }),
        (Ratings::Ape(value), "mp3") => rewritten::<MpegFile>(path, |f| {
            let mut tag = f.ape().cloned().unwrap_or_default();
            tag.insert(ApeItem::new("Rating".into(), ItemValue::Text(value.into())).unwrap());
            f.set_ape(tag);
        }),
        (Ratings::Vorbis(fields), "flac") => rewritten::<FlacFile>(path, |f| {
            let mut tag = f.vorbis_comments().cloned().unwrap_or_default();
            for (key, value) in fields {
                tag.push(key.to_owned(), value.to_owned());
            }
            f.set_vorbis_comments(tag);
        }),
        (Ratings::Vorbis(fields), "ogg") => rewritten::<VorbisFile>(path, |f| {
            for (key, value) in fields {
                f.vorbis_comments_mut()
                    .push(key.to_owned(), value.to_owned());
            }
        }),
        (Ratings::Vorbis(fields), "opus") => rewritten::<OpusFile>(path, |f| {
            for (key, value) in fields {
                f.vorbis_comments_mut()
                    .push(key.to_owned(), value.to_owned());
            }
        }),
        (Ratings::Mp4(data), "m4a") => rewritten::<Mp4File>(path, |f| {
            let mut ilst = f.ilst().cloned().unwrap_or_default();
            ilst.insert(Atom::new(MP4_RATE, data));
            f.set_ilst(ilst);
        }),
        (_, other) => panic!("no ratings of this kind for .{other}"),
    }
}

/// The ratings of the file at `path`, block by block, as Kanade reads them
/// raw: POPM frames (email, rating, counter), then the text ratings.
pub(crate) fn ratings_of(path: &std::path::Path) -> FileRatings {
    use lofty::file::AudioFile;
    use lofty::flac::FlacFile;
    use lofty::iff::wav::WavFile;
    use lofty::mp4::Mp4File;
    use lofty::mpeg::MpegFile;
    use lofty::ogg::{OpusFile, VorbisFile};

    fn read<F: AudioFile>(path: &std::path::Path) -> F {
        let mut file = std::fs::File::open(path).unwrap();
        F::read_from(&mut file, lofty::config::ParseOptions::new()).unwrap()
    }
    fn id3v2(tag: Option<&Id3v2Tag>) -> FileRatings {
        let Some(tag) = tag else {
            return (Vec::new(), Vec::new());
        };
        let texts = tag
            .iter()
            .filter_map(|f| match f {
                Frame::UserText(t) if is_rating_frame(f) => {
                    Some((t.description.to_string(), t.content.to_string()))
                }
                _ => None,
            })
            .collect();
        (popms(tag), texts)
    }
    fn vorbis(tag: Option<&VorbisComments>) -> FileRatings {
        let texts = tag
            .into_iter()
            .flat_map(VorbisComments::items)
            .filter(|(key, _)| is_rating_key(key))
            .map(|(key, value)| (key.to_owned(), value.to_owned()))
            .collect();
        (Vec::new(), texts)
    }
    match path.extension().unwrap().to_str().unwrap() {
        "mp3" => {
            let f = read::<MpegFile>(path);
            let (popm, mut texts) = id3v2(f.id3v2());
            if let Some(item) = f.ape().and_then(|t| t.get(APE_RATING)) {
                texts.push((item.key().to_owned(), ape_text(item).unwrap().to_owned()));
            }
            (popm, texts)
        }
        "wav" => id3v2(read::<WavFile>(path).id3v2()),
        "flac" => vorbis(read::<FlacFile>(path).vorbis_comments()),
        "ogg" => vorbis(Some(read::<VorbisFile>(path).vorbis_comments())),
        "opus" => vorbis(Some(read::<OpusFile>(path).vorbis_comments())),
        "m4a" => {
            let f = read::<Mp4File>(path);
            let texts = f
                .ilst()
                .and_then(rate)
                .map(|value| ("rate".to_owned(), value))
                .into_iter()
                .collect();
            (Vec::new(), texts)
        }
        other => panic!("no ratings read for .{other}"),
    }
}
