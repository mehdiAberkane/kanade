//! The sound of an Opus file (KAN-101), which Symphonia does not decode:
//! it takes the packets out of the Ogg file, and libopus decodes them.
//!
//! The decoder's first samples (`pre-skip`) and those past the end the file
//! says are not heard, as RFC 7845 asks; the gain of its header is applied.
//! Mono and stereo only: no music file seen has more.

use std::io;
use std::ops::Range;
use std::sync::Arc;
use std::time::Duration;

use opus::{Channels, Decoder};
use rodio::source::SeekError;
use rodio::{ChannelCount, Sample, SampleRate, Source};
use symphonia::core::codecs::CODEC_TYPE_OPUS;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions};
use symphonia::default::formats::OggReader;

use super::Part;

/// Opus is always decoded at 48 kHz, whatever the sound was made from.
const RATE: u32 = 48_000;
/// The longest packet, 120 ms, in frames (a sample of each channel).
const LONGEST: usize = 5760;
/// What is decoded before the place of a seek, and not heard: 240 ms. The
/// decoder starts from nothing there, and each packet of 20 ms halves how
/// wrong its loudness is. RFC 7845 (4.6) asks for 80 ms at least, after which
/// it was still 10 % off in the tests; here it is 0.03 %.
const PRE_ROLL: u64 = 11_520;

/// What Kanade needs of the header of an Opus stream (`OpusHead`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Head {
    channels: Channels,
    /// Frames decoded first, and not heard.
    pre_skip: u16,
    /// In 1/256 dB.
    gain: i16,
}

impl Head {
    /// None for a header cut short, or a sound of several streams: more
    /// than two channels.
    fn read(bytes: &[u8]) -> Option<Self> {
        let rest = bytes.strip_prefix(b"OpusHead")?;
        let [
            _version,
            count,
            skip_low,
            skip_high,
            _,
            _,
            _,
            _,
            gain_low,
            gain_high,
            family,
            rest @ ..,
        ] = rest
        else {
            return None;
        };
        let (channels, coupled) = match count {
            1 => (Channels::Mono, 0),
            2 => (Channels::Stereo, 1),
            _ => return None,
        };
        // A mapping is written but for the family 0: one stream, and its
        // channels in their order, are the same sound.
        if *family != 0 && !rest.starts_with(&[1, coupled]) {
            return None;
        }
        Some(Self {
            channels,
            pre_skip: u16::from_le_bytes([*skip_low, *skip_high]),
            gain: i16::from_le_bytes([*gain_low, *gain_high]),
        })
    }
}

/// The sound of an Opus file, decoded as it is asked for.
pub struct Opus {
    pages: OggReader,
    /// The stream of the file it plays.
    stream: u32,
    decoder: Decoder,
    channels: ChannelCount,
    /// The first frame decoded from the start of the file.
    first: u64,
    /// The frames heard, among those decoded; to the file's end when it
    /// does not say where its sound ends.
    heard: Range<u64>,
    /// The first frame to be heard from: after a seek, later than `heard`'s.
    from: u64,
    /// The next frame decoded.
    at: u64,
    /// The last packet's sound, and what is to be heard of it.
    packet: Vec<Sample>,
    left: Range<usize>,
}

impl Opus {
    /// The Opus sound of the Ogg file `part`; none when it has none.
    pub fn open(part: Part) -> Option<Self> {
        let file = MediaSourceStream::new(Box::new(part), MediaSourceStreamOptions::default());
        let pages = OggReader::try_new(file, &FormatOptions::default()).ok()?;
        let track = pages
            .tracks()
            .iter()
            .find(|track| track.codec_params.codec == CODEC_TYPE_OPUS)?;
        let params = &track.codec_params;
        let head = Head::read(params.extra_data.as_deref()?)?;
        let first = params.start_ts;
        let pre_skip = u64::from(head.pre_skip);
        // Symphonia counts the frames decoded past the sound's end, as
        // `padding`; in a sound of a single page, it takes them for a delay
        // at its start, which then is not the header's.
        let extra = params
            .padding
            .or(params
                .delay
                .filter(|delay| *delay != u32::from(head.pre_skip)))
            .map_or(0, u64::from);
        let end = params.n_frames.map_or(u64::MAX, |frames| {
            first.saturating_add(frames).saturating_sub(extra)
        });
        let start = first.saturating_add(pre_skip);
        let stream = track.id;
        let mut decoder = Decoder::new(RATE, head.channels).ok()?;
        decoder.set_gain(i32::from(head.gain)).ok()?;
        let channels = ChannelCount::new(head.channels as u16)?;
        Some(Self {
            pages,
            stream,
            decoder,
            channels,
            first,
            heard: start..end.max(start),
            from: start,
            at: first,
            packet: vec![0.0; LONGEST * usize::from(channels.get())],
            left: 0..0,
        })
    }

    /// Decodes the next packet that has something to be heard; false at the
    /// end of the sound.
    fn decode(&mut self) -> bool {
        while self.at < self.heard.end {
            // The end of the file, a damaged one, or another sound chained
            // after this one.
            let Ok(packet) = self.pages.next_packet() else {
                return false;
            };
            if packet.track_id() != self.stream || packet.data.is_empty() {
                continue;
            }
            // Later than expected after a page that is lost, or a packet that
            // says no length.
            let first = self.at.max(packet.ts);
            // A packet that is not decoded leaves its place empty.
            let Ok(frames) = self
                .decoder
                .decode_float(&packet.data, &mut self.packet, false)
            else {
                self.at = first.saturating_add(packet.dur);
                continue;
            };
            self.at = first.saturating_add(frames as u64);
            let within = |frame: u64| {
                let frame = frame.clamp(first, self.at) - first;
                usize::try_from(frame).unwrap_or(frames) * usize::from(self.channels.get())
            };
            self.left = within(self.from)..within(self.heard.end);
            if !self.left.is_empty() {
                return true;
            }
        }
        false
    }
}

impl Iterator for Opus {
    type Item = Sample;

    fn next(&mut self) -> Option<Sample> {
        if self.left.is_empty() && !self.decode() {
            return None;
        }
        self.packet.get(self.left.next()?).copied()
    }
}

impl Source for Opus {
    /// Its channels and its rate never change.
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        const { SampleRate::new(RATE).unwrap() }
    }

    fn total_duration(&self) -> Option<Duration> {
        (self.heard.end < u64::MAX).then(|| {
            let frames = self.heard.end - self.heard.start;
            Duration::from_micros(frames.saturating_mul(1_000_000) / u64::from(RATE))
        })
    }

    fn try_seek(&mut self, to: Duration) -> Result<(), SeekError> {
        let wanted = u64::try_from(to.as_micros() * u128::from(RATE) / 1_000_000)
            .unwrap_or(u64::MAX)
            .saturating_add(self.heard.start)
            .min(self.heard.end);
        let landed = self
            .pages
            .seek(
                SeekMode::Accurate,
                SeekTo::TimeStamp {
                    ts: wanted.saturating_sub(PRE_ROLL).max(self.first),
                    track_id: self.stream,
                },
            )
            .map_err(failed)?;
        self.decoder.reset_state().map_err(failed)?;
        self.at = landed.actual_ts;
        self.from = wanted;
        self.left = 0..0;
        Ok(())
    }
}

fn failed(error: impl std::error::Error + Send + Sync + 'static) -> SeekError {
    SeekError::Other(Arc::new(io::Error::other(error)))
}

impl MediaSource for Part {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.bytes.end - self.bytes.start)
    }
}

#[cfg(test)]
mod tests;
