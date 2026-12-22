import { useSyncExternalStore } from 'react';

let pwaUpdateWaiting = false;
const listeners = new Set<() => void>();

export function isPwaUpdateWaiting(): boolean {
  return pwaUpdateWaiting;
}

export function setPwaUpdateWaiting(waiting: boolean): void {
  if (pwaUpdateWaiting === waiting) return;
  pwaUpdateWaiting = waiting;
  for (const listener of listeners) {
    listener();
  }
}

function subscribePwaUpdateWaiting(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePwaUpdateWaiting(): boolean {
  return useSyncExternalStore(
    subscribePwaUpdateWaiting,
    isPwaUpdateWaiting,
    isPwaUpdateWaiting
  );
}

export function triggerAppUpdate(): void {
  window.dispatchEvent(new CustomEvent('tempo:force-update'));
}
