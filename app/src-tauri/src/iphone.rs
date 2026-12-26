//! What the app asks of iOS itself: showing a file, the folder it saves in, the sign-in page over
//! the app, and a little more time after another app comes in front. (Notifications: notify.rs,
//! as on macOS.) The page can't call any of it.

use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_foundation::{NSDate, NSNumber, NSSet, NSString, NSURL, NSURLIsExcludedFromBackupKey};
use objc2_ui_kit::{
    UIApplication, UIBackgroundTaskInvalid, UIDocumentInteractionController, UIDocumentInteractionControllerDelegate, UIGestureRecognizer,
    UIGestureRecognizerDelegate, UIGestureRecognizerState, UIPanGestureRecognizer, UITouch, UIView, UIViewController,
};
use objc2_web_kit::{WKWebsiteDataStore, WKWebsiteDataTypeCookies};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

struct Showing {
    over: Retained<UIViewController>,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements; no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "EmailFilePreviewDelegate"]
    #[ivars = Showing]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UIDocumentInteractionControllerDelegate for Delegate {
        #[unsafe(method_id(documentInteractionControllerViewControllerForPreview:))]
        fn over(&self, _controller: &UIDocumentInteractionController) -> Retained<UIViewController> {
            self.ivars().over.clone()
        }
    }
);

define_class!(
    // SAFETY: NSObject has no subclassing requirements; no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "EmailSwipeBack"]
    #[ivars = tauri::WebviewWindow]
    struct SwipeBack;

    unsafe impl NSObjectProtocol for SwipeBack {}

    unsafe impl UIGestureRecognizerDelegate for SwipeBack {
        // Only a finger put down at the left edge.
        #[unsafe(method(gestureRecognizer:shouldReceiveTouch:))]
        fn at_the_edge(&self, swipe: &UIGestureRecognizer, touch: &UITouch) -> bool {
            touch.locationInView(swipe.view().as_deref()).x < 24.0
        }

        // The web view has recognizers of its own, which would otherwise keep the finger.
        #[unsafe(method(gestureRecognizer:shouldRecognizeSimultaneouslyWithGestureRecognizer:))]
        fn beside(&self, _swipe: &UIGestureRecognizer, _other: &UIGestureRecognizer) -> bool {
            true
        }
    }

    impl SwipeBack {
        #[unsafe(method(swiped:))]
        fn swiped(&self, swipe: &UIPanGestureRecognizer) {
            if swipe.state() != UIGestureRecognizerState::Ended {
                return;
            }
            // Across, and let go well away from the edge: a finger that went back there has
            // changed its mind.
            let moved = swipe.translationInView(swipe.view().as_deref());
            if moved.x > 60.0 && moved.x > moved.y.abs() * 1.5 {
                let _ = self.ivars().eval("history.back()");
            }
        }
    }
);

/// iOS has no Back button: a swipe from the left edge does what it does on Android, going back in
/// the page's history (lib/phone.ts). (WebKit's own swipe passes over steps a script made.)
pub fn swipe_goes_back(window: &tauri::WebviewWindow) {
    let own = window.clone();
    let added = window.with_webview(move |view| {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: Tauri hands over its own live web view.
        let Some(page) = (unsafe { Retained::retain(view.inner().cast::<UIView>()) }) else { return };
        let target = SwipeBack::alloc(mtm).set_ivars(own);
        let target: Retained<SwipeBack> = unsafe { msg_send![super(target), init] };
        // SAFETY: the method above takes the recognizer.
        let swipe = unsafe { UIPanGestureRecognizer::initWithTarget_action(UIPanGestureRecognizer::alloc(mtm), Some(&target), Some(sel!(swiped:))) };
        swipe.setDelegate(Some(ProtocolObject::from_ref(&*target)));
        page.addGestureRecognizer(&swipe);
        // A recognizer holds its target and delegate weakly: kept for the app's life.
        std::mem::forget(target);
    });
    if let Err(e) = added {
        tracing::warn!("going back with a swipe: {e}");
    }
}

/// Run `f` on the main thread with the app's view controller, and wait for its answer.
/// (Not from the main thread itself.)
fn on_screen<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(Retained<UIViewController>, MainThreadMarker) -> T + Send + 'static) -> Result<T, String> {
    let window = app.get_webview_window("main").ok_or("the app's window isn't there")?;
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .with_webview(move |view| {
            // SAFETY: Tauri hands over its own live view controller.
            let controller = unsafe { Retained::retain(view.view_controller().cast::<UIViewController>()) };
            if let (Some(c), Some(mtm)) = (controller, MainThreadMarker::new()) {
                let _ = tx.send(f(c, mtm));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(10)).map_err(|_| "iOS didn't answer".to_string())
}

/// Show a file over the app, as iOS does (with Share, to open it in another app); a type iOS
/// can't show: the apps it can be sent to.
pub fn open_file(app: &AppHandle, path: &Path) -> Result<(), String> {
    let path = path.to_string_lossy().into_owned();
    let shown = on_screen(app, move |over, mtm| {
        let controller = UIDocumentInteractionController::interactionControllerWithURL(&NSURL::fileURLWithPath(&NSString::from_str(&path)), mtm);
        let delegate = Delegate::alloc(mtm).set_ivars(Showing { over: over.clone() });
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        controller.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        let view = over.view();
        let shown = controller.presentPreviewAnimated(true)
            || view.is_some_and(|v| controller.presentOptionsMenuFromRect_inView_animated(v.bounds(), &v, true));
        // Nothing else holds on to them while they're on screen: the last ones are kept.
        thread_local!(static KEPT: std::cell::RefCell<Option<(Retained<UIDocumentInteractionController>, Retained<Delegate>)>> = const { std::cell::RefCell::new(None) });
        KEPT.with(|k| *k.borrow_mut() = Some((controller, delegate)));
        shown
    })?;
    if shown { Ok(()) } else { Err("no app on this phone opens this type of file".into()) }
}

/// The app's folder in Files, at a file saved there.
pub fn show_in_files(app: &AppHandle, path: &Path) -> Result<(), String> {
    let mut url = tauri::Url::from_file_path(path).map_err(|_| "That file isn't available.")?.to_string();
    url.replace_range(.."file".len(), "shareddocuments");
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// The sign-in page, over the app rather than in Safari: with Safari in front iOS would stop the
/// app, which waits for the page's answer.
pub fn open_sign_in(app: &AppHandle, url: &str) -> Result<(), String> {
    app.opener().open_url(url, Some("inAppBrowser")).map_err(|e| e.to_string())
}

/// The sign-in is over: its page goes away, if it's still there.
pub fn close_sign_in(app: &AppHandle) {
    let closed = on_screen(app, |over, _| {
        if let Some(page) = over.presentedViewController() {
            if page.class().name().to_bytes().starts_with(b"SFSafari") {
                over.dismissViewControllerAnimated_completion(true, None);
            }
        }
    });
    if let Err(e) = closed {
        tracing::warn!("closing the sign-in page: {e}");
    }
}

/// Remove the cookies that pictures in mail set, now and every hour (`forget_cookies`, lib.rs).
pub fn forget_cookies(window: tauri::WebviewWindow) {
    std::thread::spawn(move || loop {
        let asked = window.with_webview(|_| {
            let Some(mtm) = MainThreadMarker::new() else { return };
            // SAFETY: a constant of WebKit's, and its own store, on the main thread.
            unsafe {
                WKWebsiteDataStore::defaultDataStore(mtm).removeDataOfTypes_modifiedSince_completionHandler(
                    &NSSet::from_slice(&[WKWebsiteDataTypeCookies]),
                    &NSDate::distantPast(),
                    &RcBlock::new(|| {}),
                );
            }
        });
        if let Err(e) = asked {
            tracing::warn!("removing the web view's cookies: {e}");
        }
        std::thread::sleep(Duration::from_secs(60 * 60));
    });
}

/// Mail is on its server: iCloud's backup needn't have a copy (nor Apple see one).
pub fn keep_out_of_backup(dir: &Path) {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&dir.to_string_lossy()));
    // SAFETY: the key takes a boolean number.
    if let Err(e) = unsafe { url.setResourceValue_forKey_error(Some(&NSNumber::new_bool(true)), NSURLIsExcludedFromBackupKey) } {
        tracing::warn!("keeping the mail out of the phone's backup: {}", e.localizedDescription());
    }
}

/// Since when another app is in front, and the time asked of iOS for it (its number).
static AWAY: Mutex<Option<(Instant, usize)>> = Mutex::new(None);

/// Another app comes in front: iOS stops this one in seconds, unless it asks for more (about
/// half a minute). Enough for a message just sent, which waits a moment to be undone.
pub fn left() {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let mut away = AWAY.lock().unwrap_or_else(|e| e.into_inner());
    if away.is_some() {
        return;
    }
    // Time's up: iOS ends an app that doesn't give it back.
    let up = RcBlock::new(|| give_back(false));
    let task = UIApplication::sharedApplication(mtm)
        .beginBackgroundTaskWithName_expirationHandler(Some(&NSString::from_str("Finishing up")), Some(&up));
    *away = Some((Instant::now(), task));
}

/// The app is in front again: how long it was away.
pub fn back() -> Option<Duration> {
    let since = AWAY.lock().unwrap_or_else(|e| e.into_inner()).map(|(at, _)| at.elapsed());
    give_back(true);
    since
}

fn give_back(returned: bool) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let mut away = AWAY.lock().unwrap_or_else(|e| e.into_inner());
    let Some((since, task)) = *away else { return };
    // SAFETY: a constant of UIKit's.
    let none = unsafe { UIBackgroundTaskInvalid };
    if task != none {
        UIApplication::sharedApplication(mtm).endBackgroundTask(task);
    }
    *away = if returned { None } else { Some((since, none)) };
}
