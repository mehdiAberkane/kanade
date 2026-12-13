//! A network for the tests: answers given in advance, each for the
//! addresses that contain a piece of text, and the addresses asked.

use std::sync::Mutex;

use super::{Fetch, NetError, Url};

#[derive(Default)]
pub struct FakeWeb {
    answers: Vec<(String, Result<Vec<u8>, NetError>)>,
    asked: Mutex<Vec<Url>>,
    sent: Mutex<Vec<(String, serde_json::Value)>>,
}

impl FakeWeb {
    /// `body` for the addresses that contain `part`; the first one given
    /// that fits wins.
    pub fn answer(mut self, part: &str, body: &serde_json::Value) -> Self {
        self.answers
            .push((part.to_owned(), Ok(serde_json::to_vec(body).unwrap())));
        self
    }

    pub fn raw(mut self, part: &str, body: &[u8]) -> Self {
        self.answers.push((part.to_owned(), Ok(body.to_vec())));
        self
    }

    pub fn fail(mut self, part: &str, error: NetError) -> Self {
        self.answers.push((part.to_owned(), Err(error)));
        self
    }

    /// The requests made with a token: the token, and what was sent (null
    /// for nothing).
    pub fn sent(&self) -> Vec<(String, serde_json::Value)> {
        self.sent.lock().unwrap().clone()
    }

    /// The addresses asked, in order.
    pub fn asked(&self) -> Vec<Url> {
        self.asked.lock().unwrap().clone()
    }
}

impl Fetch for FakeWeb {
    async fn get(&self, url: Url) -> Result<Vec<u8>, NetError> {
        self.asked.lock().unwrap().push(url.clone());
        self.answers
            .iter()
            .find(|(part, _)| url.as_str().contains(part.as_str()))
            .map_or(Err(NetError::Status { code: 404 }), |(_, answer)| {
                answer.clone()
            })
    }

    async fn ask(&self, url: Url, token: &str, json: Option<Vec<u8>>) -> Result<Vec<u8>, NetError> {
        let sent = json.map_or(serde_json::Value::Null, |json| {
            serde_json::from_slice(&json).unwrap()
        });
        self.sent.lock().unwrap().push((token.to_owned(), sent));
        self.get(url).await
    }
}
