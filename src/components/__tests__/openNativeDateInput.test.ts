// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openNativeDateInput } from '../ui/openNativeDateInput';

describe('openNativeDateInput', () => {
  let input: HTMLInputElement;

  beforeEach(() => {
    input = document.createElement('input');
    input.type = 'date';
    document.body.appendChild(input);
  });

  afterEach(() => {
    input.remove();
    vi.restoreAllMocks();
  });

  it('calls showPicker() when available without falling back to focus or click', () => {
    const showPicker = vi.fn();
    Object.defineProperty(input, 'showPicker', { configurable: true, value: showPicker });
    const focusSpy = vi.spyOn(input, 'focus');
    const clickSpy = vi.spyOn(input, 'click');

    openNativeDateInput(input);

    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(focusSpy).not.toHaveBeenCalled();
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('falls back to focus({ preventScroll: true }) and click() when showPicker() throws', () => {
    const showPicker = vi.fn(() => {
      throw new Error('NotAllowedError');
    });
    Object.defineProperty(input, 'showPicker', { configurable: true, value: showPicker });
    const focusSpy = vi.spyOn(input, 'focus');
    const clickSpy = vi.spyOn(input, 'click');

    openNativeDateInput(input);

    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to focus({ preventScroll: true }) and click() when showPicker is undefined', () => {
    Object.defineProperty(input, 'showPicker', { configurable: true, value: undefined });
    const focusSpy = vi.spyOn(input, 'focus');
    const clickSpy = vi.spyOn(input, 'click');

    openNativeDateInput(input);

    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('does nothing when passed null', () => {
    expect(() => openNativeDateInput(null)).not.toThrow();
  });
});
