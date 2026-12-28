import { localSetting } from './settings';

/** What swiping a message in the list does, on a phone (Settings › General). */
export const SWIPES = ['delete', 'archive', 'move', 'unread', 'star', 'snooze', 'spam', 'none'] as const;
export type SwipeDoes = (typeof SWIPES)[number];

const oneOf = (otherwise: SwipeDoes) => (v: unknown) => ((SWIPES as readonly unknown[]).includes(v) ? (v as SwipeDoes) : otherwise);

export const [swipeLeft, setSwipeLeft] = localSetting<SwipeDoes>('ui.swipeLeft', oneOf('delete'));
export const [swipeRight, setSwipeRight] = localSetting<SwipeDoes>('ui.swipeRight', oneOf('move'));
