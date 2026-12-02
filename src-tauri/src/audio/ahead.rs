//! The sound decoded ahead (KAN-65). rodio pulls a track's samples on the
//! sound card's thread, which keeps about 50 ms of sound in hand: one read
//! from a busy disk there (a scan, an analysis of the volume, the
//! fingerprints), or one slow packet, and the sound stops for a moment.
//! Here a thread of the track's own reads and decodes it up to `AHEAD`
//! before it is heard, and the sound card only takes what is ready.

use std::collections::VecDeque;
use std::io;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::thread;
use std::time::Duration;

use rodio::source::SeekError;
use rodio::{ChannelCount, Sample, SampleRate, Source};

/// How much sound is decoded before it is heard: a disk that stops for
/// less than this is not heard. Below the engine's `PRELOAD`, so that the
/// next track is all in hand when it starts.
const AHEAD: Duration = Duration::from_secs(3);
/// How long the sound card waits for sound that is late, before it takes
/// silence until the sound is back: it goes on, and a pause or the volume
/// are still heard while a disk does not answer.
const PATIENCE: Duration = Duration::from_millis(500);
/// How often a decoder far enough ahead looks again.
const RESTING: Duration = Duration::from_millis(20);
/// Samples decoded at a time, about 50 ms of a CD.
const PIECE: usize = 4096;

/// Samples that share their channels and rate.
struct Chunk {
    samples: Vec<Sample>,
    channels: ChannelCount,
    rate: SampleRate,
}

/// What the decoding thread sends, in order.
enum Piece {
    Chunk(Chunk),
    /// No more sound, until a seek.
    End,
    /// A seek done: what came before is from before it.
    Seeked(Result<(), SeekError>),
}

/// A track decoded ahead, as the sound card takes it.
pub struct Ahead {
    pieces: Receiver<Piece>,
    seeks: Sender<Duration>,
    /// Pieces that came during a seek that failed: still to be heard.
    kept: VecDeque<Piece>,
    chunk: Vec<Sample>,
    at: usize,
    channels: ChannelCount,
    rate: SampleRate,
    total: Option<Duration>,
    /// Samples of silence still due, while the sound is late.
    silence: usize,
    /// The sound was late longer than `PATIENCE`: silence until it is back.
    starving: bool,
    ended: bool,
    /// Samples decoded and not taken yet: the decoder rests past its limit.
    queued: Arc<AtomicUsize>,
    /// Times the sound card had to wait for the sound: never, while the
    /// decoder keeps ahead.
    late: u64,
}

impl Ahead {
    /// Starts decoding `source` on a thread of its own, and waits a moment
    /// for its first sound: the track starts with sound in hand.
    pub fn new<S>(source: S) -> io::Result<Self>
    where
        S: Source + Send + 'static,
    {
        let channels = source.channels();
        let rate = source.sample_rate();
        let total = source.total_duration();
        let limit = samples_in(AHEAD, channels, rate);
        let (sent, pieces) = mpsc::channel();
        let (seeks, asked) = mpsc::channel();
        let queued = Arc::new(AtomicUsize::new(0));
        let counted = Arc::clone(&queued);
        thread::Builder::new()
            .name("kanade-decode".into())
            .spawn(move || {
                let mut decoder = Decoding {
                    reader: Reader {
                        source,
                        carried: None,
                    },
                    sent,
                    asked,
                    queued: counted,
                    limit,
                };
                // A hostile file must not take Kanade down: a panic of the
                // decoder ends the track there.
                let _ = catch_unwind(AssertUnwindSafe(|| decoder.run()));
            })?;
        let mut ahead = Self {
            pieces,
            seeks,
            kept: VecDeque::new(),
            chunk: Vec::new(),
            at: 0,
            channels,
            rate,
            total,
            silence: 0,
            starving: false,
            ended: false,
            queued,
            late: 0,
        };
        ahead.wait_for_sound();
        Ok(ahead)
    }

    /// Waits a moment for the next piece, at the start or after a seek.
    fn wait_for_sound(&mut self) {
        match self.pieces.recv_timeout(PATIENCE) {
            Ok(piece) => self.take(piece),
            Err(RecvTimeoutError::Timeout) => self.starving = true,
            Err(RecvTimeoutError::Disconnected) => self.ended = true,
        }
    }

    fn take(&mut self, piece: Piece) {
        self.starving = false;
        match piece {
            Piece::Chunk(chunk) => {
                self.queued.fetch_sub(chunk.samples.len(), Ordering::AcqRel);
                self.channels = chunk.channels;
                self.rate = chunk.rate;
                self.chunk = chunk.samples;
                self.at = 0;
            }
            // A seek's answer is waited for by the seek itself.
            other => self.ended = matches!(other, Piece::End),
        }
    }

    /// The next piece: one kept from a failed seek, else the decoder's. When
    /// it is late, the sound card waits for it a moment, then takes silence.
    fn next_piece(&mut self) -> Option<Piece> {
        if let Some(piece) = self.kept.pop_front() {
            return Some(piece);
        }
        match self.pieces.try_recv() {
            Ok(piece) => return Some(piece),
            Err(TryRecvError::Disconnected) => return Some(Piece::End),
            Err(TryRecvError::Empty) if self.starving => return None,
            Err(TryRecvError::Empty) => {}
        }
        self.late += 1;
        match self.pieces.recv_timeout(PATIENCE) {
            Ok(piece) => Some(piece),
            Err(RecvTimeoutError::Disconnected) => Some(Piece::End),
            Err(RecvTimeoutError::Timeout) => {
                self.starving = true;
                None
            }
        }
    }

    /// Samples decoded and not heard yet, but the current piece's.
    #[cfg(test)]
    fn queued(&self) -> usize {
        self.queued.load(Ordering::Acquire)
    }
}

fn stopped() -> SeekError {
    SeekError::Other(Arc::new(io::Error::other("the decoding stopped")))
}

impl Iterator for Ahead {
    type Item = Sample;

    fn next(&mut self) -> Option<Sample> {
        loop {
            if let Some(&sample) = self.chunk.get(self.at) {
                self.at += 1;
                return Some(sample);
            }
            if self.silence > 0 {
                self.silence -= 1;
                return Some(0.0);
            }
            if self.ended {
                return None;
            }
            match self.next_piece() {
                Some(piece) => self.take(piece),
                // A frame of silence, all its channels.
                None => self.silence = usize::from(self.channels.get()),
            }
        }
    }
}

impl Source for Ahead {
    /// The length of the current piece, as rodio's decoder gives its packet's.
    fn current_span_len(&self) -> Option<usize> {
        let over = self.ended && self.at >= self.chunk.len() && self.silence == 0;
        Some(if over { 0 } else { self.chunk.len() })
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.rate
    }

    fn total_duration(&self) -> Option<Duration> {
        self.total
    }

    /// Done by the decoder, on its thread: what it decoded before is dropped,
    /// unless the seek fails.
    fn try_seek(&mut self, to: Duration) -> Result<(), SeekError> {
        if self.seeks.send(to).is_err() {
            return Err(stopped());
        }
        let mut before = Vec::new();
        let done = loop {
            match self.pieces.recv() {
                Ok(Piece::Seeked(done)) => break done,
                Ok(piece) => before.push(piece),
                Err(_) => break Err(stopped()),
            }
        };
        if let Err(error) = done {
            self.kept.extend(before);
            return Err(error);
        }
        for piece in self.kept.drain(..).chain(before) {
            if let Piece::Chunk(chunk) = piece {
                self.queued.fetch_sub(chunk.samples.len(), Ordering::AcqRel);
            }
        }
        self.chunk.clear();
        self.at = 0;
        self.silence = 0;
        self.ended = false;
        self.wait_for_sound();
        Ok(())
    }
}

/// The samples of `duration` of sound.
fn samples_in(duration: Duration, channels: ChannelCount, rate: SampleRate) -> usize {
    let samples = u64::from(rate.get()) * u64::from(channels.get()) * duration.as_secs();
    usize::try_from(samples).unwrap_or(usize::MAX)
}

/// The source read in chunks whose samples share their channels and rate.
struct Reader<S> {
    source: S,
    /// The first sample of a new rate or new channels, read with the end of
    /// the chunk before.
    carried: Option<Sample>,
}

impl<S: Source> Reader<S> {
    /// The next chunk, at most `PIECE` samples. None at the end.
    fn chunk(&mut self) -> Option<Chunk> {
        let first = self.carried.take().or_else(|| self.source.next())?;
        // A decoder says the channels and rate of the sample it gave last.
        let channels = self.source.channels();
        let rate = self.source.sample_rate();
        let frame = usize::from(channels.get());
        let size = (PIECE / frame).max(1) * frame;
        let mut samples = Vec::with_capacity(size);
        samples.push(first);
        while samples.len() < size {
            let Some(sample) = self.source.next() else {
                break;
            };
            if self.source.channels() != channels || self.source.sample_rate() != rate {
                self.carried = Some(sample);
                break;
            }
            samples.push(sample);
        }
        Some(Chunk {
            samples,
            channels,
            rate,
        })
    }

    fn seek(&mut self, to: Duration) -> Result<(), SeekError> {
        self.source.try_seek(to)?;
        self.carried = None;
        Ok(())
    }
}

/// The decoding thread: the source read up to `limit` samples ahead of the
/// sound card, a seek done as soon as it is asked. It ends with the track
/// (its `Ahead` dropped).
struct Decoding<S> {
    reader: Reader<S>,
    sent: Sender<Piece>,
    asked: Receiver<Duration>,
    queued: Arc<AtomicUsize>,
    limit: usize,
}

impl<S: Source> Decoding<S> {
    fn run(&mut self) {
        let mut ended = false;
        loop {
            let asked = if ended {
                // Nothing more to read, but a seek back.
                match self.asked.recv() {
                    Ok(to) => Some(to),
                    Err(_) => return,
                }
            } else if self.queued.load(Ordering::Acquire) >= self.limit {
                match self.asked.recv_timeout(RESTING) {
                    Ok(to) => Some(to),
                    Err(RecvTimeoutError::Timeout) => continue,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            } else {
                match self.asked.try_recv() {
                    Ok(to) => Some(to),
                    Err(TryRecvError::Empty) => None,
                    Err(TryRecvError::Disconnected) => return,
                }
            };
            let piece = if let Some(to) = asked {
                let done = self.reader.seek(to);
                ended &= done.is_err();
                Piece::Seeked(done)
            } else if let Some(chunk) = self.reader.chunk() {
                self.queued.fetch_add(chunk.samples.len(), Ordering::AcqRel);
                Piece::Chunk(chunk)
            } else {
                ended = true;
                Piece::End
            };
            if self.sent.send(piece).is_err() {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests;
