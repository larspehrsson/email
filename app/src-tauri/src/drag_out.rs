//! A file dragged out of the window with the mouse, to a folder or another program: a drag of the
//! system's own, as the page's (HTML) can't hand over a file. The other way, files dropped on a
//! window, is Tauri's `onDragDropEvent`.

use std::path::{Path, PathBuf};

use tauri::WebviewWindow;

/// Drag `file` from where the mouse is, for a button pressed in `window`; what it's dropped on
/// takes a copy. False if the button was let go meanwhile: nothing to drag then, and a drag
/// begun anyway would hang on the pointer.
pub async fn start(window: &WebviewWindow, file: PathBuf) -> Result<bool, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let w = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(system::start(&w, &file));
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
mod system {
    use std::cell::RefCell;

    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2::{AnyThread, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_app_kit::{
        NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource, NSEvent, NSEventModifierFlags, NSEventType, NSView, NSWindow, NSWorkspace,
    };
    use objc2_foundation::{NSArray, NSObject, NSObjectProtocol, NSPoint, NSProcessInfo, NSRect, NSSize, NSString, NSURL};

    use super::{Path, WebviewWindow};

    define_class!(
        // SAFETY: NSObject has no requirements of what's made from it, and this has no Drop.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "EmailDragSource"]
        struct Source;

        unsafe impl NSObjectProtocol for Source {}

        unsafe impl NSDraggingSource for Source {
            /// A copy, wherever it goes: the file dragged is only there to be copied.
            #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
            fn allowed(&self, _session: &NSDraggingSession, _context: NSDraggingContext) -> NSDragOperation {
                NSDragOperation::Copy
            }
        }
    );

    thread_local! {
        /// The last drag's: kept until the next one, as the session doesn't say it keeps it.
        static SOURCE: RefCell<Option<Retained<Source>>> = const { RefCell::new(None) };
    }

    /// The file's icon under the pointer, as Finder drags it.
    const ICON: f64 = 48.0;

    pub fn start(window: &WebviewWindow, file: &Path) -> Result<bool, String> {
        let ns_window = window.ns_window().map_err(|e| e.to_string())?;
        // SAFETY: the window's own NSWindow, which is there as long as the window; used here only,
        // on the main thread.
        let begun = begin(unsafe { &*ns_window.cast::<NSWindow>() }, file, NSEvent::pressedMouseButtons() & 1 != 0)?;
        if begun {
            // SAFETY: the page's own WKWebView, an NSView; used here only, on the main thread.
            window.with_webview(|page| released(unsafe { &*page.inner().cast::<NSView>() })).map_err(|e| e.to_string())?;
        }
        Ok(begun)
    }

    /// Tell `page` that the button is up: the drag takes that event, and a page that thinks it's
    /// still down gets no `pointerdown` from the next press (every second drag would do nothing).
    /// Outside of everything, so it's no click on anything in it.
    pub fn released(page: &NSView) {
        let number = page.window().map_or(0, |w| w.windowNumber());
        let up = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            NSEventType::LeftMouseUp,
            NSPoint::new(-1.0, -1.0),
            NSEventModifierFlags::empty(),
            NSProcessInfo::processInfo().systemUptime(),
            number,
            None,
            0,
            1,
            0.0,
        );
        if let Some(up) = up {
            page.mouseUp(&up);
        }
    }

    pub fn begin(window: &NSWindow, file: &Path, pressed: bool) -> Result<bool, String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        if !pressed {
            return Ok(false);
        }
        let view = window.contentView().ok_or("the window has no content")?;
        let path = NSString::from_str(&file.to_string_lossy());
        let icon = NSWorkspace::sharedWorkspace().iconForFile(&path);
        let size = NSSize::new(ICON, ICON);
        icon.setSize(size);
        let at = window.mouseLocationOutsideOfEventStream();
        let here = view.convertPoint_fromView(at, None);
        let url = NSURL::fileURLWithPath(&path);
        let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), ProtocolObject::from_ref(&*url));
        let frame = NSRect::new(NSPoint::new(here.x - ICON / 2.0, here.y - ICON / 2.0), size);
        // SAFETY: an NSImage is what `contents` takes.
        unsafe { item.setDraggingFrame_contents(frame, Some(&icon)) };
        // The press was the web view's, some time ago: a session starts from an event as if the
        // mouse just moved with the button down.
        let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            NSEventType::LeftMouseDragged,
            at,
            NSEventModifierFlags::empty(),
            NSProcessInfo::processInfo().systemUptime(),
            window.windowNumber(),
            None,
            0,
            1,
            1.0,
        )
        .ok_or("no mouse event to start from")?;
        // SAFETY: NSObject's init.
        let source: Retained<Source> = unsafe { msg_send![super(Source::alloc(mtm).set_ivars(())), init] };
        view.beginDraggingSessionWithItems_event_source(&NSArray::from_retained_slice(&[item]), &event, ProtocolObject::from_ref(&*source));
        SOURCE.with(|s| s.replace(Some(source)));
        Ok(true)
    }
}

#[cfg(all(unix, not(any(target_os = "macos", target_os = "android", target_os = "ios"))))]
mod system {
    use std::cell::Cell;
    use std::rc::Rc;

    use gtk::prelude::*;
    use gtk::glib::translate::{ToGlibPtr, ToGlibPtrMut};
    use gtk::{gdk, gio, glib};

    use super::{Path, WebviewWindow};

    pub fn start(window: &WebviewWindow, file: &Path) -> Result<bool, String> {
        let window = window.gtk_window().map_err(|e| e.to_string())?;
        let pointer = window.display().default_seat().and_then(|s| s.pointer()).ok_or("no mouse")?;
        let pressed = window.window().is_some_and(|w| w.device_position(&pointer).3.contains(gdk::ModifierType::BUTTON1_MASK));
        if !pressed {
            return Ok(false);
        }
        // (Not `file://` before the path: a space or an é in it isn't an address, and it'd be
        // dropped without a word.)
        let uri = glib::filename_to_uri(file, None).map_err(|e| e.to_string())?;
        let targets = gtk::TargetList::new(&[]);
        targets.add_uri_targets(0);
        let context = window.drag_begin_with_coordinates(&targets, gdk::DragAction::COPY, 1, None, -1, -1).ok_or("the system didn't start it")?;
        let (kind, _) = gio::content_type_guess(Some(file), &[]);
        context.drag_set_icon_name(gio::content_type_get_generic_icon_name(&kind).as_deref().unwrap_or("text-x-generic"), 0, 0);
        // The window is asked for the file when it's dropped, and told when it's over.
        let given = window.connect_drag_data_get(move |_, _, data, _, _| {
            data.set_uris(&[uri.as_str()]);
        });
        let handlers = Rc::new(Cell::new(Some(given)));
        let ended = Rc::new(Cell::new(None));
        let own = ended.clone();
        ended.set(Some(window.connect_drag_end(move |w, _| {
            released(w.upcast_ref(), &pointer);
            for h in [handlers.take(), own.take()].into_iter().flatten() {
                w.disconnect(h);
            }
        })));
        Ok(true)
    }

    /// Tell the page in `widget` that the button is up: the drag took that event, and a page that
    /// thinks it's still down gets no `pointerdown` from the next press (every second drag did
    /// nothing). Outside of everything, so it's no click.
    fn released(widget: &gtk::Widget, pointer: &gdk::Device) {
        if let Some(page) = widget.downcast_ref::<webkit2gtk::WebView>() {
            let Some(at) = page.window() else { return };
            let mut event = gdk::Event::new(gdk::EventType::ButtonRelease);
            event.set_device(Some(pointer));
            // SAFETY: an event of this type is a GdkEventButton, which owns its window.
            unsafe {
                let e: *mut gdk::ffi::GdkEvent = event.to_glib_none_mut().0;
                let e = e.cast::<gdk::ffi::GdkEventButton>();
                (*e).window = at.to_glib_full();
                (*e).x = -1.0;
                (*e).y = -1.0;
                (*e).button = 1;
                (*e).state = gdk::ffi::GDK_BUTTON1_MASK;
            }
            page.event(&event);
        } else if let Some(inside) = widget.downcast_ref::<gtk::Container>() {
            inside.children().iter().for_each(|w| released(w, pointer));
        }
    }
}

#[cfg(target_os = "windows")]
mod system {
    use windows::Win32::System::Com::{IBindCtx, IDataObject};
    use windows::Win32::System::Ole::{DROPEFFECT_COPY, IDropSource};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::Shell::{BHID_DataObject, IShellItem, SHCreateItemFromParsingName, SHDoDragDrop};
    use windows::core::HSTRING;

    use super::{Path, WebviewWindow};

    pub fn start(window: &WebviewWindow, file: &Path) -> Result<bool, String> {
        let window = window.hwnd().map_err(|e| e.to_string())?;
        // (The right one too: for a left-handed mouse that's the first.)
        // SAFETY: only asks how the buttons are.
        let pressed = unsafe { GetAsyncKeyState(VK_LBUTTON.0.into()) < 0 || GetAsyncKeyState(VK_RBUTTON.0.into()) < 0 };
        if !pressed {
            return Ok(false);
        }
        // The Shell's own drag of a file, as Explorer's: its data, its picture, and what ends it.
        // SAFETY: on the main thread, where Tauri has OLE started; it returns once it's dropped.
        unsafe {
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(file.as_os_str()), None::<&IBindCtx>).map_err(|e| e.to_string())?;
            let data: IDataObject = item.BindToHandler(None::<&IBindCtx>, &BHID_DataObject).map_err(|e| e.to_string())?;
            SHDoDragDrop(Some(window), &data, None::<&IDropSource>, DROPEFFECT_COPY).map_err(|e| e.to_string())?;
        }
        Ok(true)
    }
}
