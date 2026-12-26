// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RadialProgressRing, RadialProgressRingWithTooltip } from '../RadialProgressRing';
import { ringColorForProgress } from '../radialProgressColor';
import { getWindowProgress } from '../../domain/windowProgress';
import type { Task } from '../../types/task';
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
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function makeTask(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title,
    dueAt: null,
    recurrence: null,
    completionHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});


  describe('RadialProgressRing', () => {
    it('renders steady SVG rings with stage and fill attributes across all stages without pulsing', () => {
      const rule = {
        type: 'after_completion' as const,
        intervalValue: 4,
        maxIntervalValue: 8,
        intervalUnit: 'days' as const,
      };
      const now = new Date(2026, 4, 20, 12, 0);

      const cases = [
        {
          label: 'before_min',
          task: makeTask('r-before', 'Fresh', {
            recurrence: rule,
            completionHistory: [new Date(2026, 4, 18, 12, 0).getTime()],
          }),
          expectedStage: 'before_min',
          expectedFill: '0.50',
        },
        {
          label: 'in_window',
          task: makeTask('r-win', 'Window', {
            recurrence: rule,
            completionHistory: [new Date(2026, 4, 14, 12, 0).getTime()],
          }),
          expectedStage: 'in_window',
          expectedFill: '0.50',
        },
        {
          label: 'not_done_yet',
          task: makeTask('r-never', 'Never done', {
            recurrence: rule,
            completionHistory: [],
          }),
          expectedStage: 'not_done_yet',
          expectedFill: '1.00',
        },
        {
          label: 'at_or_past_max',
          task: makeTask('r-over', 'Overdue', {
            recurrence: rule,
            completionHistory: [new Date(2026, 4, 8, 12, 0).getTime()],
          }),
          expectedStage: 'at_or_past_max',
          expectedFill: '1.00',
        },
      ];

      for (const c of cases) {
        const progress = getWindowProgress(c.task, now)!;
        const view = mount(<RadialProgressRing progress={progress} />);
        const svg = view.container.querySelector('[data-testid="radial-progress-ring"]');
        expect(svg, c.label).toBeTruthy();
        expect(svg!.getAttribute('data-stage')).toBe(c.expectedStage);
        expect(svg!.getAttribute('data-fill')).toBe(c.expectedFill);
        expect(view.container.querySelector('.animate-pulse')).toBeNull();
        view.unmount();
      }
    });

    it('uses green for both early and late in_window tasks and escalates amber -> orange -> red past max', () => {
      const rule = {
        type: 'after_completion' as const,
        intervalValue: 4,
        maxIntervalValue: 10,
        intervalUnit: 'days' as const,
      };
      const now = new Date(2026, 4, 20, 12, 0);

      const earlyInWindow = getWindowProgress(
        makeTask('g-early', 'Early green', {
          recurrence: rule,
          completionHistory: [new Date(2026, 4, 15, 12, 0).getTime()], // day 5
        }),
        now
      )!;
      expect(earlyInWindow.stage).toBe('in_window');
      expect(ringColorForProgress(earlyInWindow)).toBe('var(--progress-green)');

      const lateInWindow = getWindowProgress(
        makeTask('g-late', 'Late green', {
          recurrence: rule,
          completionHistory: [new Date(2026, 4, 11, 12, 0).getTime()], // day 9
        }),
        now
      )!;
      expect(lateInWindow.stage).toBe('in_window');
      expect(ringColorForProgress(lateInWindow)).toBe('var(--progress-green)');

      const atMax = getWindowProgress(
        makeTask('max-amber', 'At max', {
          recurrence: rule,
          completionHistory: [new Date(2026, 4, 10, 12, 0).getTime()], // day 10
        }),
        now
      )!;
      expect(ringColorForProgress(atMax)).toBe('var(--progress-amber)');

      const slightlyPastMax = getWindowProgress(
        makeTask('past-orange', 'Past max 2d', {
          recurrence: rule,
          completionHistory: [new Date(2026, 4, 8, 12, 0).getTime()], // day 12 -> 0.2 intensity
        }),
        now
      )!;
      expect(ringColorForProgress(slightlyPastMax)).toBe('var(--progress-orange)');

      const overduePastMax = getWindowProgress(
        makeTask('past-red', 'Overdue 5d', {
          recurrence: rule,
          completionHistory: [new Date(2026, 4, 5, 12, 0).getTime()], // day 15 -> 0.5 intensity
        }),
        now
      )!;
      expect(ringColorForProgress(overduePastMax)).toBe('var(--progress-overdue)');
    });

    it('shows expanded status tooltip on desktop hover, stays open when hovering tooltip, and closes on Escape', () => {
      vi.useFakeTimers();
      const now = new Date(2026, 4, 20, 12, 0);
      const task = makeTask('hover-1', 'Flush heater', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 11,
          maxIntervalValue: 13,
          intervalUnit: 'months',
        },
        completionHistory: [],
      });
      const progress = getWindowProgress(task, now)!;
      const view = mount(<RadialProgressRingWithTooltip progress={progress} />);

      const trigger = view.container.querySelector<HTMLButtonElement>('button')!;
      expect(trigger).toBeTruthy();
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeNull();

      act(() => {
        trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      });

      const tooltip = document.body.querySelector<HTMLElement>('[data-testid="ring-progress-tooltip"]');
      expect(tooltip).toBeTruthy();
      expect(tooltip!.textContent).toContain('Not done yet · every 11–13 months');

      // Moving pointer off trigger and onto tooltip keeps it open (WCAG Hoverable)
      act(() => {
        trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        tooltip!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        vi.advanceTimersByTime(200);
      });
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeTruthy();

      // Pressing Escape dismisses tooltip cleanly (WCAG Dismissible)
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeNull();
      view.unmount();
    });

    it('keeps tooltip open after mobile long-press release until dismissed, while short tap activates row', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 4, 20, 12, 0));
      const now = new Date(2026, 4, 20, 12, 0);
      const task = makeTask('touch-1', 'Change filter', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 4, 16, 12, 0).getTime()],
      });
      const progress = getWindowProgress(task, now)!;
      const onRowClick = vi.fn();

      const view = mount(
        <div onClick={onRowClick}>
          <RadialProgressRingWithTooltip progress={progress} />
        </div>
      );
      const trigger = view.container.querySelector<HTMLButtonElement>('button')!;

      // Long press >= 280ms -> tooltip opens, releasing finger keeps it open indefinitely without clicking row
      act(() => {
        const start = Object.assign(new Event('touchstart', { bubbles: true }), {
          touches: [{ clientX: 25, clientY: 25 }],
        });
        trigger.dispatchEvent(start);
        vi.advanceTimersByTime(280);
      });

      const tooltip = document.body.querySelector('[data-testid="ring-progress-tooltip"]');
      expect(tooltip).toBeTruthy();
      expect(tooltip!.textContent).toContain('Last done 4 days ago · every 3–5 days');

      act(() => {
        const end = Object.assign(new Event('touchend', { bubbles: true, cancelable: true }), {
          changedTouches: [{ clientX: 25, clientY: 25 }],
        });
        trigger.dispatchEvent(end);
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        vi.advanceTimersByTime(10000);
      });
      expect(onRowClick).not.toHaveBeenCalled();
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeTruthy();

      // Tapping outside dismisses it
      act(() => {
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
      });
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeNull();

      // Long press again -> stays open, then tapping ring button again closes it without invoking row click
      act(() => {
        const start = Object.assign(new Event('touchstart', { bubbles: true }), {
          touches: [{ clientX: 25, clientY: 25 }],
        });
        trigger.dispatchEvent(start);
        vi.advanceTimersByTime(280);
        const end = Object.assign(new Event('touchend', { bubbles: true, cancelable: true }), {
          changedTouches: [{ clientX: 25, clientY: 25 }],
        });
        trigger.dispatchEvent(end);
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        vi.advanceTimersByTime(500);
      });
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeTruthy();

      act(() => {
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeNull();
      expect(onRowClick).not.toHaveBeenCalled();

      // Short tap < 280ms when closed -> does not open tooltip and activates row click
      act(() => {
        const start = Object.assign(new Event('touchstart', { bubbles: true }), {
          touches: [{ clientX: 25, clientY: 25 }],
        });
        trigger.dispatchEvent(start);
        vi.advanceTimersByTime(50);
        const end = Object.assign(new Event('touchend', { bubbles: true, cancelable: true }), {
          changedTouches: [{ clientX: 25, clientY: 25 }],
        });
        trigger.dispatchEvent(end);
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });

      expect(onRowClick).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('[data-testid="ring-progress-tooltip"]')).toBeNull();
      view.unmount();
    });
  });

