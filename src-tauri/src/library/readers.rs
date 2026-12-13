//! The tags of the files a scan meets, read on several threads (KAN-107).
//!
//! The scan walks its folder and writes the index on its own thread, as
//! before; only the reading is shared. It asks for the files in the order
//! it walks them and takes their tracks in that order, so the index is the
//! one a single thread would make: the same tracks, under the same ids.
//!
//! Measured on 20,369 files not yet in Windows' memory: on an SSD, 31 s
//! with one thread, 6.3 s with six; on a hard disk, as long whatever the
//! number, since the disk decides.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender, SyncSender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::Scope;

use super::loudness::threads;
use super::track::{FileStamp, ReadError, Track, read_track};

/// The files asked at most before the first one's track is taken. A slow
/// file holds back those after it: enough for the threads to go on
/// meanwhile, little to read again after a scan stopped there.
pub(super) const AHEAD: usize = 128;

pub(super) type Read = Result<Track, ReadError>;

struct Job {
    path: PathBuf,
    stamp: FileStamp,
    answer: SyncSender<Read>,
}

/// The threads that read for one scan, started as files come: a folder
/// with one new file starts one. They end with it.
pub(super) struct Readers<'scope, 'env> {
    scope: &'scope Scope<'scope, 'env>,
    jobs: Sender<Job>,
    asked: Arc<Mutex<Receiver<Job>>>,
    started: usize,
    stop: &'env AtomicBool,
}

impl<'scope, 'env> Readers<'scope, 'env> {
    /// `stop` set, the files asked and not yet read are left.
    pub fn new(scope: &'scope Scope<'scope, 'env>, stop: &'env AtomicBool) -> Self {
        let (jobs, asked) = mpsc::channel();
        Self {
            scope,
            jobs,
            asked: Arc::new(Mutex::new(asked)),
            started: 0,
            stop,
        }
    }

    /// Asks for the file at `path`, `waiting` others being asked already:
    /// its track comes through the receiver, or nothing once stopped.
    pub fn read(&mut self, path: PathBuf, stamp: FileStamp, waiting: usize) -> Receiver<Read> {
        if self.started <= waiting && self.started < threads(AHEAD) {
            let (asked, stop) = (Arc::clone(&self.asked), self.stop);
            self.scope.spawn(move || read_each(&asked, stop));
            self.started += 1;
        }
        let (answer, read) = mpsc::sync_channel(1);
        // Never refused: `self` holds the other end.
        let _ = self.jobs.send(Job {
            path,
            stamp,
            answer,
        });
        read
    }
}

/// Reads the files asked, one after the other, until no more can come.
fn read_each(asked: &Mutex<Receiver<Job>>, stop: &AtomicBool) {
    loop {
        // Held while it waits: the others wait behind it, for the next one.
        let job = asked.lock().unwrap_or_else(PoisonError::into_inner).recv();
        let Ok(job) = job else {
            return;
        };
        if stop.load(Ordering::Relaxed) {
            continue;
        }
        // A scan that ended early no longer takes it.
        let _ = job.answer.send(read_track(&job.path, job.stamp));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::track::tests::{FIXTURES, fixture};
    use std::fs;

    fn stamp(path: &std::path::Path) -> FileStamp {
        FileStamp::of(&fs::metadata(path).unwrap())
    }

    #[test]
    fn each_file_gets_its_own_track_and_threads_start_as_files_come() {
        let never = AtomicBool::new(false);
        std::thread::scope(|scope| {
            let mut readers = Readers::new(scope, &never);
            let first = fixture(FIXTURES[0].0);
            let read = readers.read(first.clone(), stamp(&first), 0);
            assert!(read.recv().unwrap().is_ok());
            assert_eq!(readers.started, 1);

            let asked: Vec<_> = FIXTURES
                .iter()
                .cycle()
                .take(AHEAD)
                .enumerate()
                .map(|(i, (name, _))| {
                    let path = fixture(name);
                    let read = readers.read(path.clone(), stamp(&path), i);
                    (path, read)
                })
                .collect();
            assert_eq!(readers.started, threads(AHEAD));
            // Taken in any order, the last first here.
            for (path, read) in asked.into_iter().rev() {
                let track = read.recv().unwrap().unwrap();
                assert_eq!(track.path, path.to_str().unwrap());
            }
        });
    }

    #[test]
    fn once_stopped_the_files_asked_are_left() {
        let stop = AtomicBool::new(true);
        std::thread::scope(|scope| {
            let mut readers = Readers::new(scope, &stop);
            let path = fixture(FIXTURES[0].0);
            let read = readers.read(path.clone(), stamp(&path), 0);
            assert!(read.recv().is_err());
        });
    }
}
