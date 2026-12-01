/**
 * The two hold-to-act keys, kept DOM-free so tests can drive them.
 * Space pans the photo (graphics-software style); \ shows the original
 * (Lightroom's before/after key).
 */

/** What has focus, as far as Space is concerned. */
export type FocusKind = 'text' | 'button' | 'slider' | 'other';

export type SpaceAction = {
  /** hold Space to pan the photo */
  pan: boolean;
  /** swallow the key so the page or a panel does not scroll */
  prevent: boolean;
};

/**
 * Holding Space pans the photo — except over a control that owns Space itself:
 * a text field types it, a button activates on it. A focused slider does nothing
 * with Space, so it only keeps the panel from scrolling.
 */
export function spaceAction(focus: FocusKind, editorVisible: boolean): SpaceAction {
  if (!editorVisible) return { pan: false, prevent: false };
  if (focus === 'slider') return { pan: false, prevent: true };
  if (focus !== 'other') return { pan: false, prevent: false };
  return { pan: true, prevent: true };
}

/** `\`, Lightroom's before/after key. */
export const isCompareKey = (e: { key: string; code: string }): boolean => e.key === '\\' || e.code === 'Backslash';
