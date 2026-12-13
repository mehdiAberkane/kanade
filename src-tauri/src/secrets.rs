//! The secrets the user gives Kanade, kept by Windows' credential manager
//! (KAN-95): ListenBrainz's token, the only one. Windows encrypts them for
//! this account of this PC. Never in the database, the data backup, a log
//! or a message: what holds one does not print it.

use std::collections::HashMap;

use keyring_core::api::CredentialStoreApi;
use keyring_core::{Entry, Error};

/// The name of the credential, seen in Windows' credential manager as
/// « listenbrainz.fr.devsecopsforce.kanade ».
const SERVICE: &str = "fr.devsecopsforce.kanade";

/// Where a secret is kept: Windows, or a fake one in the tests, which never
/// touch the PC's own.
pub trait Secrets: Send + Sync {
    /// None when there is none: never kept, or removed by the user.
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, secret: &str) -> Result<(), String>;
    /// Nothing to remove is fine.
    fn remove(&self) -> Result<(), String>;
}

/// The credential named `0` of Windows' credential manager.
pub struct Windows(pub &'static str);

impl Windows {
    fn entry(&self) -> Result<Entry, Error> {
        // Of this PC only: not carried along by a company's roaming account.
        windows_native_keyring_store::Store::new()?.build(
            SERVICE,
            self.0,
            Some(&HashMap::from([("persistence", "local")])),
        )
    }
}

impl Secrets for Windows {
    fn get(&self) -> Result<Option<String>, String> {
        found(self.entry().and_then(|entry| entry.get_password()))
    }

    fn set(&self, secret: &str) -> Result<(), String> {
        self.entry()
            .and_then(|entry| entry.set_password(secret))
            .map_err(|e| said(&e))
    }

    fn remove(&self) -> Result<(), String> {
        found(self.entry().and_then(|entry| entry.delete_credential())).map(|_| ())
    }
}

/// A credential that is not there is no error.
fn found<T>(result: Result<T, Error>) -> Result<Option<T>, String> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(e) => Err(said(&e)),
    }
}

/// What went wrong, without the secret: some errors carry what was read.
fn said(error: &Error) -> String {
    match error {
        Error::PlatformFailure(e) | Error::NoStorageAccess(e) => e.to_string(),
        Error::BadEncoding(_) | Error::BadDataFormat(..) => "unreadable credential".to_owned(),
        _ => "the credential manager refused".to_owned(),
    }
}

#[cfg(test)]
pub mod fake {
    use std::sync::{Arc, Mutex};

    use super::Secrets;

    /// A drawer instead of Windows' credential manager.
    #[derive(Clone, Default)]
    pub struct Drawer {
        pub kept: Arc<Mutex<Option<String>>>,
        /// Windows refuses everything.
        pub locked: bool,
    }

    impl Drawer {
        pub fn with(secret: &str) -> Self {
            Self {
                kept: Arc::new(Mutex::new(Some(secret.to_owned()))),
                locked: false,
            }
        }

        fn open(&self) -> Result<std::sync::MutexGuard<'_, Option<String>>, String> {
            if self.locked {
                return Err("locked".to_owned());
            }
            Ok(self.kept.lock().unwrap())
        }
    }

    impl Secrets for Drawer {
        fn get(&self) -> Result<Option<String>, String> {
            Ok(self.open()?.clone())
        }

        fn set(&self, secret: &str) -> Result<(), String> {
            *self.open()? = Some(secret.to_owned());
            Ok(())
        }

        fn remove(&self) -> Result<(), String> {
            *self.open()? = None;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_credential_missing_is_no_error() {
        assert_eq!(found(Ok("a")), Ok(Some("a")));
        assert_eq!(found::<()>(Err(Error::NoEntry)), Ok(None));
        assert_eq!(
            found::<()>(Err(Error::NoStorageAccess("denied".into()))),
            Err("denied".to_owned())
        );
    }

    #[test]
    fn an_error_never_says_the_secret() {
        for error in [
            Error::BadEncoding(b"secret".to_vec()),
            Error::BadDataFormat(b"secret".to_vec(), "odd".into()),
            Error::TooLong("secret".to_owned(), 1),
        ] {
            assert!(!said(&error).contains("secret"));
        }
    }

    /// Windows' own credential manager, with a credential of its own,
    /// removed at the end: by hand only (`-- --ignored`), as no test touches
    /// the PC's.
    #[test]
    #[ignore = "writes to Windows' credential manager"]
    fn windows_keeps_and_gives_back_a_secret() {
        let windows = Windows("test");
        assert_eq!(windows.get(), Ok(None));
        windows.set("a-secret").unwrap();
        assert_eq!(windows.get(), Ok(Some("a-secret".to_owned())));
        windows.remove().unwrap();
        assert_eq!(windows.get(), Ok(None));
        windows.remove().unwrap();
    }
}
