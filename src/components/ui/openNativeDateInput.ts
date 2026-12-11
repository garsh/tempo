/** Open a native date input. Falls back to focus and click when showPicker is missing or throws. */
export function openNativeDateInput(input: HTMLInputElement | null): void {
  if (!input) return;
  if (typeof input.showPicker === 'function') {
    try {
      input.showPicker();
      return;
    } catch {
      /* Fall back to focus + click when showPicker throws */
    }
  }
  input.focus({ preventScroll: true });
  input.click();
}
