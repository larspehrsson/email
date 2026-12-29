//! A message opened from a file (`.eml`): read into memory to be shown in a window of its own, and
//! never added to the mail. It gets an id as any message has, but far below zero, so whatever works
//! on a message by its id (its body, attachments and source, printing it) works on it too.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use anyhow::{Result, bail};

use crate::mime;
use crate::model::MessageDetail;

/// Their ids: this and below (small ones below zero stand for other things in the frontend).
const FIRST: i64 = -(1 << 40);

/// Larger than this isn't read: no mail server takes a message near it.
pub const MAX_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Clone)]
pub struct FileMessage {
    pub raw: Arc<Vec<u8>>,
    /// "Load images" was chosen for it.
    remote_allowed: bool,
}

impl FileMessage {
    pub fn detail(&self, id: i64) -> Option<MessageDetail> {
        let mut d = mime::render(id, &self.raw, mime::parse_header_block(&self.raw).date.unwrap_or(0))?;
        d.remote_allowed = self.remote_allowed;
        // Anyone can write a file: what a server says it checked in it means nothing, nor does a
        // rule for its sender's images apply.
        d.sender_unverified = true;
        d.sender_check = None;
        d.spam = None;
        d.sender_domain = None;
        Some(d)
    }
}

#[derive(Default)]
pub struct FileMessages(Mutex<(i64, HashMap<i64, FileMessage>)>);

impl FileMessages {
    /// The message in a file's bytes: its id. The same file again is the same message while it's
    /// open.
    pub fn open(&self, bytes: &[u8]) -> Result<i64> {
        let raw = start(bytes);
        let head = mime::parse_header_block(raw);
        if head.from_addr.is_empty() && head.message_id.is_none() && head.date.is_none() {
            bail!("It isn't an email message: it has no sender, date or message ID.");
        }
        let mut all = self.0.lock().unwrap();
        if let Some((id, _)) = all.1.iter().find(|(_, m)| m.raw.as_slice() == raw) {
            return Ok(*id);
        }
        let id = FIRST - all.0;
        all.0 += 1;
        all.1.insert(id, FileMessage { raw: Arc::new(raw.to_vec()), remote_allowed: false });
        Ok(id)
    }

    pub fn get(&self, id: i64) -> Option<FileMessage> {
        if id > FIRST {
            return None;
        }
        self.0.lock().unwrap().1.get(&id).cloned()
    }

    /// Its window closed.
    pub fn close(&self, id: i64) {
        self.0.lock().unwrap().1.remove(&id);
    }

    /// Whether `id` is one of these (open or not any more), with "Load images" for it kept.
    pub fn set_allow_remote(&self, id: i64, allow: bool) -> bool {
        if let Some(m) = self.0.lock().unwrap().1.get_mut(&id) {
            m.remote_allowed = allow;
        }
        id <= FIRST
    }
}

/// Where the message starts in a file: after a byte order mark, empty lines and the "From " line
/// some programs put first (an mbox file's).
fn start(bytes: &[u8]) -> &[u8] {
    let rest = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let rest = &rest[rest.iter().position(|b| !b.is_ascii_whitespace()).unwrap_or(rest.len())..];
    if !rest.starts_with(b"From ") {
        return rest;
    }
    rest.iter().position(|b| *b == b'\n').map_or(rest, |i| &rest[i + 1..])
}

#[cfg(test)]
mod tests {
    use super::*;

    const EML: &str = "From: John Doe <john.doe@example.com>\r\nTo: Jane Doe <jane@example.com>\r\nSubject: The plan\r\nDate: Mon, 02 Nov 2026 10:00:00 +0000\r\nAuthentication-Results: mx.example.com; dmarc=fail header.from=example.com\r\nMessage-ID: <plan@example.com>\r\n\r\nSee you there.\r\n";

    #[test]
    fn a_file_is_read_as_a_message_and_let_go() {
        let files = FileMessages::default();
        let id = files.open(EML.as_bytes()).unwrap();
        assert!(id <= FIRST);
        let d = files.get(id).unwrap().detail(id).unwrap();
        assert_eq!((d.id, d.subject.as_str(), d.from.addr.as_str(), d.date), (id, "The plan", "john.doe@example.com", 1793613600));
        assert_eq!(d.text.as_deref().map(str::trim), Some("See you there."));
        // Nothing a file says about its sender counts, for or against.
        assert!(d.sender_unverified && d.sender_check.is_none() && !d.from_vouched);
        // The same file again: the same one, not a second window.
        assert_eq!(files.open(EML.as_bytes()).unwrap(), id);
        let other = files.open(EML.replace("The plan", "Another").as_bytes()).unwrap();
        assert_ne!(other, id);
        files.close(id);
        assert!(files.get(id).is_none());
        assert_ne!(files.open(EML.as_bytes()).unwrap(), other);
    }

    #[test]
    fn a_file_may_start_with_a_mark_or_an_mbox_line_and_must_be_a_message() {
        let files = FileMessages::default();
        let id = files.open(EML.as_bytes()).unwrap();
        for before in ["\u{feff}", "\r\n\r\n", "From john.doe@example.com Mon Nov  2 10:00:00 2026\n"] {
            assert_eq!(files.open(format!("{before}{EML}").as_bytes()).unwrap(), id, "{before:?}");
        }
        for not in ["", "From here on it's a story.\nThe end.\n", "Shopping: milk\n\nand eggs", "%PDF-1.7\n1 0 obj"] {
            assert!(files.open(not.as_bytes()).is_err(), "{not:?}");
        }
    }
}
