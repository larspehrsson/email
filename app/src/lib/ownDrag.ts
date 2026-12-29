/** Whether what's dragged over the window is an attachment of a message shown here, by its path:
 *  the file `drag_attachment` (lib.rs) wrote for the drag, in its folder `<message>-<index>-dragged`. */
export const isOwnDrag = (paths: string[]): boolean => paths.length > 0 && paths.every((p) => /[\\/]attachments[\\/]\d+-\d+-dragged[\\/][^\\/]+$/.test(p));
