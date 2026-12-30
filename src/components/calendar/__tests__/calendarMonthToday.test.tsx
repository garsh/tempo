// @vitest-environment happy-dom
import { act, createRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarMonthView, type CalendarMonthHandle } from '../CalendarMonthView';

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

  describe('CalendarMonthView', () => {
    it("keeps today's date distinctly highlighted when another day is selected", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 4, 20, 12, 0));

      const view = mount(
        <CalendarMonthView
          tasks={[]}
          year={2026}
          monthIndex={4}
          selectedDateStr="2026-05-15"
          expanded={true}
          onToggleExpanded={vi.fn()}
          onMonthChange={vi.fn()}
          onSelectDate={vi.fn()}
        />
      );

      const todayBtn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-05-20"]');
      const selectedBtn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-05-15"]');

      expect(todayBtn).toBeTruthy();
      expect(selectedBtn).toBeTruthy();
      expect(todayBtn!.getAttribute('aria-current')).toBe('date');
      expect(selectedBtn!.getAttribute('aria-current')).toBeNull();

      const todayNumeral = todayBtn!.querySelector('span');
      const selectedNumeral = selectedBtn!.querySelector('span');

      expect(todayNumeral!.className).toContain('bg-accent-soft');
      expect(todayNumeral!.className).toContain('ring-1');
      expect(todayNumeral!.className).toContain('text-accent');
      expect(todayNumeral!.className).not.toContain('bg-accent text-white');

      expect(selectedNumeral!.className).toContain('bg-accent');
      expect(selectedNumeral!.className).toContain('text-white');

      view.unmount();
    });

    it('cancels pending releasePull animation frames on unmount', () => {
      const queuedFrames = new Map<number, FrameRequestCallback>();
      let nextFrameId = 1;
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        const id = nextFrameId++;
        queuedFrames.set(id, cb);
        return id;
      });
      const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        queuedFrames.delete(id);
      });

      const ref = createRef<CalendarMonthHandle>();
      const view = mount(
        <CalendarMonthView
          ref={ref}
          tasks={[]}
          year={2026}
          monthIndex={4}
          selectedDateStr="2026-05-15"
          expanded={true}
          onToggleExpanded={vi.fn()}
          onMonthChange={vi.fn()}
          onSelectDate={vi.fn()}
        />
      );

      const commit = vi.fn();
      act(() => {
        ref.current!.releasePull(commit);
      });
      expect(rafSpy).toHaveBeenCalledTimes(1);

      view.unmount();
      expect(cancelSpy).toHaveBeenCalled();

      for (const cb of Array.from(queuedFrames.values())) {
        cb(16);
      }
      expect(commit).not.toHaveBeenCalled();

      rafSpy.mockRestore();
      cancelSpy.mockRestore();
    });
  });
