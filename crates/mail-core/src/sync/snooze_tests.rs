//! When a snooze goes off, above all one whose time passed while this computer was off or asleep.

use super::outbox_tests::Fixture;
use super::*;

/// The reminders set off since the last time asked: how many messages each.
fn went_off(f: &mut Fixture) -> Vec<usize> {
    let mut out = Vec::new();
    while let Ok(e) = f.events.try_recv() {
        if let CoreEvent::SnoozeDue { messages, .. } = e {
            out.push(messages.len());
        }
    }
    out
}

fn snoozed(name: &str, until: i64) -> Fixture {
    let f = Fixture::new(name, 1);
    f.shared.store.set_keywords_since(None, &[(f.ids[0], crate::tags::snooze_keyword(until))]).unwrap();
    f
}

fn keywords(f: &Fixture) -> String {
    f.shared.store.message_keywords(f.ids[0]).unwrap()
}

#[test]
fn a_snooze_missed_waits_until_the_server_is_asked() {
    let mut f = snoozed("snooze-missed", unix_now() - 3600);
    // A look from before the computer slept doesn't count, nor one at another folder.
    f.shared.looked.lock().unwrap().insert(f.inbox, std::time::Instant::now());
    std::thread::sleep(Duration::from_millis(5));
    let up = Up::now();
    f.shared.looked.lock().unwrap().insert(f.inbox + 1000, std::time::Instant::now());
    wake_snoozed(&f.shared, &up).unwrap();
    assert!(went_off(&mut f).is_empty());
    assert!(keywords(&f).contains("$snooze-"));
    assert!(!f.shared.store.has_pending_ops(f.shared.account.id).unwrap(), "nothing for the server");
    // Still due once the Inbox has been looked at: it goes off, once.
    f.shared.looked.lock().unwrap().insert(f.inbox, std::time::Instant::now());
    wake_snoozed(&f.shared, &up).unwrap();
    wake_snoozed(&f.shared, &up).unwrap();
    assert_eq!(went_off(&mut f), [1]);
    assert!(keywords(&f).contains("$woke-"));
}

#[test]
fn a_snooze_that_went_off_on_another_computer_meanwhile_doesnt_again() {
    let until = unix_now() - 3600;
    let mut f = snoozed("snooze-elsewhere", until);
    let up = Up::now();
    wake_snoozed(&f.shared, &up).unwrap();
    // What the server says: it went off there.
    f.shared.store.set_keywords_since(None, &[(f.ids[0], crate::tags::woke_keyword(until))]).unwrap();
    f.shared.looked.lock().unwrap().insert(f.inbox, std::time::Instant::now());
    wake_snoozed(&f.shared, &up).unwrap();
    assert!(went_off(&mut f).is_empty());
    assert!(!f.shared.store.has_pending_ops(f.shared.account.id).unwrap());
}

#[test]
fn a_snooze_due_while_the_app_runs_goes_off_at_once() {
    // (Also without a connection: nobody has looked at the Inbox.)
    let now = unix_now();
    let mut f = snoozed("snooze-on-time", now);
    wake_snoozed(&f.shared, &Up { at: std::time::Instant::now(), unix: now - 600 }).unwrap();
    assert_eq!(went_off(&mut f), [1]);
}
