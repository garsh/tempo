export type ReadableStorage = Pick<Storage, 'getItem'>;
export type WritableStorage = Pick<Storage, 'setItem'>;
export type RemovableStorage = Pick<Storage, 'removeItem'>;

/** Read a value from `localStorage` (or a custom storage), returning `null` when unavailable or throwing. */
export function readLocalStorage(key: string, storage?: ReadableStorage): string | null {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    return target ? target.getItem(key) : null;
  } catch {
    return null;
  }
}

/** Write a value to `localStorage` (or a custom storage), ignoring private-mode or quota errors. */
export function writeLocalStorage(key: string, value: string, storage?: WritableStorage): void {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    target?.setItem(key, value);
  } catch {
    /* private mode / unavailable storage */
  }
}

/** Remove a key from `localStorage` (or a custom storage), ignoring storage access errors. */
export function removeLocalStorage(key: string, storage?: RemovableStorage): void {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    target?.removeItem(key);
  } catch {
    /* private mode / unavailable storage */
  }
}
