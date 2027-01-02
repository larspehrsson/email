//! The order `header_task` syncs and counts folders in, against a mail service that notes what it
//! was asked.

use super::outbox_tests::shared_for;
use super::*;
use crate::store::{AddressKind, FolderSyncState, ListedFolder};
use service::{Fetched, OpenFolder};

type Asked = Arc<Mutex<Vec<String>>>;

struct NotingService {
    gmail: bool,
    asked: Asked,
}

impl MailService for NotingService {
    fn connect(&self) -> BoxFuture<'_, Result<Box<dyn MailSession>>> {
        Box::pin(async { Ok(Box::new(NotingSession { gmail: self.gmail, asked: self.asked.clone() }) as Box<dyn MailSession>) })
    }
    fn addressing(&self) -> AddressKind {
        AddressKind::RemoteId
    }
}

struct NotingSession {
    gmail: bool,
    asked: Asked,
}

fn listed() -> Vec<ListedFolder> {
    let folder = |name: &str, role| ListedFolder { raw_name: name.into(), path: vec![name.into()], role, selectable: true };
    vec![
        folder("inbox", Some(FolderRole::Inbox)),
        folder("Aunt Jane", None),
        folder("all", Some(FolderRole::All)),
        folder("sent", Some(FolderRole::Sent)),
        folder("trash", Some(FolderRole::Trash)),
    ]
}

impl MailSession for NotingSession {
    fn activity(&self) -> imap::Activity {
        imap::Activity::default()
    }
    fn gmail(&self) -> bool {
        self.gmail
    }
    fn pushes(&self) -> bool {
        true
    }
    fn list_folders(&mut self) -> BoxFuture<'_, Result<Vec<ListedFolder>>> {
        Box::pin(async { Ok(listed()) })
    }
    fn counts<'a>(&'a mut self, folder: &'a str) -> BoxFuture<'a, Result<(u32, u32)>> {
        self.asked.lock().unwrap().push(format!("count {folder}"));
        Box::pin(async { Ok((0, 0)) })
    }
    fn sync_step<'a>(&'a mut self, ctx: &'a FolderCtx<'a>) -> BoxFuture<'a, Result<Step>> {
        self.asked.lock().unwrap().push(format!("sync {}", ctx.folder.raw_name));
        Box::pin(async { Ok(Step::Done) })
    }

    // Not the headers task's.
    fn noop(&mut self) -> BoxFuture<'_, Result<()>> {
        unimplemented!()
    }
    fn logout(self: Box<Self>) -> BoxFuture<'static, ()> {
        unimplemented!()
    }
    fn prepare<'a>(&'a mut self, _: &'a str) -> BoxFuture<'a, Result<()>> {
        unimplemented!()
    }
    fn open_counts<'a>(&'a mut self, _: &'a str) -> BoxFuture<'a, Result<(u32, u32)>> {
        unimplemented!()
    }
    fn create_folder<'a>(&'a mut self, _: Option<&'a str>, _: &'a str) -> BoxFuture<'a, Result<String>> {
        unimplemented!()
    }
    fn rename_folder<'a>(&'a mut self, _: &'a str, _: &'a [String], _: &'a str) -> BoxFuture<'a, Result<(String, String)>> {
        unimplemented!()
    }
    fn move_folder<'a>(&'a mut self, _: &'a str, _: &'a [String], _: Option<&'a str>, _: &'a str) -> BoxFuture<'a, Result<FolderMoved>> {
        unimplemented!()
    }
    fn delete_folder<'a>(&'a mut self, _: &'a str) -> BoxFuture<'a, Result<()>> {
        unimplemented!()
    }
    fn move_all<'a>(&'a mut self, _: &'a str, _: &'a str) -> BoxFuture<'a, Result<()>> {
        unimplemented!()
    }
    fn run_op<'a>(&'a mut self, _: &'a crate::actions::ServerOp) -> BoxFuture<'a, Result<()>> {
        unimplemented!()
    }
    fn fetch_messages<'a>(&'a mut self, _: &'a str, _: &'a [Address], _: bool) -> BoxFuture<'a, Result<Vec<Fetched>>> {
        unimplemented!()
    }
    fn fetch_whole<'a>(&'a mut self, _: &'a str, _: &'a [Address]) -> BoxFuture<'a, Result<Vec<(Address, Vec<u8>)>>> {
        unimplemented!()
    }
    fn fetch_part<'a>(&'a mut self, _: &'a str, _: &'a Address, _: &'a PartRequest) -> BoxFuture<'a, Result<Vec<u8>>> {
        unimplemented!()
    }
    fn add_whole<'a>(&'a mut self, _: &'a str, _: &'a [u8], _: &'a str, _: i64, _: Option<&'a str>) -> BoxFuture<'a, Result<()>> {
        unimplemented!()
    }
    fn put_draft<'a>(&'a mut self, _: &'a str, _: Option<&'a str>, _: Option<(&'a str, &'a [u8])>, _: &'a [String]) -> BoxFuture<'a, Result<Option<String>>> {
        unimplemented!()
    }
    fn open_folder<'a>(&'a mut self, _: &'a str) -> BoxFuture<'a, Result<OpenFolder>> {
        unimplemented!()
    }
    fn watch<'a>(&'a mut self, _: BoxFuture<'a, Result<()>>, _: Box<dyn FnOnce() + Send + 'a>) -> BoxFuture<'a, Result<bool>> {
        unimplemented!()
    }
}

/// An account whose folders were all synced whole before (`synced`) or not yet, and what its
/// server is asked.
fn started(name: &str, gmail: bool, synced: bool, sent_apart: Duration) -> (std::path::PathBuf, Arc<Shared>, Asked) {
    let dir = std::env::temp_dir().join(format!("mail-core-order-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let store = Arc::new(Store::open(&dir).unwrap());
    let account = store.insert_account("john.doe@example.com", "John Doe", Provider::Imap, "h", 993).unwrap();
    store.sync_folder_list_from(account.id, &listed(), true).unwrap();
    for f in store.folders(account.id).unwrap() {
        store.set_folder_sync_state(f.id, &FolderSyncState { complete: synced, ..Default::default() }).unwrap();
    }
    let asked = Asked::default();
    let (focus, no_focus) = watch::channel(None);
    std::mem::forget(focus); // (Kept: the task ends with it.)
    let (mut shared, _events) = shared_for(store, account, Arc::new(NotingService { gmail, asked: asked.clone() }));
    shared.focus = no_focus;
    shared.options.sent_apart = sent_apart;
    (dir, Arc::new(shared), asked)
}

/// Runs the headers task through its first pass, then `then` while it waits for more.
fn run(shared: &Arc<Shared>, then: impl std::future::Future<Output = ()>) {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        let task = tokio::spawn(header_task(shared.clone()));
        let idle = async {
            while shared.header.lock().unwrap().phase != SyncPhase::Idle {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(20), idle).await.expect("the pass ends");
        then.await;
        task.abort();
    });
}

/// What the server is asked in the first pass after the app starts.
fn first_pass(name: &str, gmail: bool, synced: bool) -> Vec<String> {
    let (dir, shared, asked) = started(name, gmail, synced, Duration::from_secs(15));
    run(&shared, async {});
    let _ = std::fs::remove_dir_all(&dir);
    let asked = asked.lock().unwrap().clone();
    asked
}

/// New mail in the Inbox has the folder with what was sent from another device looked at too: not
/// more often than `sent_apart`, and what came in between isn't forgotten.
#[test]
fn new_mail_in_the_inbox_has_what_was_sent_elsewhere_looked_at() {
    for (name, gmail, sent) in [("sent-gmail", true, "sync all"), ("sent-imap", false, "sync sent")] {
        let (dir, shared, asked) = started(name, gmail, true, Duration::from_millis(300));
        let inbox = shared.store.folders(shared.account.id).unwrap().into_iter().find(|f| f.role == Some(FolderRole::Inbox)).unwrap().id;
        let looks = || asked.lock().unwrap().iter().filter(|a| *a == sent).count();
        run(&shared, async {
            assert_eq!(looks(), 1);
            for _ in 0..5 {
                shared.new_mail(inbox, &[]);
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(looks() <= 2, "{name}: together");
            tokio::time::sleep(Duration::from_millis(1000)).await;
            let after = looks();
            assert!((2..=3).contains(&after), "{name}: {after}");
            tokio::time::sleep(Duration::from_millis(600)).await;
            assert_eq!(looks(), after, "{name}: only for new mail");
        });
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// The folders synced before the first count.
fn before_the_counts(asked: &[String]) -> Vec<&str> {
    assert!(asked.iter().any(|a| a == "count Aunt Jane"), "every folder is counted: {asked:?}");
    asked.iter().map_while(|a| a.strip_prefix("sync ")).collect()
}

#[test]
fn what_was_sent_elsewhere_comes_before_the_folders_are_counted() {
    assert_eq!(before_the_counts(&first_pass("gmail", true, true)), ["inbox", "all"]);
    assert_eq!(before_the_counts(&first_pass("imap", false, true)), ["inbox", "all", "sent"]);
}

#[test]
fn a_first_sync_doesnt_keep_the_counts_waiting() {
    assert_eq!(before_the_counts(&first_pass("first", true, false)), ["inbox"]);
}

/// A snooze missed while the app was closed waits for this (`wake_snoozed`).
#[test]
fn a_folder_looked_at_whole_is_noted() {
    let (dir, shared, _) = started("looked", true, true, Duration::from_secs(15));
    let before = std::time::Instant::now();
    run(&shared, async {
        let inbox = shared.store.folders(shared.account.id).unwrap().into_iter().find(|f| f.role == Some(FolderRole::Inbox)).unwrap().id;
        assert!(shared.looked.lock().unwrap().get(&inbox).is_some_and(|t| *t >= before));
        tokio::time::timeout(Duration::from_secs(1), shared.snooze.notified()).await.expect("the snooze task is told");
    });
    let _ = std::fs::remove_dir_all(&dir);
}
