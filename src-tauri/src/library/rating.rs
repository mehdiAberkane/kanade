//! Ratings in the files' tags (KAN-49): read from what other programs wrote,
//! written back as each of them reads them. The scales are in
//! `docs/notes.md`; this file is the only one that knows them.
//!
//! lofty has a generic view of ratings (`ItemKey::Popularimeter`), but it
//! rounds them to its own steps, reads a POPM frame of rating 0 (a play
//! counter, no rating) as one star, and drops a Vorbis `RATING=5` when it
//! writes the block back. So Kanade reads the ratings in each block itself
//! (`Rated::stars`), and takes them out of a block before lofty rewrites
//! it, to put them back as they were, or with the stars written
//! (`Rated::take`, `Rated::put_back`).
//!
//! A rating is a number of stars, 1 to 5; none is `None` (0 in the index).

use std::borrow::Cow;

use lofty::ape::{ApeItem, ApeTag};
use lofty::id3::v1::Id3v1Tag;
use lofty::id3::v2::{ExtendedTextFrame, Frame, Id3v2Tag, PopularimeterFrame};
use lofty::iff::aiff::AiffTextChunks;
use lofty::iff::wav::RiffInfoList;
use lofty::mp4::{Atom, AtomData, AtomIdent, Ilst};
use lofty::ogg::tag::VorbisComments;
use lofty::tag::ItemValue;

/// The POPM frame Windows writes, and Kanade adds when a file has none.
pub const WMP_EMAIL: &str = "Windows Media Player 9 Series";
/// MusicBrainz Picard's POPM frame, in steps of 51.
pub const PICARD_EMAIL: &str = "users@musicbrainz.org";
/// A text field holding a rating, its scale told by its value: `RATING`
/// (Vorbis comments, an ID3v2 TXXX frame), `RATING:email` (Vorbis).
const RATING: &str = "RATING";
/// The FMPS rating, from 0.0 to 1.0 (Strawberry, Clementine, Amarok):
/// `FMPS_RATING` in Vorbis comments, a `FMPS_Rating` TXXX frame in ID3v2.
const FMPS: &str = "FMPS_RATING";
/// An MP4's rating atom (MusicBee, MediaMonkey), from 0 to 100.
const MP4_RATE: AtomIdent<'static> = AtomIdent::Fourcc(*b"rate");
/// An APE tag's rating item (MusicBee, MediaMonkey, foobar2000).
const APE_RATING: &str = "Rating";

/// A POPM rating of 1 to 5 stars, as Windows Media Player, Windows'
/// Explorer, MusicBee, MediaMonkey and foobar2000 write and read it.
const WMP_VALUES: [u8; 5] = [1, 64, 128, 196, 255];

/// The highest number of stars.
pub const MAX_STARS: u8 = 5;

/// The stars of a POPM frame of `email`; none for a rating of 0 (a play
/// counter only). Windows' ranges, which round a half star up (MediaMonkey
/// writes 1½ stars as 54); Picard's steps of 51.
pub fn from_popm(email: &str, value: u8) -> Option<u8> {
    match value {
        0 => None,
        _ if email == PICARD_EMAIL => Some(value.div_ceil(51)),
        1..=31 => Some(1),
        32..=95 => Some(2),
        96..=159 => Some(3),
        160..=223 => Some(4),
        _ => Some(5),
    }
}

/// The value of `stars` in a POPM frame of `email`.
pub fn to_popm(email: &str, stars: u8) -> u8 {
    let stars = stars.clamp(1, MAX_STARS);
    if email == PICARD_EMAIL {
        stars * 51
    } else {
        WMP_VALUES[usize::from(stars - 1)]
    }
}

/// The stars of a WMA's `WM/SharedUserRating` (KAN-100), from 0 to 99 as
/// Windows Media Player writes them: 1, 25, 50, 75, 99. 0 is no rating;
/// between two, a half star rounds up. Read only: Kanade does not write a
/// WMA's tags.
pub fn from_shared_user_rating(value: u64) -> Option<u8> {
    match value {
        1..=12 => Some(1),
        13..=37 => Some(2),
        38..=62 => Some(3),
        63..=86 => Some(4),
        87..=100 => Some(5),
        _ => None,
    }
}

/// How a text field writes its rating.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Scale {
    /// 1 to 5 (foobar2000), possibly with a half: 4.5.
    Stars(f64),
    /// 6 to 100 (MusicBee, MediaMonkey): 20 a star.
    Percent(f64),
    /// 101 to 255: a POPM value written as text.
    Byte(u8),
    /// 0.0 to 1.0 (FMPS, Quod Libet), written with its decimal point.
    Fraction(f64),
}

/// The scale of a rating written as text; none for 0, a negative number,
/// or what is not a number.
fn scale_of(text: &str) -> Option<Scale> {
    let text = text.trim();
    if text.contains(['.', ',']) {
        let x: f64 = text.replace(',', ".").parse().ok()?;
        if !x.is_finite() || x <= 0.0 {
            return None;
        }
        return Some(if x <= 1.0 {
            Scale::Fraction(x)
        } else if x <= 5.0 {
            Scale::Stars(x)
        } else if x <= 100.0 {
            Scale::Percent(x)
        } else {
            return None;
        });
    }
    match text.parse::<u32>().ok()? {
        0 => None,
        n @ 1..=5 => Some(Scale::Stars(f64::from(n))),
        n @ 6..=100 => Some(Scale::Percent(f64::from(n))),
        n @ 101..=255 => u8::try_from(n).ok().map(Scale::Byte),
        _ => None,
    }
}

/// Stars from a number of them that may have a half, rounded up from it,
/// at least one.
fn rounded(stars: f64) -> u8 {
    (2..=MAX_STARS)
        .rev()
        .find(|n| stars + 0.5 >= f64::from(*n))
        .unwrap_or(1)
}

/// The stars of a rating written as text, whatever its scale.
pub fn from_text(text: &str) -> Option<u8> {
    Some(match scale_of(text)? {
        Scale::Stars(x) => rounded(x),
        Scale::Percent(x) => rounded(x / 20.0),
        Scale::Byte(b) => from_popm(WMP_EMAIL, b)?,
        Scale::Fraction(x) => rounded(x * 5.0),
    })
}

/// `stars` written in the scale of `existing`, the value a field held:
/// 0 to 100 when it says nothing of its scale, or held a POPM value (1 and
/// 64 would read back as other scales).
pub fn like(existing: &str, stars: u8) -> String {
    let stars = stars.clamp(1, MAX_STARS);
    match scale_of(existing) {
        Some(Scale::Stars(_)) => stars.to_string(),
        Some(Scale::Fraction(_)) => fraction(stars),
        Some(Scale::Percent(_) | Scale::Byte(_)) | None => percent(stars),
    }
}

/// The stars of an FMPS rating, from 0.0 to 1.0.
pub fn from_fraction(text: &str) -> Option<u8> {
    let x: f64 = text.trim().replace(',', ".").parse().ok()?;
    (x.is_finite() && x > 0.0 && x <= 1.0).then(|| rounded(x * 5.0))
}

/// `stars` from 0.0 to 1.0: « 0.8 ».
fn fraction(stars: u8) -> String {
    format!("{:.1}", f64::from(stars.clamp(1, MAX_STARS)) / 5.0)
}

/// `stars` from 0 to 100: « 80 ».
fn percent(stars: u8) -> String {
    (u16::from(stars.clamp(1, MAX_STARS)) * 20).to_string()
}

/// What to do with the ratings of a block put back: leave them, or write
/// these stars (none removes them).
pub type Write = Option<Option<u8>>;

/// A block of tags that may hold a rating.
pub trait Rated {
    /// What the block held of ratings, taken out of it.
    type Aside;
    /// The stars of the block's rating, as Kanade reads them; none when it
    /// has none.
    fn stars(&self) -> Option<u8>;
    /// Takes the ratings out of the block, before lofty rewrites it.
    fn take(&mut self) -> Self::Aside;
    /// Puts back the ratings taken out, as they were (`write` is `None`)
    /// or with the stars written, each field in its own scale. The
    /// `main` block (the one the format reads first) gets a rating when it
    /// holds none; the others only have theirs changed.
    fn put_back(&mut self, aside: Self::Aside, write: Write, main: bool);
}

/// The blocks that hold no rating Kanade reads (ID3v1, RIFF INFO, AIFF
/// text chunks): nothing taken, nothing put back.
macro_rules! unrated {
    ($($tag:ty),*) => {
        $(
            impl Rated for $tag {
                type Aside = ();
                fn stars(&self) -> Option<u8> {
                    None
                }
                fn take(&mut self) {}
                fn put_back(&mut self, (): (), _: Write, _: bool) {}
            }
        )*
    };
}

unrated!(Id3v1Tag, RiffInfoList, AiffTextChunks);

/// A rating frame of ID3v2: a POPM, or a TXXX of an FMPS or text rating.
fn is_rating_frame(frame: &Frame<'_>) -> bool {
    match frame {
        Frame::Popularimeter(_) => true,
        Frame::UserText(ExtendedTextFrame { description, .. }) => {
            is_fmps(description) || description.eq_ignore_ascii_case(RATING)
        }
        _ => false,
    }
}

fn is_fmps(key: &str) -> bool {
    key.eq_ignore_ascii_case(FMPS)
}

/// The text ratings of Vorbis comments: `RATING`, `RATING:email`,
/// `FMPS_RATING`.
fn is_rating_key(key: &str) -> bool {
    is_fmps(key)
        || key.eq_ignore_ascii_case(RATING)
        || key
            .get(..=RATING.len())
            .is_some_and(|start| start.eq_ignore_ascii_case("RATING:"))
}

impl Rated for Id3v2Tag {
    type Aside = Vec<Frame<'static>>;

    /// Windows' POPM first, then the other POPM frames in the file's
    /// order, then the FMPS rating, then a text one.
    fn stars(&self) -> Option<u8> {
        let popm = || {
            self.iter().filter_map(|frame| match frame {
                Frame::Popularimeter(p) => Some(p),
                _ => None,
            })
        };
        let text = |wanted: fn(&str) -> bool, read: fn(&str) -> Option<u8>| {
            self.iter().find_map(|frame| match frame {
                Frame::UserText(ExtendedTextFrame {
                    description,
                    content,
                    ..
                }) if wanted(description) => read(content),
                _ => None,
            })
        };
        popm()
            .filter(|p| p.email == WMP_EMAIL)
            .chain(popm().filter(|p| p.email != WMP_EMAIL))
            .find_map(|p| from_popm(&p.email, p.rating))
            .or_else(|| text(is_fmps, from_fraction))
            .or_else(|| text(|d| d.eq_ignore_ascii_case(RATING), from_text))
    }

    fn take(&mut self) -> Self::Aside {
        let aside = self
            .iter()
            .filter(|frame| is_rating_frame(frame))
            .cloned()
            .collect();
        self.retain(|frame| !is_rating_frame(frame));
        aside
    }

    fn put_back(&mut self, aside: Self::Aside, write: Write, main: bool) {
        let had = !aside.is_empty();
        for frame in aside {
            let frame = match (write, frame) {
                (None, frame) => Some(frame),
                (Some(stars), Frame::Popularimeter(p)) => {
                    let rating = stars.map_or(0, |s| to_popm(&p.email, s));
                    // A frame left with nothing goes.
                    (rating > 0 || p.counter > 0).then(|| {
                        Frame::Popularimeter(PopularimeterFrame::new(p.email, rating, p.counter))
                    })
                }
                (Some(stars), Frame::UserText(t)) => stars.map(|s| {
                    let content = if is_fmps(&t.description) {
                        fraction(s)
                    } else {
                        like(&t.content, s)
                    };
                    Frame::UserText(ExtendedTextFrame::new(t.encoding, t.description, content))
                }),
                (Some(_), frame) => Some(frame),
            };
            if let Some(frame) = frame {
                self.insert(frame);
            }
        }
        if let (Some(Some(stars)), true, false) = (write, main, had) {
            self.insert(Frame::Popularimeter(PopularimeterFrame::new(
                WMP_EMAIL,
                to_popm(WMP_EMAIL, stars),
                0,
            )));
        }
    }
}

impl Rated for VorbisComments {
    type Aside = Vec<(String, String)>;

    /// `RATING` first, then `RATING:email`, then `FMPS_RATING`.
    fn stars(&self) -> Option<u8> {
        let find = |wanted: fn(&str) -> bool, read: fn(&str) -> Option<u8>| {
            self.items()
                .filter(|(key, _)| wanted(key))
                .find_map(|(_, value)| read(value))
        };
        find(|k| k.eq_ignore_ascii_case(RATING), from_text)
            .or_else(|| find(|k| is_rating_key(k) && !is_fmps(k), from_text))
            .or_else(|| find(is_fmps, from_fraction))
    }

    fn take(&mut self) -> Self::Aside {
        let aside: Vec<(String, String)> = self
            .items()
            .filter(|(key, _)| is_rating_key(key))
            .map(|(key, value)| (key.to_owned(), value.to_owned()))
            .collect();
        for (key, _) in &aside {
            // Already gone when another case of the same key came first.
            self.remove(key).for_each(drop);
        }
        aside
    }

    fn put_back(&mut self, aside: Self::Aside, write: Write, main: bool) {
        let had = !aside.is_empty();
        for (key, value) in aside {
            let value = match write {
                None => Some(value),
                Some(stars) => stars.map(|s| {
                    if is_fmps(&key) {
                        fraction(s)
                    } else {
                        like(&value, s)
                    }
                }),
            };
            if let Some(value) = value {
                self.push(key, value);
            }
        }
        if let (Some(Some(stars)), true, false) = (write, main, had) {
            self.push(RATING.to_owned(), percent(stars));
        }
    }
}

/// The text of an MP4 rating atom's value.
fn atom_text(data: &AtomData) -> Option<Cow<'_, str>> {
    match data {
        AtomData::UTF8(text) | AtomData::UTF16(text) => Some(Cow::Borrowed(text)),
        AtomData::SignedInteger(n) => Some(Cow::Owned(n.to_string())),
        AtomData::UnsignedInteger(n) => Some(Cow::Owned(n.to_string())),
        _ => None,
    }
}

impl Rated for Ilst {
    type Aside = Vec<Atom<'static>>;

    fn stars(&self) -> Option<u8> {
        self.get(&MP4_RATE)?
            .data()
            .find_map(|data| atom_text(data).and_then(|t| from_text(&t)))
    }

    fn take(&mut self) -> Self::Aside {
        self.remove(&MP4_RATE).collect()
    }

    fn put_back(&mut self, aside: Self::Aside, write: Write, main: bool) {
        let had = !aside.is_empty();
        for atom in aside {
            match write {
                None => self.insert(atom),
                Some(None) => {}
                Some(Some(stars)) => {
                    let existing = atom.data().find_map(atom_text).unwrap_or_default();
                    let value = like(&existing, stars);
                    self.insert(Atom::new(MP4_RATE, AtomData::UTF8(value)));
                }
            }
        }
        if let (Some(Some(stars)), true, false) = (write, main, had) {
            self.insert(Atom::new(MP4_RATE, AtomData::UTF8(percent(stars))));
        }
    }
}

fn ape_text(item: &ApeItem) -> Option<&str> {
    match item.value() {
        ItemValue::Text(text) => Some(text),
        _ => None,
    }
}

impl Rated for ApeTag {
    type Aside = Option<ApeItem>;

    fn stars(&self) -> Option<u8> {
        self.get(APE_RATING).and_then(ape_text).and_then(from_text)
    }

    fn take(&mut self) -> Self::Aside {
        let item = self.get(APE_RATING).cloned();
        self.remove(APE_RATING);
        item
    }

    fn put_back(&mut self, aside: Self::Aside, write: Write, main: bool) {
        let Some(stars) = write else {
            if let Some(item) = aside {
                self.insert(item);
            }
            return;
        };
        let Some(stars) = stars else {
            return;
        };
        let (key, value) = match aside {
            Some(item) => (
                item.key().to_owned(),
                like(ape_text(&item).unwrap_or_default(), stars),
            ),
            None if main => (APE_RATING.to_owned(), percent(stars)),
            None => return,
        };
        if let Ok(item) = ApeItem::new(key, ItemValue::Text(value)) {
            self.insert(item);
        }
    }
}

#[cfg(test)]
pub(crate) mod tests;
