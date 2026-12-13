export function triggerAppUpdate() {
  window.dispatchEvent(new CustomEvent('tempo:force-update'));
}
