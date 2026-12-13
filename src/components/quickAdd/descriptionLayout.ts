/**
 * A description this long no longer fits comfortably in the one-line field,
 * so the create/edit dialog switches to the expanded layout.
 */
export const LONG_DESCRIPTION_MIN_LENGTH = 100;

/** True when notes contain a line break or are long enough to need the expanded dialog. */
export function descriptionExpandsDialog(notes: string): boolean {
  if (notes.includes('\n')) return true;
  return notes.trim().length >= LONG_DESCRIPTION_MIN_LENGTH;
}
