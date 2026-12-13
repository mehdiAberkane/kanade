//! KAN-92: a track let out in a fade, two tracks blended, the sleep timer
//! and the equalizer, as the engine drives them.

use super::*;

const TWO: Duration = Duration::from_secs(2);

/// The track plays on to `ms`, looked at every 250 ms: as `play_on`, but
/// stopping as soon as another track became current.
fn play_to(e: &mut Engine<Fake, Shelf>, out: &Fake, ms: u64) {
    let playing = current(e);
    while out.position() < Duration::from_millis(ms) && current(e) == playing {
        let at = out.position() + Duration::from_millis(250);
        out.set_position(at);
        e.tick();
    }
}

#[test]
fn a_track_left_for_another_fades_out_instead_of_being_cut() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3]), 0);
    out.at(60_000);
    e.next();
    // « Suivant »: the first fades out as a pause does, the next plays.
    assert_eq!(out.leaving(), [(vec!["1.flac".to_owned()], Faded::LetOut)]);
    assert_eq!(out.queued(), ["2.flac"]);
    assert!(e.playing() && !out.paused());
    // Gone once its fade is over.
    e.tick();
    assert_eq!(out.leaving().len(), 1);
    e.tick();
    assert_eq!(out.leaving(), []);

    // Paused, nothing is heard: the track goes at once.
    e.pause();
    e.next();
    assert_eq!(out.leaving(), []);
    assert_eq!(out.queued(), ["3.flac"]);
    // Stopped: at once too.
    e.resume();
    e.previous();
    assert_eq!(out.leaving().len(), 1);
    e.stop();
    assert_eq!(out.leaving(), []);
}

#[test]
fn two_tracks_blend_over_the_crossfade() {
    let (mut e, out) = blending(Shelf::default());
    assert_eq!(e.state().crossfade, Crossfade::default());
    e.play(ids(&[1, 2, 3]), 0);
    // Far from the end, nothing is ready; 7 s before it (5 s ahead of the
    // 2 s of crossfade), the next track waits in a sink of its own.
    play_to(&mut e, &out, 172_750);
    assert_eq!(out.ready(), []);
    play_to(&mut e, &out, 173_000);
    assert_eq!(out.ready(), [(vec!["2.flac".to_owned()], None)]);
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(current(&e), Some(1));
    // 2 s before the end, the two blend: the next one current.
    play_to(&mut e, &out, 180_000);
    assert_eq!(current(&e), Some(2));
    assert_eq!(e.state().at, Some(1));
    assert_eq!(out.position(), Duration::ZERO);
    assert_eq!(out.queued(), ["2.flac"]);
    assert_eq!(out.faded(), Some(Faded::In(TWO)));
    assert_eq!(
        out.leaving(),
        [(vec!["1.flac".to_owned()], Faded::Out(TWO))]
    );
    assert!(out.ready().is_empty());
    // The track blended out goes once it ended.
    e.tick();
    assert_eq!(out.leaving().len(), 1);
    out.finish_leaving();
    e.tick();
    assert_eq!(out.leaving(), []);
}

#[test]
fn a_blend_counts_the_time_heard_once() {
    let (mut e, out) = blending(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 180_000);
    assert_eq!(current(&e), Some(2));
    play_on(&mut e, &out, 10_000);
    e.tell_listened();
    let heard = e.take_heard();
    // Heard up to the blend, 2 s before its end: what it plays on as it
    // fades out is not counted again, and is no skip.
    let counts: Vec<&Heard> = heard
        .iter()
        .filter(|heard| !matches!(heard, Heard::Listened(_) | Heard::Half(_)))
        .collect();
    assert_eq!(counts, [&Heard::Played(TrackId(1))]);
    let listened: Duration = heard
        .iter()
        .map(|heard| match heard {
            Heard::Listened(played) => *played,
            _ => Duration::ZERO,
        })
        .sum();
    assert_eq!(listened, Duration::from_secs(188));
    // The next one counts as its own playback.
    play_on(&mut e, &out, 20_000);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(2))]);
}

#[test]
fn tracks_of_an_album_in_its_order_stay_gapless() {
    let mut shelf = album_shelf();
    shelf.numbers = [(1, (Some(1), Some(1))), (2, (Some(1), Some(2)))].into();
    let (mut e, out) = blending(shelf);
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 176_000);
    // Added to follow it in the same sink, as before.
    assert_eq!(out.queued(), ["1.flac", "2.flac"]);
    assert_eq!(out.ready(), []);

    // The setting off: they blend.
    let (mut e, out) = blending(album_shelf());
    e.set_crossfade(Crossfade {
        seconds: 4.0,
        albums_gapless: false,
    });
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 171_000);
    assert_eq!(out.ready(), [(vec!["2.flac".to_owned()], None)]);
    play_to(&mut e, &out, 180_000);
    assert_eq!(out.faded(), Some(Faded::In(Duration::from_secs(4))));
}

#[test]
fn a_track_of_unknown_length_or_the_end_of_the_queue_does_not_blend() {
    let shelf = Shelf {
        lengths: [(1, None)].into(),
        ..Shelf::default()
    };
    let (mut e, out) = blending(shelf);
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 179_000);
    assert_eq!(
        (out.ready(), out.queued()),
        (vec![], vec!["1.flac".to_owned()])
    );
    // The last track: nothing to blend with.
    e.next();
    play_to(&mut e, &out, 179_000);
    assert_eq!(out.ready(), []);
    // Paused near the end: nothing blends until it plays again.
    let (mut e, out) = blending(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 175_000);
    e.pause();
    out.at(179_000);
    e.tick();
    assert_eq!(current(&e), Some(1));
}

#[test]
fn the_track_ready_follows_the_queue_and_the_settings() {
    let (mut e, out) = blending(Shelf::default());
    e.play(ids(&[1, 2, 3]), 0);
    play_to(&mut e, &out, 175_000);
    assert_eq!(out.ready().len(), 1);
    // Another track to come next: the one ready goes, the other is made
    // ready instead.
    e.enqueue(&ids(&[5]), true);
    assert_eq!(out.ready(), []);
    e.tick();
    assert_eq!(out.ready(), [(vec!["5.flac".to_owned()], None)]);
    // A seek, « Arrêt après ce morceau » or the crossfade changed: ready
    // again only when it should.
    e.seek(Duration::from_secs(175));
    assert_eq!(out.ready(), []);
    e.tick();
    assert_eq!(out.ready().len(), 1);
    e.set_crossfade(Crossfade {
        seconds: 0.0,
        albums_gapless: true,
    });
    assert_eq!(out.ready(), []);
    // Without a crossfade, added to follow gapless.
    e.tick();
    assert_eq!(out.ready(), []);
    assert_eq!(out.queued(), ["1.flac", "5.flac"]);
}

#[test]
fn a_pause_in_a_blend_fades_out_the_track_leaving_too() {
    let (mut e, out) = blending(Shelf::default());
    e.set_crossfade(Crossfade {
        seconds: 12.0,
        albums_gapless: true,
    });
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 180_000);
    assert_eq!(out.leaving().len(), 1);
    e.pause();
    // Its blend would last 12 s: paused, it goes with a pause's fade.
    e.tick();
    e.tick();
    assert_eq!(out.leaving(), []);
    // The volume reaches the sinks.
    e.resume();
    e.set_volume(0.5);
    assert_eq!(out.volume(), 0.5);
}

#[test]
fn the_output_lost_in_a_blend_drops_every_sink() {
    let (mut e, out) = blending(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_to(&mut e, &out, 180_000);
    assert_eq!(out.leaving().len(), 1);
    out.sound().change = Some(Change::Gone);
    assert!(e.tick());
    assert_eq!((out.leaving(), out.ready()), (vec![], vec![]));
    assert!(!e.playing());
}

#[test]
fn the_crossfade_and_the_equalizer_are_kept() {
    let (mut e, out) = blending(Shelf::default());
    // A new install: no equalizer on, the output told so.
    assert_eq!(out.equalizer(), Some(Equalizer::default()));
    let mut gains = [0.0; crate::audio::equalizer::BANDS];
    gains[0] = 40.0;
    e.set_equalizer(Equalizer {
        on: true,
        preset: crate::audio::equalizer::Preset::Custom,
        gains,
    });
    e.set_crossfade(Crossfade {
        seconds: 30.0,
        albums_gapless: false,
    });
    // Within their bounds, told to the output and to the window, kept.
    let equalizer = out.equalizer().unwrap();
    assert!(equalizer.on);
    assert_eq!(equalizer.gains[0], 12.0);
    assert_eq!(e.state().equalizer, equalizer);
    assert_eq!(e.state().crossfade.seconds, 12.0);
    let moment = e.moment();
    assert_eq!(
        (moment.equalizer, moment.crossfade),
        (equalizer, e.state().crossfade)
    );
    // Found again at the next launch.
    let shelf = Shelf::default();
    *shelf.kept.lock().unwrap() = Some(Memory {
        queue: Queue::default(),
        moment,
    });
    let (again, out) = blending(shelf);
    assert_eq!(again.state().crossfade.seconds, 12.0);
    assert_eq!(out.equalizer(), Some(equalizer));
}

/// The sleep timer set to end in `left`.
fn ends_in(e: &mut Engine<Fake, Shelf>, left: Duration) {
    let sleeping = e.sleep.as_mut().unwrap();
    sleeping.ends = Some(Instant::now() + left);
}

#[test]
fn a_timer_of_minutes_lowers_the_volume_then_pauses() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    e.set_sleep(Some(Sleep::Minutes { minutes: 0 }));
    assert_eq!(e.state().sleep, None);
    e.set_sleep(Some(Sleep::Minutes { minutes: 30 }));
    let sleep = e.state().sleep.unwrap();
    assert_eq!(sleep.sleep, Sleep::Minutes { minutes: 30 });
    assert!(sleep.ends_at_ms.is_some());
    e.tick();
    assert_eq!(out.volume(), 1.0);
    // Half a minute left: a quarter of the volume, evenly to the ear.
    ends_in(&mut e, Duration::from_secs(30));
    e.tick();
    assert!((out.volume() - 0.25).abs() < 0.01, "{}", out.volume());
    // Over: paused where it was, silent, the timer gone.
    ends_in(&mut e, Duration::ZERO);
    assert!(e.tick());
    assert!(!e.playing() && out.paused());
    assert_eq!((e.state().sleep, out.volume()), (None, 0.0));
    assert_eq!(current(&e), Some(1));
    // Played again: at full volume.
    e.resume();
    assert_eq!(out.volume(), 1.0);
    // Paused by the timer, then another track played: at full volume too.
    e.set_sleep(Some(Sleep::Minutes { minutes: 5 }));
    ends_in(&mut e, Duration::ZERO);
    e.tick();
    e.jump(1);
    assert_eq!((out.volume(), current(&e)), (1.0, Some(2)));
}

#[test]
fn a_timer_turned_off_in_its_last_minute_brings_the_volume_back() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1]), 0);
    e.set_volume(0.8);
    e.set_sleep(Some(Sleep::Minutes { minutes: 10 }));
    ends_in(&mut e, Duration::from_secs(30));
    e.tick();
    assert!((out.volume() - 0.2).abs() < 0.01);
    e.set_sleep(None);
    assert_eq!(out.volume(), 0.8);
    // A timer ended while paused: nothing to do but forget it.
    e.pause();
    e.set_sleep(Some(Sleep::Minutes { minutes: 10 }));
    ends_in(&mut e, Duration::ZERO);
    assert!(e.tick());
    assert_eq!(e.state().sleep, None);
}

#[test]
fn a_timer_at_the_end_of_the_track_lets_the_next_one_wait() {
    let (mut e, out) = blending(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    e.set_sleep(Some(Sleep::Track));
    assert_eq!(e.state().sleep.unwrap().ends_at_ms, None);
    // Lowered over its last minute; nothing ready to blend.
    play_to(&mut e, &out, 150_000);
    assert!((out.volume() - 0.25).abs() < 0.01, "{}", out.volume());
    play_to(&mut e, &out, 179_750);
    assert_eq!(
        (out.ready(), out.queued()),
        (vec![], vec!["1.flac".to_owned()])
    );
    out.finish();
    assert!(e.tick());
    // The next one waits at its start; the timer gone.
    assert!(!e.playing());
    assert_eq!((current(&e), e.state().sleep), (Some(2), None));
    e.resume();
    assert_eq!(out.volume(), 1.0);
}

#[test]
fn a_timer_at_the_end_of_the_album_plays_it_to_its_end() {
    let shelf = Shelf {
        albums: [(1, "A"), (2, "A"), (3, "B")].into(),
        ..Shelf::default()
    };
    let (mut e, out) = engine(shelf);
    e.play(ids(&[1, 2, 3]), 0);
    e.set_sleep(Some(Sleep::Album));
    // Its first track: played on, at full volume to its end.
    play_to(&mut e, &out, 179_000);
    assert_eq!(out.volume(), 1.0);
    out.finish();
    e.tick();
    assert_eq!((current(&e), e.playing()), (Some(2), true));
    // Its last one: lowered, then the next album waits.
    play_to(&mut e, &out, 150_000);
    assert!(out.volume() < 1.0);
    out.finish();
    e.tick();
    assert_eq!((current(&e), e.playing()), (Some(3), false));
    // The last track of the queue ends its album too.
    e.resume();
    e.set_sleep(Some(Sleep::Album));
    out.finish();
    e.tick();
    assert!(!e.playing());
}

#[test]
fn a_timer_at_the_end_of_the_queue_stops_even_when_it_repeats() {
    let (mut e, out) = engine(Shelf::default());
    e.set_repeat(Repeat::All);
    e.play(ids(&[1, 2]), 0);
    e.set_sleep(Some(Sleep::Queue));
    out.finish();
    e.tick();
    assert_eq!((current(&e), e.playing()), (Some(2), true));
    out.finish();
    e.tick();
    assert!(!e.playing());
    assert_eq!(current(&e), Some(1));
}
