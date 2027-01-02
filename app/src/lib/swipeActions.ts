import { localSetting } from './settings';
import { platform } from './platform';
import { computerSwipe, savedSwipe, type PhoneSwipeAction, type SwipeAction } from './swipe';

// What swiping a row of the message list does (Settings › Keyboard and trackpad › Trackpad):
// whether it does anything, what each way does. On this
// computer, like the other choices of the window. On a phone, what a finger's swipe does
// (Settings › General): the same choice, with more to choose from.

/** On by default only on a Mac, where swiping a message is what people expect. Settings turns it
 *  on elsewhere. (On Windows a swipe acts the moment its bar is full, as nothing says when the
 *  fingers lift, which is easy to do by accident.) */
export const [swipeOn, setSwipeOn] = localSetting<boolean>('ui.swipeOn', (raw) => (typeof raw === 'boolean' ? raw : platform === 'macos'));
const [savedLeft, setSwipeLeft] = localSetting<PhoneSwipeAction | null>('ui.swipeLeft', savedSwipe);
const [savedRight, setSwipeRight] = localSetting<PhoneSwipeAction | null>('ui.swipeRight', savedSwipe);
export { setSwipeLeft, setSwipeRight };
export const swipeLeft = (): SwipeAction => computerSwipe(savedLeft(), 'trash');
export const swipeRight = (): SwipeAction => computerSwipe(savedRight(), 'read');
export const phoneSwipeLeft = (): PhoneSwipeAction => savedLeft() ?? 'trash';
export const phoneSwipeRight = (): PhoneSwipeAction => savedRight() ?? 'move';

/** The wheel's sideways sign follows the system's scrolling direction, not the fingers': a Mac's
 *  "natural" scrolling moves the content with them, and so does a touchpad on Linux often
 *  enough, but Windows starts the other way. When the row moves against the fingers this turns
 *  the swipe round. Kept on this computer only (it's about its touchpad). */
export const [swipeFlip, setSwipeFlip] = localSetting<boolean>('ui.swipeFlip', (raw) => (typeof raw === 'boolean' ? raw : platform === 'windows'));
