//! The loudness of the tracks (KAN-35): each file's sound decoded, measured
//! as EBU R 128 says (`ebur128`), and written into its tags as ReplayGain
//! 2.0: the gain that brings it to -18 LUFS, and its highest sample. The
//! sound itself never changes: a player applies the gain (KAN-63 here,
//! ONG-27 in Ongaku).
//!
//! An album is measured whole, so that its gain is right: each of its tracks
//! gets the album's gain and peak beside its own. A track without an album
//! gets its own only. An album whose tracks all have their gains is left as
//! it is, unless asked to measure it again. Formats whose sound Kanade does
//! not decode (Opus, APE, WavPack, Musepack, WMA) are left, and said.
//!
//! The values go into the files by the safe path of the tag editor (KAN-7):
//! a copy written, read back and checked, then renamed, each file into the
//! index and the journal at once, so « Annuler la dernière modification des
//! tags » takes them back out. The files are measured on half the
//! processor's threads and written one album at a time: stopped, what was
//! written stays, and the next analysis goes on from there.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::BufReader;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use ebur128::{EbuR128, Mode};
use lofty::tag::Tag;
use rodio::{Decoder, Source};
use rusqlite::params_from_iter;
use serde::{Deserialize, Serialize};

use super::file_job::Work;
use super::index::{Index, TrackId};
use super::paths;
use super::scan::LibraryError;
use super::service::LibraryService;
use super::tag_changes::MAX_REFUSED;
use super::tag_write::{self, Change, Key, Refusal, Values};
use super::track::FileStamp;
use crate::audio;
use crate::store;

/// The loudness ReplayGain 2.0 brings every track to.
pub const REFERENCE_LUFS: f64 = -18.0;

/// The tracks one analysis takes at most; past them, the rest is ignored.
const MAX_TRACKS: usize = 100_000;

/// How often the progress is sent at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);

/// The threads that decode at most, whatever the processor.
const MAX_THREADS: usize = 8;

/// The frames given to the meter at once; the stop is heard between two.
const FRAMES_AT_ONCE: usize = 4096;

/// A gain past this is not a ReplayGain value: ignored where read.
const MAX_GAIN_DB: f64 = 99.0;

/// Tracks to measure together: an album's, or tracks on their own.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct LoudnessGroup {
    pub ids: Vec<TrackId>,
    /// An album: its tracks also get the album's gain.
    pub album: bool,
}

/// What to analyse, as the interface groups it (src/lib/loudness.ts).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct LoudnessRequest {
    pub groups: Vec<LoudnessGroup>,
    /// Measure again the albums whose tracks already have their gains.
    pub redo: bool,
}

/// Why a track gets no gain from this analysis.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Unmeasured {
    /// Missing, unreadable, or no longer in the index.
    Gone,
    /// A format whose sound Kanade does not decode.
    Unsupported,
    /// Only in the cloud (OneDrive): measuring it would download it.
    OnlineOnly,
    /// Its sound does not decode (a damaged file).
    Undecodable,
    /// Silent, or too short to be measured (under 0.4 s).
    Silent,
    /// Measured, but its file was not written.
    Refused { refusal: Refusal },
}

/// A track left, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LoudnessLeft {
    pub id: TrackId,
    /// The file's name, without its folder; empty for a track not found.
    pub name: String,
    #[serde(flatten)]
    pub why: Unmeasured,
}

/// The first `MAX_REFUSED` tracks left, and how many more.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lefts {
    pub left: Vec<LoudnessLeft>,
    pub more_left: usize,
}

impl Lefts {
    fn push(&mut self, id: TrackId, path: &str, why: Unmeasured) {
        if self.left.len() < MAX_REFUSED {
            self.left.push(LoudnessLeft {
                id,
                name: file_name(path),
                why,
            });
        } else {
            self.more_left += 1;
        }
    }
}

/// What an analysis would do, before it runs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessPreview {
    /// Albums to measure.
    pub albums: usize,
    /// Tracks without an album to measure.
    pub singles: usize,
    /// Files to measure, those of the albums and the others.
    pub files: usize,
    /// The sound to decode, in milliseconds (unknown durations left out).
    pub duration_ms: u64,
    /// Files whose gains are already there: left as they are.
    pub done: usize,
    #[serde(flatten)]
    pub left: Lefts,
}

/// What an analysis did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessReport {
    /// Files whose gains were written.
    pub written: usize,
    /// Files measured that already held these gains.
    pub unchanged: usize,
    /// Files whose gains were already there: not measured.
    pub done: usize,
    #[serde(flatten)]
    pub left: Lefts,
    /// Stopped before the end: the albums not written yet are left to the
    /// next analysis.
    pub cancelled: bool,
}

/// Where an analysis stands: `done` files measured of `total`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct LoudnessProgress {
    pub done: usize,
    pub total: usize,
}

/// A track to measure, as the index knows it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Known {
    id: TrackId,
    path: String,
    stamp: FileStamp,
    /// Present, and not left out (KAN-43).
    present: bool,
    format: String,
    duration_ms: Option<u64>,
    gains: Gains,
}

/// A group of tracks to measure.
#[derive(Debug)]
struct Planned {
    album: bool,
    tracks: Vec<Known>,
}

/// What an analysis is to do.
#[derive(Debug, Default)]
struct Plan {
    groups: Vec<Planned>,
    done: usize,
    left: Lefts,
}

/// The gains a track's tags hold, in hundredths of a dB.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Gains {
    pub track: Option<i32>,
    pub album: Option<i32>,
}

impl Gains {
    /// Its gains are there: the track's, and the album's for an album.
    fn complete(self, album: bool) -> bool {
        self.track.is_some() && (!album || self.album.is_some())
    }
}

/// The SQL giving, from the details the index keeps of a track (JSON,
/// track.rs), the 20 characters after the key of its gain; NULL without.
/// serde_json escapes every quote within a value, so `"key":"` only ever
/// matches the key itself. Only these few characters come out of SQLite.
/// Measured on 50,000 tracks that all have their gains, the list takes
/// about 150 ms instead of 120: reaching the details costs; parsing them
/// whole, or cutting them as bytes, does not do better.
pub const TRACK_GAIN_SQL: &str =
    "substr(details, nullif(instr(details, '\"replayGainTrack\":\"'), 0) + 19, 20)";
/// The same for the album's gain.
pub const ALBUM_GAIN_SQL: &str =
    "substr(details, nullif(instr(details, '\"replayGainAlbum\":\"'), 0) + 19, 20)";

/// The gain the text after its key gives (`TRACK_GAIN_SQL`), up to its
/// closing quote: none without one, or not as a number of dB.
pub fn gain_after(text: Option<&str>) -> Option<i32> {
    text.and_then(|t| t.find('"').map(|end| &t[..end]))
        .and_then(gain_of)
}

/// « -6.20 dB » in hundredths of a dB (-620), as the tags of any program
/// write it: a sign or not, « dB » or not, a comma for the point.
pub fn gain_of(text: &str) -> Option<i32> {
    let text = text.trim();
    let number = ["dB", "db", "DB", "Db"]
        .iter()
        .find_map(|unit| text.strip_suffix(unit))
        .unwrap_or(text);
    let value: f64 = number.trim().replace(',', ".").parse().ok()?;
    if !value.is_finite() || value.abs() > MAX_GAIN_DB {
        return None;
    }
    // Within ±9,900: it fits.
    #[allow(clippy::cast_possible_truncation)]
    Some((value * 100.0).round() as i32)
}

impl Index {
    /// The tracks of `ids` the index knows, as an analysis needs them.
    fn loudness_known(&self, ids: &[TrackId]) -> rusqlite::Result<HashMap<TrackId, Known>> {
        let mut found = HashMap::with_capacity(ids.len());
        for chunk in ids.chunks(500) {
            let marks = vec!["?"; chunk.len()].join(", ");
            let mut stmt = self.conn.prepare(&format!(
                "SELECT id, path, size, modified_ms, status = 'present' AND excluded_ms IS NULL, \
                 format, duration_ms, {TRACK_GAIN_SQL}, {ALBUM_GAIN_SQL} \
                 FROM tracks WHERE id IN ({marks})"
            ))?;
            let rows = stmt.query_map(params_from_iter(chunk.iter().map(|id| id.0)), |r| {
                Ok(Known {
                    id: TrackId(r.get(0)?),
                    path: r.get(1)?,
                    stamp: FileStamp {
                        size: u64::try_from(r.get::<_, i64>(2)?).unwrap_or(0),
                        modified_ms: r.get(3)?,
                    },
                    present: r.get(4)?,
                    format: r.get(5)?,
                    duration_ms: r
                        .get::<_, Option<i64>>(6)?
                        .and_then(|d| u64::try_from(d).ok()),
                    gains: Gains {
                        track: gain_after(r.get_ref(7)?.as_str_or_null()?),
                        album: gain_after(r.get_ref(8)?.as_str_or_null()?),
                    },
                })
            })?;
            for known in rows {
                let known = known?;
                found.insert(known.id, known);
            }
        }
        Ok(found)
    }
}

impl LibraryService {
    /// What analysing `request` would do: what is measured, what is
    /// already there, what is left.
    pub fn loudness_preview(
        &self,
        request: &LoudnessRequest,
    ) -> Result<LoudnessPreview, LibraryError> {
        let plan = self.loudness_plan(request)?;
        let tracks = || plan.groups.iter().flat_map(|g| &g.tracks);
        Ok(LoudnessPreview {
            albums: plan.groups.iter().filter(|g| g.album).count(),
            singles: plan
                .groups
                .iter()
                .filter(|g| !g.album)
                .map(|g| g.tracks.len())
                .sum(),
            files: tracks().count(),
            duration_ms: tracks().filter_map(|t| t.duration_ms).sum(),
            done: plan.done,
            left: plan.left,
        })
    }

    /// Measures the loudness of `request`'s tracks and writes their gains,
    /// album after album. `progress` hears where it stands. The files stay
    /// held for the whole analysis: no other change of them runs meanwhile.
    pub fn analyse_loudness(
        &self,
        request: &LoudnessRequest,
        progress: impl FnMut(LoudnessProgress),
    ) -> Result<LoudnessReport, LibraryError> {
        let _running = self.files().start(Work::Loudness)?;
        let plan = self.loudness_plan(request)?;
        let mut report = LoudnessReport {
            done: plan.done,
            left: plan.left,
            ..LoudnessReport::default()
        };
        let change = self.index().start_tag_change(store::now_ms())?;
        let measured = self.measure_and_write(&plan.groups, change, &mut report, progress);
        self.index().end_tag_change(change)?;
        measured?;
        report.cancelled = self.files().cancelled();
        Ok(report)
    }

    /// Asks the running analysis to stop: the album being written is
    /// finished, the others are left.
    pub fn cancel_loudness(&self) {
        self.files().cancel(Work::Loudness);
    }

    fn loudness_plan(&self, request: &LoudnessRequest) -> Result<Plan, LibraryError> {
        let mut seen = HashSet::new();
        let groups: Vec<(bool, Vec<TrackId>)> = request
            .groups
            .iter()
            .map(|g| {
                let ids = g.ids.iter().copied().filter(|id| seen.insert(*id));
                (g.album, ids.collect())
            })
            .collect();
        let mut budget = MAX_TRACKS;
        let groups: Vec<(bool, Vec<TrackId>)> = groups
            .into_iter()
            .map(|(album, mut ids)| {
                ids.truncate(budget);
                budget -= ids.len();
                (album, ids)
            })
            .collect();
        let all: Vec<TrackId> = groups.iter().flat_map(|(_, ids)| ids).copied().collect();
        let mut known = self.index().loudness_known(&all)?;

        let mut plan = Plan::default();
        for (album, ids) in groups {
            let mut tracks = Vec::new();
            for id in ids {
                match known.remove(&id) {
                    None => plan.left.push(id, "", Unmeasured::Gone),
                    Some(t) if !t.present => plan.left.push(id, &t.path, Unmeasured::Gone),
                    Some(t) if !audio::reads(&t.format) => {
                        plan.left.push(id, &t.path, Unmeasured::Unsupported);
                    }
                    Some(t) => tracks.push(t),
                }
            }
            if tracks.is_empty() {
                continue;
            }
            if !request.redo && tracks.iter().all(|t| t.gains.complete(album)) {
                plan.done += tracks.len();
                continue;
            }
            plan.groups.push(Planned { album, tracks });
        }
        Ok(plan)
    }

    /// Measures the tracks on several threads, and writes each group as soon
    /// as all its tracks are measured.
    fn measure_and_write(
        &self,
        groups: &[Planned],
        change: i64,
        report: &mut LoudnessReport,
        mut progress: impl FnMut(LoudnessProgress),
    ) -> Result<(), LibraryError> {
        let work: Vec<(usize, usize)> = groups
            .iter()
            .enumerate()
            .flat_map(|(g, group)| (0..group.tracks.len()).map(move |t| (g, t)))
            .collect();
        let total = work.len();
        let next = AtomicUsize::new(0);
        let stop = || self.files().cancelled();
        let (sender, receiver) = mpsc::channel();
        std::thread::scope(|scope| {
            for _ in 0..threads(total) {
                let sender = sender.clone();
                let (work, next, stop) = (&work, &next, &stop);
                scope.spawn(move || {
                    while let Some(&(g, t)) = work.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let Some(measured) = measure(Path::new(&groups[g].tracks[t].path), stop)
                        else {
                            break;
                        };
                        if sender.send((g, t, measured)).is_err() {
                            break;
                        }
                    }
                });
            }
            drop(sender);

            let mut slots: Vec<Vec<Option<Result<Measured, Unmeasured>>>> = groups
                .iter()
                .map(|g| g.tracks.iter().map(|_| None).collect())
                .collect();
            let mut waiting: Vec<usize> = groups.iter().map(|g| g.tracks.len()).collect();
            let mut done = 0;
            let mut sent = Instant::now();
            progress(LoudnessProgress { done, total });
            for (g, t, measured) in receiver {
                slots[g][t] = Some(measured);
                waiting[g] -= 1;
                done += 1;
                if waiting[g] == 0 && !stop() {
                    let results = std::mem::take(&mut slots[g]);
                    self.write_group(&groups[g], results, change, report)?;
                }
                if sent.elapsed() >= PROGRESS_EVERY {
                    progress(LoudnessProgress { done, total });
                    sent = Instant::now();
                }
            }
            progress(LoudnessProgress { done, total });
            Ok(())
        })
    }

    /// Writes the gains of a group measured whole.
    fn write_group(
        &self,
        group: &Planned,
        results: Vec<Option<Result<Measured, Unmeasured>>>,
        change: i64,
        report: &mut LoudnessReport,
    ) -> Result<(), LibraryError> {
        let mut measured = Vec::new();
        for (track, result) in group.tracks.iter().zip(results) {
            match result {
                Some(Ok(m)) => measured.push((track, m)),
                Some(Err(why)) => report.left.push(track.id, &track.path, why),
                None => {}
            }
        }
        let album = if group.album {
            album_texts(measured.iter().map(|(_, m)| m))
        } else {
            None
        };
        for (track, m) in &measured {
            let gain = ReplayGain {
                track: (gain_text(m.loudness), peak_text(m.peak)),
                album: album.clone(),
            };
            match tag_write::write(Path::new(&track.path), track.stamp, &gain) {
                Ok(None) => report.unchanged += 1,
                Ok(Some(written)) => {
                    self.index().record_tag_edit(change, track.id, &written)?;
                    report.written += 1;
                }
                Err(refusal) => {
                    report
                        .left
                        .push(track.id, &track.path, Unmeasured::Refused { refusal });
                }
            }
        }
        Ok(())
    }
}

/// Half the processor's threads, at least one, at most `MAX_THREADS`, and
/// never more than the files.
fn threads(files: usize) -> usize {
    let half = std::thread::available_parallelism().map_or(1, |n| n.get() / 2);
    half.clamp(1, MAX_THREADS).min(files.max(1))
}

/// A track measured: its meter (kept for the album's loudness), its
/// loudness in LUFS, and its highest sample (1.0 is full scale).
pub(super) struct Measured {
    meter: EbuR128,
    pub(super) loudness: f64,
    pub(super) peak: f64,
}

/// Measures the file at `path`; `None` when `stop` said to stop.
pub(super) fn measure(
    path: &Path,
    stop: &dyn Fn() -> bool,
) -> Option<Result<Measured, Unmeasured>> {
    let io = paths::for_io(path);
    // Asked before the file is opened: reading it would download it.
    let Ok(metadata) = fs::metadata(&io) else {
        return Some(Err(Unmeasured::Gone));
    };
    if paths::is_online_only(&metadata) {
        return Some(Err(Unmeasured::OnlineOnly));
    }
    let Ok(file) = fs::File::open(&io) else {
        return Some(Err(Unmeasured::Gone));
    };
    let hint = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    // A panic of the decoder is a file left, not Kanade down.
    catch_unwind(AssertUnwindSafe(|| {
        let mut builder = Decoder::builder()
            .with_data(BufReader::new(file))
            .with_byte_len(metadata.len())
            .with_seekable(false);
        if let Some(hint) = &hint {
            builder = builder.with_hint(hint);
        }
        match builder.build() {
            Ok(decoder) => loudness_of(decoder, stop),
            Err(_) => Some(Err(Unmeasured::Undecodable)),
        }
    }))
    .unwrap_or(Some(Err(Unmeasured::Undecodable)))
}

/// The loudness and peak of the sound `source` gives.
pub(super) fn loudness_of(
    source: impl Source<Item = f32>,
    stop: &dyn Fn() -> bool,
) -> Option<Result<Measured, Unmeasured>> {
    let channels = u32::from(source.channels().get());
    let width = usize::from(source.channels().get());
    let Ok(mut meter) = EbuR128::new(
        channels,
        source.sample_rate().get(),
        Mode::I | Mode::SAMPLE_PEAK,
    ) else {
        return Some(Err(Unmeasured::Undecodable));
    };
    let mut frames = Vec::with_capacity(FRAMES_AT_ONCE * width);
    for sample in source {
        frames.push(sample);
        if frames.len() == frames.capacity() {
            if stop() {
                return None;
            }
            if meter.add_frames_f32(&frames).is_err() {
                return Some(Err(Unmeasured::Undecodable));
            }
            frames.clear();
        }
    }
    // A last frame cut short is left out.
    let whole = frames.len() - frames.len() % width;
    if meter.add_frames_f32(&frames[..whole]).is_err() {
        return Some(Err(Unmeasured::Undecodable));
    }
    let loudness = meter.loudness_global().unwrap_or(f64::NEG_INFINITY);
    if !loudness.is_finite() {
        return Some(Err(Unmeasured::Silent));
    }
    let peak = (0..channels)
        .filter_map(|c| meter.sample_peak(c).ok())
        .fold(0.0, f64::max);
    Some(Ok(Measured {
        meter,
        loudness,
        peak,
    }))
}

/// The album's gain and peak, from its tracks measured; none when none
/// could be.
fn album_texts<'a>(tracks: impl Iterator<Item = &'a Measured> + Clone) -> Option<(String, String)> {
    let loudness = EbuR128::loudness_global_multiple(tracks.clone().map(|m| &m.meter)).ok()?;
    if !loudness.is_finite() {
        return None;
    }
    let peak = tracks.map(|m| m.peak).fold(0.0, f64::max);
    Some((gain_text(loudness), peak_text(peak)))
}

/// The gain to `REFERENCE_LUFS`, as ReplayGain writes it: « -6.20 dB ».
pub(super) fn gain_text(loudness: f64) -> String {
    let gain = REFERENCE_LUFS - loudness;
    // Not « -0.00 dB ».
    let gain = if gain.abs() < 0.005 { 0.0 } else { gain };
    format!("{gain:.2} dB")
}

/// A peak as ReplayGain writes it: « 0.988525 ».
pub(super) fn peak_text(peak: f64) -> String {
    format!("{peak:.6}")
}

/// The gains written into a file: the track's, and the album's for a track
/// of an album.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ReplayGain {
    pub(super) track: (String, String),
    pub(super) album: Option<(String, String)>,
}

impl Change for ReplayGain {
    fn values(&self, current: &Tag) -> Result<Values, Refusal> {
        let mut values = Values::default();
        values
            .0
            .insert(Key::ReplayGainTrackGain, vec![self.track.0.clone()]);
        values
            .0
            .insert(Key::ReplayGainTrackPeak, vec![self.track.1.clone()]);
        if let Some((gain, peak)) = &self.album {
            values
                .0
                .insert(Key::ReplayGainAlbumGain, vec![gain.clone()]);
            values
                .0
                .insert(Key::ReplayGainAlbumPeak, vec![peak.clone()]);
        }
        Ok(values.differing(current))
    }
}

fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests;
