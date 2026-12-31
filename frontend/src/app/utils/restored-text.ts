/**
 * Marks a change of a shared text that puts an older version of it back. Yjs
 * hands it on as the transaction's origin, and the editor's history makes it
 * a step of its own, so that Undo brings the newer version back.
 */
export const RESTORED_TEXT = Symbol('restored text');
