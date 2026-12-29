// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowProgress } from '../../types/task';
import { RadialProgressRingWithTooltip } from '../RadialProgressRing';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(next: ReactElement) {
      act(() => {
        root.render(next);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}
describe('RadialProgressRing Escape', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    document.body.replaceChildren();
  });

  it('RadialProgressRingWithTooltip consumes Escape in capture phase without infinite clamping loop', () => {
    const progress: WindowProgress = {
      stage: 'in_window',
      visibleInCustom: true,
      sortScore: 0.5,
      ringFill: 0.6,
      overdueIntensity: 0,
      elapsedDays: 5,
      minDays: 3,
      maxDays: 7,
      lastDoneMs: Date.now() - 5 * 86400000,
      doneToday: false,
      detailLabel: '5d since last done (3-7d)',
      daysUntilOpen: 0,
      daysUntilMax: 2,
      nextOpenDateStr: null,
      snoozedUntil: null,
    };

    const docBubbleEscSpy = vi.fn();
    document.addEventListener('keydown', docBubbleEscSpy);
    mounted.push(() => document.removeEventListener('keydown', docBubbleEscSpy));

    const view = mount(<RadialProgressRingWithTooltip progress={progress} />);
    mounted.push(view.unmount);

    const trigger = view.container.querySelector<HTMLButtonElement>('button')!;
    act(() => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    const tooltip = document.body.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip).not.toBeNull();
    expect(tooltip.style.maxWidth).toBe('calc(100dvw - 24px)');

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();
    expect(docBubbleEscSpy).not.toHaveBeenCalled();
  });

});
