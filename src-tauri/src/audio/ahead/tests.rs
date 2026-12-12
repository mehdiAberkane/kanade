use std::time::Instant;

use super::*;

const RATE: u32 = 8000;

/// A sound whose samples are their own number (1, 2, 3…): what is heard,
/// and in which order, shows.
struct Numbers {
    /// The number of the last sample given.
    at: u16,
    end: u16,
    /// Stops before the sample after this one, says so, and goes on once
    /// let through: a disk that does not answer.
    stall: Option<(u16, Sender<()>, Receiver<()>)>,
    panic_at: Option<u16>,
    /// Seeks refused before one is done.
    refused_seeks: u8,
    /// The next seek stops, says so, and is done once let through: a disk
    /// asleep.
    seek_stall: Option<(Sender<()>, Receiver<()>)>,
    /// After this sample: two channels, at twice the rate.
    widen_after: Option<u16>,
    /// How far the decoder read.
    read: Arc<AtomicUsize>,
    /// Dropped with the source, once its thread is over.
    alive: Arc<()>,
}

fn numbers(end: u16) -> Numbers {
    Numbers {
        at: 0,
        end,
        stall: None,
        panic_at: None,
        refused_seeks: 0,
        seek_stall: None,
        widen_after: None,
        read: Arc::default(),
        alive: Arc::default(),
    }
}

impl Iterator for Numbers {
    type Item = Sample;

    fn next(&mut self) -> Option<Sample> {
        if self.at >= self.end {
            return None;
        }
        if self.stall.as_ref().is_some_and(|(at, ..)| *at == self.at) {
            let (_, reached, go) = self.stall.take().unwrap();
            reached.send(()).unwrap();
            go.recv().unwrap();
        }
        assert_ne!(self.panic_at, Some(self.at), "a hostile file");
        self.at += 1;
        self.read.store(usize::from(self.at), Ordering::SeqCst);
        Some(f32::from(self.at))
    }
}

impl Numbers {
    fn wide(&self) -> bool {
        self.widen_after.is_some_and(|after| self.at > after)
    }
}

impl Source for Numbers {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        ChannelCount::new(if self.wide() { 2 } else { 1 }).unwrap()
    }

    fn sample_rate(&self) -> SampleRate {
        SampleRate::new(if self.wide() { 2 * RATE } else { RATE }).unwrap()
    }

    fn total_duration(&self) -> Option<Duration> {
        Some(Duration::from_millis(
            u64::from(self.end) * 1000 / u64::from(RATE),
        ))
    }

    fn try_seek(&mut self, to: Duration) -> Result<(), SeekError> {
        if let Some((reached, go)) = self.seek_stall.take() {
            reached.send(()).unwrap();
            go.recv().unwrap();
        }
        if self.refused_seeks > 0 {
            self.refused_seeks -= 1;
            return Err(SeekError::NotSupported {
                underlying_source: "Numbers",
            });
        }
        self.at = u16::try_from(to.as_millis() * u128::from(RATE) / 1000).unwrap();
        Ok(())
    }
}

/// The next `count` samples.
fn heard(ahead: &mut Ahead, count: usize) -> Vec<Sample> {
    (0..count).map(|_| ahead.next().unwrap()).collect()
}

/// `count` numbers from `first`.
fn counting(first: u16, count: u16) -> Vec<Sample> {
    (first..first + count).map(f32::from).collect()
}

fn wait_until(what: &str, done: impl Fn() -> bool) {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < Duration::from_secs(10), "{what}");
        thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn gives_every_sample_in_order_then_ends() {
    let mut ahead = Ahead::patient(numbers(10_000)).unwrap();
    assert_eq!(ahead.total_duration(), Some(Duration::from_millis(1250)));
    assert_eq!(ahead.channels().get(), 1);
    assert_eq!(ahead.sample_rate().get(), RATE);
    assert_eq!(ahead.current_span_len(), Some(PIECE));
    let all: Vec<Sample> = ahead.by_ref().collect();
    assert_eq!(all, counting(1, 10_000));
    assert_eq!(ahead.next(), None);
    assert_eq!(ahead.current_span_len(), Some(0));
}

#[test]
fn the_sound_decoded_ahead_plays_while_the_disk_does_not_answer() {
    let (reached, stuck) = mpsc::channel();
    let (go, gate) = mpsc::channel();
    let source = Numbers {
        stall: Some((2 * 4096, reached, gate)),
        ..numbers(12_000)
    };
    let mut ahead = Ahead::patient(source).unwrap();
    // The decoder is stuck on the disk, two pieces read.
    stuck.recv().unwrap();
    assert_eq!(heard(&mut ahead, 2 * 4096), counting(1, 2 * 4096));
    assert_eq!(ahead.late, 0);
    ahead.patience = PATIENCE;

    // Then the sound card waits for it a moment, and takes silence rather
    // than stopping.
    let start = Instant::now();
    assert_eq!(heard(&mut ahead, 1), [0.0]);
    assert!(start.elapsed() >= PATIENCE);
    let start = Instant::now();
    assert_eq!(heard(&mut ahead, 500), [0.0; 500]);
    assert!(start.elapsed() < PATIENCE, "{:?}", start.elapsed());
    assert_eq!(ahead.late, 1);

    // The disk answers: the sound goes on where it stopped, none lost.
    go.send(()).unwrap();
    let rest: Vec<Sample> = ahead.by_ref().filter(|sample| *sample != 0.0).collect();
    assert_eq!(rest, counting(2 * 4096 + 1, 12_000 - 2 * 4096));
}

#[test]
fn keeps_a_few_seconds_ahead_and_no_more() {
    let source = numbers(60_000);
    let read = Arc::clone(&source.read);
    let mut ahead = Ahead::patient(source).unwrap();
    let limit = 3 * usize::try_from(RATE).unwrap();
    wait_until("decoded ahead", || ahead.queued() >= limit);
    thread::sleep(RESTING * 5);
    let decoded = read.load(Ordering::SeqCst);
    // At most a piece past the limit, beside the piece being heard.
    assert!(decoded <= limit + 2 * PIECE, "{decoded}");
    assert_eq!(decoded, PIECE + ahead.queued());

    // Heard, the sound is decoded again.
    heard(&mut ahead, 2 * PIECE);
    wait_until("decoding again", || read.load(Ordering::SeqCst) > decoded);
}

#[test]
fn a_seek_drops_what_was_decoded_before_it() {
    let source = numbers(60_000);
    let read = Arc::clone(&source.read);
    let mut ahead = Ahead::patient(source).unwrap();
    assert_eq!(heard(&mut ahead, 10), counting(1, 10));
    ahead.try_seek(Duration::from_secs(2)).unwrap();
    assert_eq!(heard(&mut ahead, 10), counting(16_001, 10));

    // Asked while the decoder rests, far enough ahead.
    wait_until("resting", || {
        read.load(Ordering::SeqCst) >= 16_000 + 3 * 8000
    });
    ahead.try_seek(Duration::from_secs(1)).unwrap();
    assert_eq!(heard(&mut ahead, 10), counting(8001, 10));
    // What was dropped no longer counts: the decoder goes as far ahead again.
    let limit = 3 * usize::try_from(RATE).unwrap();
    wait_until("decoded ahead", || ahead.queued() >= limit);
    thread::sleep(RESTING * 5);
    assert_eq!(ahead.queued() + PIECE, read.load(Ordering::SeqCst) - 8000);
}

/// A seek the decoder does not answer (a disk asleep) is waited for a
/// moment only: rodio waits for it on the sound card's thread, and the
/// engine, every command with it, waits for rodio (KAN-87). Silence plays
/// until the decoder answers, then the sound from where it was asked.
#[test]
fn a_seek_the_decoder_does_not_answer_is_waited_for_a_moment_only() {
    let (reached, stuck) = mpsc::channel();
    let (go, gate) = mpsc::channel();
    let source = Numbers {
        seek_stall: Some((reached, gate)),
        ..numbers(60_000)
    };
    let mut ahead = Ahead::patient(source).unwrap();
    assert_eq!(heard(&mut ahead, 10), counting(1, 10));
    ahead.patience = PATIENCE;
    let start = Instant::now();
    ahead.try_seek(Duration::from_secs(2)).unwrap();
    let waited = start.elapsed();
    assert!(waited >= PATIENCE && waited < 4 * PATIENCE, "{waited:?}");
    stuck.recv().unwrap();
    // Silence at once, nothing of before the seek.
    let start = Instant::now();
    assert_eq!(heard(&mut ahead, 500), [0.0; 500]);
    assert!(start.elapsed() < PATIENCE, "{:?}", start.elapsed());
    assert_eq!(ahead.late, 0);
    // Asked again before the decoder answered: the last one is heard.
    ahead.try_seek(Duration::from_secs(3)).unwrap();
    go.send(()).unwrap();
    let first = ahead.by_ref().find(|sample| *sample != 0.0);
    assert_eq!(first, Some(24_001.0));
    assert_eq!(heard(&mut ahead, 9), counting(24_002, 9));
}

/// Late, a seek that fails loses no sound either: the sound from before it
/// plays on where it was, after the silence.
#[test]
fn a_late_seek_that_fails_plays_on_from_before_it() {
    let (reached, stuck) = mpsc::channel();
    let (go, gate) = mpsc::channel();
    let source = Numbers {
        seek_stall: Some((reached, gate)),
        refused_seeks: 1,
        ..numbers(30_000)
    };
    let read = Arc::clone(&source.read);
    let mut ahead = Ahead::patient(source).unwrap();
    assert_eq!(heard(&mut ahead, 10), counting(1, 10));
    wait_until("decoded ahead", || read.load(Ordering::SeqCst) >= 2 * PIECE);
    ahead.patience = PATIENCE;
    ahead.try_seek(Duration::from_secs(2)).unwrap();
    stuck.recv().unwrap();
    assert_eq!(heard(&mut ahead, 10), [0.0; 10]);
    go.send(()).unwrap();
    let rest: Vec<Sample> = ahead.by_ref().filter(|sample| *sample != 0.0).collect();
    assert_eq!(rest, counting(11, 30_000 - 10));
}

#[test]
fn a_seek_back_once_all_is_decoded() {
    let mut ahead = Ahead::patient(numbers(3000)).unwrap();
    assert_eq!(ahead.by_ref().count(), 3000);
    assert_eq!(ahead.current_span_len(), Some(0));
    ahead.try_seek(Duration::ZERO).unwrap();
    assert_eq!(ahead.current_span_len(), Some(3000));
    assert_eq!(ahead.by_ref().collect::<Vec<_>>(), counting(1, 3000));
}

#[test]
fn a_seek_that_fails_loses_no_sound() {
    let source = Numbers {
        refused_seeks: 2,
        ..numbers(30_000)
    };
    let read = Arc::clone(&source.read);
    let mut ahead = Ahead::patient(source).unwrap();
    assert_eq!(heard(&mut ahead, 10), counting(1, 10));
    wait_until("decoded ahead", || read.load(Ordering::SeqCst) >= 3 * PIECE);
    assert!(ahead.try_seek(Duration::from_secs(2)).is_err());
    assert!(ahead.try_seek(Duration::from_secs(2)).is_err());
    assert_eq!(heard(&mut ahead, PIECE), counting(11, 4096));

    // The pieces kept are dropped by a seek done.
    ahead.try_seek(Duration::from_secs(3)).unwrap();
    assert!(ahead.kept.is_empty());
    assert_eq!(heard(&mut ahead, 10), counting(24_001, 10));
}

#[test]
fn new_channels_or_a_new_rate_start_a_new_piece() {
    let source = Numbers {
        widen_after: Some(1000),
        ..numbers(3000)
    };
    let mut ahead = Ahead::patient(source).unwrap();
    assert_eq!(heard(&mut ahead, 1000), counting(1, 1000));
    assert_eq!(ahead.current_span_len(), Some(1000));
    assert_eq!(
        (ahead.channels().get(), ahead.sample_rate().get()),
        (1, RATE)
    );
    assert_eq!(heard(&mut ahead, 1), [1001.0]);
    assert_eq!(ahead.current_span_len(), Some(2000));
    assert_eq!(
        (ahead.channels().get(), ahead.sample_rate().get()),
        (2, 2 * RATE)
    );
    assert_eq!(ahead.count(), 1999);
}

#[test]
fn a_decoder_that_panics_ends_the_track_there() {
    let source = Numbers {
        panic_at: Some(10_000),
        ..numbers(20_000)
    };
    let mut ahead = Ahead::patient(source).unwrap();
    assert_eq!(ahead.by_ref().collect::<Vec<_>>(), counting(1, 2 * 4096));
    assert!(ahead.try_seek(Duration::ZERO).is_err());
}

#[test]
fn a_seek_is_refused_once_the_decoder_is_gone() {
    let source = Numbers {
        panic_at: Some(5000),
        ..numbers(20_000)
    };
    let alive = Arc::clone(&source.alive);
    let mut ahead = Ahead::patient(source).unwrap();
    wait_until("decoder gone", || Arc::strong_count(&alive) == 1);
    assert!(ahead.try_seek(Duration::ZERO).is_err());
    // What it decoded before is still heard.
    assert_eq!(ahead.by_ref().count(), 4096);
}

#[test]
fn its_thread_ends_with_it() {
    // Decoding ahead, then resting at the end of its sound.
    for end in [60_000, 100] {
        let source = numbers(end);
        let alive = Arc::clone(&source.alive);
        let read = Arc::clone(&source.read);
        let ahead = Ahead::patient(source).unwrap();
        wait_until("decoded", || {
            read.load(Ordering::SeqCst) >= usize::from(end).min(PIECE)
        });
        drop(ahead);
        wait_until("thread over", || Arc::strong_count(&alive) == 1);
    }
}

#[test]
fn a_decoder_that_stays_silent_starts_with_silence() {
    let (reached, stuck) = mpsc::channel();
    let (go, gate) = mpsc::channel();
    let source = Numbers {
        stall: Some((0, reached, gate)),
        ..numbers(100)
    };
    let start = Instant::now();
    let mut ahead = Ahead::new(source).unwrap();
    assert!(start.elapsed() >= PATIENCE);
    stuck.recv().unwrap();
    assert_eq!(heard(&mut ahead, 10), [0.0; 10]);
    // Silence while starving does not count as a new wait.
    assert_eq!(ahead.late, 0);
    go.send(()).unwrap();
    let rest: Vec<Sample> = ahead.filter(|sample| *sample != 0.0).collect();
    assert_eq!(rest, counting(1, 100));
}

/// KAN-120: the tests that read the sound are not at the mercy of a busy
/// machine, whose decoding thread starts later than `PATIENCE`.
#[test]
fn a_patient_one_waits_for_its_sound_however_late() {
    let (reached, stuck) = mpsc::channel();
    let (go, gate) = mpsc::channel();
    let source = Numbers {
        stall: Some((0, reached, gate)),
        ..numbers(100)
    };
    let disk = thread::spawn(move || {
        stuck.recv().unwrap();
        thread::sleep(PATIENCE * 3 / 2);
        go.send(()).unwrap();
    });
    let ahead = Ahead::patient(source).unwrap();
    assert_eq!(ahead.collect::<Vec<_>>(), counting(1, 100));
    disk.join().unwrap();
}
