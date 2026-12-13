import { useLayoutEffect, useRef } from 'react';

/**
 * Latest value for event handlers and effects.
 * The ref is updated after render, before passive effects, so render stays free of ref writes.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
