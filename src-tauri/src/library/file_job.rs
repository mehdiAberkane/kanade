//! The changes Kanade makes to the files themselves: their tags (KAN-7),
//! their names and folders (KAN-29), and their covers (KAN-33). One at a time, whichever it is: a file
//! is never renamed while its tags are written beside it. Each can be asked
//! to stop after the file it is on.

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use super::scan::LibraryError;

#[cfg(test)]
thread_local! {
    /// Run where a work on the files is about to read or write the disk:
    /// the tests check the index is free then (KAN-90, KAN-104).
    pub(super) static BEFORE_DISK: std::cell::RefCell<Option<Box<dyn Fn()>>> =
        const { std::cell::RefCell::new(None) };
}

/// Where a sending or a tidying is about to read or write the disk, which
/// it never does with the index held (KAN-90, KAN-104).
pub(super) fn before_disk() {
    #[cfg(test)]
    BEFORE_DISK.with_borrow(|check| {
        if let Some(check) = check {
            check();
        }
    });
}

/// What changes the files.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Work {
    Tags = 1,
    Tidy = 2,
    Covers = 3,
    /// Duplicates sent to the recycle bin (KAN-9).
    Trash = 4,
    /// Files copied to a folder (KAN-34).
    Send = 5,
    /// The loudness measured and written as ReplayGain (KAN-35). It holds
    /// the files for the whole analysis, however long: an undo of the tags
    /// never runs half way through it.
    Loudness = 6,
    /// A `.lrc` written, or lyrics converted (KAN-64).
    Lyrics = 7,
}

/// Whether a change of the files runs, which, and whether it was asked to
/// stop.
#[derive(Debug, Default)]
pub struct FileJob {
    /// 0 when none runs, else the `Work` running.
    running: AtomicU8,
    cancel: AtomicBool,
}

/// Puts `running` back down when the change ends, however it ends.
pub struct Running<'a>(&'a AtomicU8);

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.store(0, Ordering::SeqCst);
    }
}

impl FileJob {
    /// `work` starts, unless a change already runs: refused, saying which.
    pub fn start(&self, work: Work) -> Result<Running<'_>, LibraryError> {
        match self
            .running
            .compare_exchange(0, work as u8, Ordering::SeqCst, Ordering::SeqCst)
        {
            Ok(_) => {
                self.cancel.store(false, Ordering::SeqCst);
                Ok(Running(&self.running))
            }
            Err(running) if running == Work::Tags as u8 => Err(LibraryError::TagsBusy),
            Err(running) if running == Work::Tidy as u8 => Err(LibraryError::TidyBusy),
            Err(running) if running == Work::Trash as u8 => Err(LibraryError::TrashBusy),
            Err(running) if running == Work::Send as u8 => Err(LibraryError::SendBusy),
            Err(running) if running == Work::Loudness as u8 => Err(LibraryError::LoudnessBusy),
            Err(running) if running == Work::Lyrics as u8 => Err(LibraryError::LyricsBusy),
            Err(_) => Err(LibraryError::CoversBusy),
        }
    }

    /// Asks `work` to stop, if it is the one running.
    pub fn cancel(&self, work: Work) {
        if self.running.load(Ordering::SeqCst) == work as u8 {
            self.cancel.store(true, Ordering::SeqCst);
        }
    }

    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_change_of_the_files_at_a_time() {
        let job = FileJob::default();
        {
            let _tags = job.start(Work::Tags).unwrap();
            assert_eq!(job.start(Work::Tidy).err(), Some(LibraryError::TagsBusy));
            assert_eq!(job.start(Work::Tags).err(), Some(LibraryError::TagsBusy));
            // Stopping the other one stops nothing.
            job.cancel(Work::Tidy);
            assert!(!job.cancelled());
            job.cancel(Work::Tags);
            assert!(job.cancelled());
        }
        {
            let _tidy = job.start(Work::Tidy).unwrap();
            assert!(!job.cancelled(), "a new change starts unstopped");
            assert_eq!(job.start(Work::Tags).err(), Some(LibraryError::TidyBusy));
        }
        {
            let _covers = job.start(Work::Covers).unwrap();
            assert_eq!(job.start(Work::Tidy).err(), Some(LibraryError::CoversBusy));
        }
        {
            let _trash = job.start(Work::Trash).unwrap();
            assert_eq!(job.start(Work::Covers).err(), Some(LibraryError::TrashBusy));
        }
        {
            let _send = job.start(Work::Send).unwrap();
            assert_eq!(job.start(Work::Tags).err(), Some(LibraryError::SendBusy));
        }
        {
            let _loudness = job.start(Work::Loudness).unwrap();
            assert_eq!(
                job.start(Work::Tags).err(),
                Some(LibraryError::LoudnessBusy)
            );
        }
        {
            let _lyrics = job.start(Work::Lyrics).unwrap();
            assert_eq!(job.start(Work::Tags).err(), Some(LibraryError::LyricsBusy));
        }
        // Ended: the next one starts.
        drop(job.start(Work::Tags).unwrap());
        // Not running: nothing to stop.
        job.cancel(Work::Tags);
        assert!(!job.cancelled());
    }
}
