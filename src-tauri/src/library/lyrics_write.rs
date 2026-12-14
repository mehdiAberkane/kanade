//! Writing the lyrics of the tracks (KAN-64): those typed or pasted in the
//! lyrics panel, into a `.lrc` beside the file or into its tags; and those
//! of many tracks taken from one place to the other.
//!
//! A `.lrc` is written in UTF-8, which Ongaku reads (ONG-29): beside its
//! name, read back, then renamed into place. One already there is replaced
//! only when it is still the one Kanade read (`TrackLyrics::lrc_version`).
//! The tags are written by the safe path of the tag editor (KAN-7), each
//! file into the index and the journal at once: an undo puts the lyrics it
//! held back.
//!
//! Many tracks at once (`convert_lyrics`) never lose anything: a track that
//! already has a `.lrc`, or lyrics in its tags, is left as it is, and said.
//! What both write is in `docs/paroles.md`.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use lofty::tag::Tag;
use serde::{Deserialize, Serialize};

use super::file_job::{Work, before_disk};
use super::index::{Changes, IndexedTrack, TrackId, TrackStatus};
use super::lyrics::{self, Found, MAX_LYRICS_BYTES};
use super::paths;
use super::scan::{LibraryError, lyrics_path};
use super::service::LibraryService;
use super::tag_changes::MAX_REFUSED;
use super::tag_write::{self, Change, Key, Refusal, Values};
use super::track::FileStamp;
use super::whole_file::{self, Over};
use crate::store;

/// The tracks one conversion takes at most; past them, the rest is ignored.
const MAX_TRACKS: usize = 100_000;

/// The files to write a preview names; past them, only their count.
const NAMED: usize = 200;

/// How often the progress is sent at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);

/// The `.lrc` written the index hears of at once.
const FLAGS_AT_ONCE: usize = 500;

/// Where lyrics are written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LyricsPlace {
    /// The `.lrc` beside the file, named like it.
    Lrc,
    /// The file's tags.
    Tags,
}

/// Why the lyrics of a track were not written. Nothing changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LyricsRefusal {
    /// A `.lrc` is already beside the file.
    HasLrc,
    /// Its tags already have lyrics.
    HasTags,
    /// Blank lyrics: a `.lrc` of them would say nothing.
    Empty,
    /// Past `MAX_LYRICS_BYTES`: they would not be read.
    TooLarge,
    /// The `.lrc` is no longer the one Kanade read.
    LrcChanged,
    LrcReadOnly,
    /// The `.lrc` is only in the cloud: reading it would download it.
    LrcOnline,
    LrcUnreadable {
        message: String,
    },
    LrcNotWritten {
        message: String,
    },
    /// The file's folder is reached through a link or a junction: what is
    /// written there would leave the library.
    Link,
    /// The track's own file, not read or not written.
    Refused {
        refusal: Refusal,
    },
}

impl From<Refusal> for LyricsRefusal {
    fn from(refusal: Refusal) -> Self {
        Self::Refused { refusal }
    }
}

/// What became of the lyrics of one track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum LyricsSaved {
    /// Written; in the tags, `change` undoes it (`undo_tag_change`).
    Saved {
        change: Option<i64>,
    },
    /// Already there: the file is as it was.
    Unchanged,
    Refused {
        why: LyricsRefusal,
    },
}

/// A track left, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LyricsLeft {
    pub id: TrackId,
    /// The file's name, without its folder.
    pub name: String,
    #[serde(flatten)]
    pub why: LyricsRefusal,
}

/// What a conversion does not write: the tracks without lyrics to take,
/// and the first `MAX_REFUSED` left, then how many more.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Aside {
    /// Tracks without lyrics where they are taken from.
    pub without: usize,
    pub left: Vec<LyricsLeft>,
    pub more_left: usize,
}

impl Aside {
    fn leave(&mut self, id: TrackId, path: &Path, why: LyricsRefusal) {
        if self.left.len() < MAX_REFUSED {
            self.left.push(LyricsLeft {
                id,
                name: name_of(path),
                why,
            });
        } else {
            self.more_left += 1;
        }
    }
}

/// What a conversion would do, before it runs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LyricsPreview {
    /// Files to write.
    pub files: usize,
    /// The names of the first `NAMED`: the `.lrc`, or the tracks' files.
    pub names: Vec<String>,
    #[serde(flatten)]
    pub aside: Aside,
}

/// What a conversion did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LyricsReport {
    pub written: usize,
    /// The change of tags that undoes it, when tags were written.
    pub change: Option<i64>,
    #[serde(flatten)]
    pub aside: Aside,
    /// Stopped before the last file.
    pub cancelled: bool,
}

/// Where a conversion stands: `done` files of `total`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct LyricsProgress {
    pub done: usize,
    pub total: usize,
}

/// A track whose lyrics are to be written.
struct Planned {
    id: TrackId,
    path: PathBuf,
    stamp: FileStamp,
}

/// The lyrics of a track written into its tags; none to take them out.
struct NewLyrics<'a> {
    text: Option<&'a str>,
    /// Only into tags without lyrics (a conversion).
    never_over: bool,
}

impl Change for NewLyrics<'_> {
    fn values(&self, current: &Tag) -> Result<Values, Refusal> {
        let text: Vec<String> = self.text.iter().map(|t| (*t).to_owned()).collect();
        let held = Values::lyrics(current);
        // The same but for its line endings, which a tag may have as
        // Windows writes them: not written again.
        let same = held.iter().map(|t| clean(t)).eq(text.iter().cloned());
        if same || self.never_over && !held.is_empty() {
            return Ok(Values::default());
        }
        Ok(Values([(Key::Lyrics, text)].into()))
    }
}

/// Lyrics as Kanade writes them: lines ended by a line feed, without the
/// mark of a file pasted whole nor the characters that are not text (a zero
/// would end the lyrics in ID3v2).
pub fn clean(text: &str) -> String {
    let mut text = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    text.retain(|c| !c.is_control() || matches!(c, '\n' | '\t'));
    text
}

/// `text` cleaned, when it is of a size Kanade reads.
fn checked(text: &str) -> Result<String, LyricsRefusal> {
    let text = clean(text);
    if u64::try_from(text.len()).unwrap_or(u64::MAX) > MAX_LYRICS_BYTES {
        return Err(LyricsRefusal::TooLarge);
    }
    Ok(text)
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
}

/// Whether the folder of the file at `path` is in no library of `roots`, or
/// reached from its root through a link.
fn linked(roots: &[String], path: &Path) -> bool {
    let name = path.to_string_lossy();
    let root = roots.iter().find(|root| paths::is_under(&name, root));
    match (root, path.parent()) {
        (Some(root), Some(folder)) => paths::through_link(root, folder),
        _ => true,
    }
}

/// Writes `text` as the `.lrc` of the track at `path`, in one of the
/// libraries `roots`. Over the one there only when it is still the one of
/// `seen`; without, never over a file.
fn write_lrc(
    path: &Path,
    roots: &[String],
    text: &str,
    seen: Option<&str>,
) -> Result<(), LyricsRefusal> {
    if text.trim().is_empty() {
        return Err(LyricsRefusal::Empty);
    }
    if linked(roots, path) {
        return Err(LyricsRefusal::Link);
    }
    let lrc = lyrics_path(path);
    if let Some(seen) = seen {
        let there = || lyrics::lrc_version(&lrc).as_deref() == Some(seen);
        if !there() {
            return Err(LyricsRefusal::LrcChanged);
        }
        if fs::metadata(paths::for_io(&lrc)).is_ok_and(|m| m.permissions().readonly()) {
            return Err(LyricsRefusal::LrcReadOnly);
        }
        // Changed while the new one was written beside it: kept too.
        let mut changed = false;
        whole_file::write_checked(&lrc, text.as_bytes(), Over::Replace, || {
            before_disk();
            changed = !there();
            if changed {
                return Err(io::Error::other("the .lrc changed meanwhile"));
            }
            Ok(())
        })
        .map_err(|e| {
            if changed {
                LyricsRefusal::LrcChanged
            } else {
                not_written(&e)
            }
        })
    } else {
        whole_file::write_checked(&lrc, text.as_bytes(), Over::Never, || Ok(())).map_err(|e| {
            if e.kind() == ErrorKind::AlreadyExists {
                LyricsRefusal::HasLrc
            } else {
                not_written(&e)
            }
        })
    }
}

fn not_written(error: &io::Error) -> LyricsRefusal {
    LyricsRefusal::LrcNotWritten {
        message: error.to_string(),
    }
}

/// Why the lyrics found cannot be taken; the text when they can, none when
/// there are none.
fn taken_from(found: Found, place: LyricsPlace) -> Result<Option<String>, LyricsRefusal> {
    match found {
        Found::None => Ok(None),
        Found::Text { text, .. } => checked(&text).map(Some),
        Found::TooLarge { .. } => Err(LyricsRefusal::TooLarge),
        Found::OnlineOnly if place == LyricsPlace::Lrc => Err(LyricsRefusal::LrcOnline),
        Found::OnlineOnly => Err(Refusal::OnlineOnly.into()),
        Found::Unreadable { message } if place == LyricsPlace::Lrc => {
            Err(LyricsRefusal::LrcUnreadable { message })
        }
        Found::Unreadable { message } => Err(Refusal::Failed { message }.into()),
    }
}

/// Whether the file of `track` is the one the index read, and not only in
/// the cloud: its tags are the ones the index knows.
fn as_indexed(track: &IndexedTrack) -> Result<(), Refusal> {
    if track.status != TrackStatus::Present {
        return Err(match track.status {
            TrackStatus::Unreadable { .. } => Refusal::Damaged,
            _ => Refusal::Gone,
        });
    }
    let metadata =
        fs::metadata(paths::for_io(Path::new(&track.track.path))).map_err(|_| Refusal::Gone)?;
    if FileStamp::of(&metadata) != track.track.stamp {
        return Err(Refusal::Changed);
    }
    if paths::is_online_only(&metadata) {
        return Err(Refusal::OnlineOnly);
    }
    Ok(())
}

/// What a plan of `.lrc` to write has seen so far.
struct Planning {
    roots: Vec<String>,
    /// The folders already looked at: whether each is reached by a link.
    linked: HashMap<PathBuf, bool>,
    /// The `.lrc` to write. Two tracks of the same name (`.mp3` and
    /// `.flac`) share one.
    lrcs: HashSet<String>,
}

impl LibraryService {
    /// Writes `text` as the lyrics of track `id`, in the place `to`. Over a
    /// `.lrc` only when it is the one of version `seen`. Blank lyrics take
    /// those of the tags out.
    pub fn save_lyrics(
        &self,
        id: TrackId,
        to: LyricsPlace,
        text: &str,
        seen: Option<&str>,
    ) -> Result<LyricsSaved, LibraryError> {
        // Not a file only passing through the player: it is in no library.
        let track = self.index().track(id)?.ok_or(LibraryError::TrackNotFound)?;
        let refused = |why| Ok(LyricsSaved::Refused { why });
        let text = match checked(text) {
            Ok(text) => text,
            Err(why) => return refused(why),
        };
        match to {
            LyricsPlace::Tags => {
                let lyrics = NewLyrics {
                    text: (!text.trim().is_empty()).then_some(text.as_str()),
                    never_over: false,
                };
                let (change, mut report) = self.write_change(&[(id, lyrics)], |_| {})?;
                Ok(match report.refused.pop() {
                    Some(file) => LyricsSaved::Refused {
                        why: file.refusal.into(),
                    },
                    None if report.written == 0 => LyricsSaved::Unchanged,
                    None => LyricsSaved::Saved {
                        change: Some(change),
                    },
                })
            }
            LyricsPlace::Lrc => {
                let _running = self.files().start(Work::Lyrics)?;
                let path = PathBuf::from(&track.track.path);
                let there = paths::for_io(&path).is_file();
                if !there {
                    return refused(Refusal::Gone.into());
                }
                if let Err(why) = write_lrc(&path, &self.roots()?, &text, seen) {
                    return refused(why);
                }
                self.say_lrc(&[id])?;
                Ok(LyricsSaved::Saved { change: None })
            }
        }
    }

    /// What converting the lyrics of `ids` into the place `to` would do:
    /// taken from the tags for a `.lrc`, from the `.lrc` for the tags.
    pub fn lyrics_preview(
        &self,
        ids: &[TrackId],
        to: LyricsPlace,
    ) -> Result<LyricsPreview, LibraryError> {
        let (planned, aside) = self.plan_lyrics(ids, to)?;
        let names = planned.iter().take(NAMED).map(|p| match to {
            LyricsPlace::Lrc => name_of(&lyrics_path(&p.path)),
            LyricsPlace::Tags => name_of(&p.path),
        });
        Ok(LyricsPreview {
            files: planned.len(),
            names: names.collect(),
            aside,
        })
    }

    /// Converts the lyrics of `ids` into the place `to`, file after file,
    /// the plan made again here. `progress` hears where it stands.
    pub fn convert_lyrics(
        &self,
        ids: &[TrackId],
        to: LyricsPlace,
        mut progress: impl FnMut(LyricsProgress),
    ) -> Result<LyricsReport, LibraryError> {
        let _running = self.files().start(Work::Lyrics)?;
        let (planned, aside) = self.plan_lyrics(ids, to)?;
        let mut report = LyricsReport {
            aside,
            ..LyricsReport::default()
        };
        match to {
            LyricsPlace::Lrc => {
                let roots = self.roots()?;
                let mut written = Vec::new();
                let done = self.each_planned(&planned, &mut report, &mut progress, |p| {
                    let wrote = lrc_from_tags(p, &roots);
                    if wrote == Ok(true) {
                        written.push(p.id);
                        if written.len() >= FLAGS_AT_ONCE {
                            self.say_lrc(&std::mem::take(&mut written))?;
                        }
                    }
                    Ok(wrote)
                });
                // Those written before an error are there all the same.
                self.say_lrc(&written)?;
                done?;
            }
            LyricsPlace::Tags => {
                let change = self.index().start_tag_change(store::now_ms())?;
                let done = self.each_planned(&planned, &mut report, &mut progress, |p| {
                    self.tags_from_lrc(p, change)
                });
                self.index().end_tag_change(change)?;
                done?;
                report.change = (report.written > 0).then_some(change);
            }
        }
        Ok(report)
    }

    /// Asks the running conversion to stop after the file it is writing.
    pub fn cancel_lyrics(&self) {
        self.files().cancel(Work::Lyrics);
    }

    /// Runs `write` on each track planned, until asked to stop. It says
    /// whether it wrote (false: no lyrics there after all), or why not.
    fn each_planned(
        &self,
        planned: &[Planned],
        report: &mut LyricsReport,
        progress: &mut impl FnMut(LyricsProgress),
        mut write: impl FnMut(&Planned) -> Result<Result<bool, LyricsRefusal>, LibraryError>,
    ) -> Result<(), LibraryError> {
        let total = planned.len();
        let mut sent = Instant::now();
        progress(LyricsProgress { done: 0, total });
        for (at, p) in planned.iter().enumerate() {
            if self.files().cancelled() {
                report.cancelled = true;
                progress(LyricsProgress { done: at, total });
                return Ok(());
            }
            before_disk();
            match write(p)? {
                Ok(true) => report.written += 1,
                Ok(false) => report.aside.without += 1,
                Err(why) => report.aside.leave(p.id, &p.path, why),
            }
            if sent.elapsed() >= PROGRESS_EVERY {
                progress(LyricsProgress {
                    done: at + 1,
                    total,
                });
                sent = Instant::now();
            }
        }
        progress(LyricsProgress { done: total, total });
        Ok(())
    }

    /// Puts the lyrics of the `.lrc` of `p` into its tags, unless they have
    /// some: into the index and the journal with it.
    fn tags_from_lrc(
        &self,
        p: &Planned,
        change: i64,
    ) -> Result<Result<bool, LyricsRefusal>, LibraryError> {
        let text = match taken_from(lyrics::read_lrc(&lyrics_path(&p.path)), LyricsPlace::Lrc) {
            Ok(Some(text)) => text,
            Ok(None) => return Ok(Ok(false)),
            Err(why) => return Ok(Err(why)),
        };
        let lyrics = NewLyrics {
            text: Some(&text),
            never_over: true,
        };
        Ok(match tag_write::write(&p.path, p.stamp, &lyrics) {
            Ok(Some(written)) => {
                self.index().record_tag_edit(change, p.id, &written)?;
                Ok(true)
            }
            Ok(None) => Err(LyricsRefusal::HasTags),
            Err(refusal) => Err(refusal.into()),
        })
    }

    /// What is to be written of `ids`, in their order, and what is not. The
    /// index is let go before the disk is read.
    fn plan_lyrics(
        &self,
        ids: &[TrackId],
        to: LyricsPlace,
    ) -> Result<(Vec<Planned>, Aside), LibraryError> {
        let mut seen = HashSet::new();
        let ids: Vec<TrackId> = ids
            .iter()
            .copied()
            .filter(|id| seen.insert(*id))
            .take(MAX_TRACKS)
            .collect();
        let mut tracks: HashMap<TrackId, IndexedTrack> = self
            .reads()
            .tracks_by_id(&ids)?
            .into_iter()
            .map(|t| (t.id, t))
            .collect();
        let mut planning = Planning {
            roots: self.roots()?,
            linked: HashMap::new(),
            lrcs: HashSet::new(),
        };
        let mut planned = Vec::new();
        let mut aside = Aside::default();
        before_disk();
        for track in ids.iter().filter_map(|id| tracks.remove(id)) {
            let path = PathBuf::from(&track.track.path);
            let looked = match to {
                LyricsPlace::Lrc => look_for_lrc(&track, &path, &mut planning),
                LyricsPlace::Tags => look_for_tags(&track, &path),
            };
            match looked {
                Ok(true) => planned.push(Planned {
                    id: track.id,
                    path,
                    stamp: track.track.stamp,
                }),
                Ok(false) => aside.without += 1,
                Err(why) => aside.leave(track.id, &path, why),
            }
        }
        Ok((planned, aside))
    }

    /// The tracks `ids` have a `.lrc` now: the list says so at once.
    fn say_lrc(&self, ids: &[TrackId]) -> Result<(), LibraryError> {
        self.index().apply(&Changes {
            lrc: ids.iter().map(|id| (*id, true)).collect(),
            ..Changes::default()
        })?;
        Ok(())
    }
}

/// Whether the lyrics of `track`'s tags are to go into a `.lrc` beside it;
/// false when its tags have none.
fn look_for_lrc(
    track: &IndexedTrack,
    path: &Path,
    planning: &mut Planning,
) -> Result<bool, LyricsRefusal> {
    if !track.track.details.lyrics {
        return Ok(false);
    }
    let lrc = lyrics_path(path);
    let key = paths::compare_key(&lrc.to_string_lossy());
    if whole_file::taken(&lrc) || planning.lrcs.contains(&key) {
        return Err(LyricsRefusal::HasLrc);
    }
    as_indexed(track)?;
    let folder = path.parent().map_or_default(Path::to_path_buf);
    let linked = *planning
        .linked
        .entry(folder)
        .or_insert_with(|| linked(&planning.roots, path));
    if linked {
        return Err(LyricsRefusal::Link);
    }
    planning.lrcs.insert(key);
    Ok(true)
}

/// Whether the `.lrc` beside `track` is to go into its tags; false when it
/// has none.
fn look_for_tags(track: &IndexedTrack, path: &Path) -> Result<bool, LyricsRefusal> {
    if taken_from(lyrics::read_lrc(&lyrics_path(path)), LyricsPlace::Lrc)?.is_none() {
        return Ok(false);
    }
    as_indexed(track)?;
    if track.track.details.lyrics {
        return Err(LyricsRefusal::HasTags);
    }
    tag_write::writable(path, track.track.stamp)?;
    Ok(true)
}

/// Writes the lyrics in the tags of `p` as its `.lrc`, never over a file.
fn lrc_from_tags(p: &Planned, roots: &[String]) -> Result<bool, LyricsRefusal> {
    let Some(text) = taken_from(lyrics::read_tags(&p.path), LyricsPlace::Tags)? else {
        return Ok(false);
    };
    write_lrc(&p.path, roots, &text, None).map(|()| true)
}

#[cfg(test)]
mod tests;
