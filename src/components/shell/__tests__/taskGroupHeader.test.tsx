// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskGroupHeader } from '../TaskGroupHeader';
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

describe('TaskGroupHeader', () => {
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

  it('TaskGroupHeader renders flush-left title before a far-right chevron that rotates when expanded', () => {
    const collapsedView = mount(
      <TaskGroupHeader label="Today" collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(collapsedView.unmount);

    const collapsedBtn = collapsedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(collapsedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(collapsedBtn.textContent).toBe('Today');
    expect(collapsedBtn.className).toContain('justify-between');
    expect(collapsedBtn.children[0]?.tagName.toLowerCase()).toBe('span');
    expect(collapsedBtn.children[1]?.tagName.toLowerCase()).toBe('svg');
    const collapsedIconClass = collapsedBtn.children[1]?.getAttribute('class') ?? '';
    expect(collapsedIconClass).not.toContain('rotate-180');

    const onExpandedToggle = vi.fn();
    const expandedView = mount(
      <TaskGroupHeader label="Completed" collapsed={false} onToggle={onExpandedToggle} />
    );
    mounted.push(expandedView.unmount);

    const expandedWrapper = expandedView.container.firstElementChild as HTMLElement;
    expect(expandedWrapper.tagName.toLowerCase()).toBe('div');
    expect(expandedWrapper.className).toContain('justify-between');
    expect(expandedWrapper.children[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(expandedWrapper.children[0]?.textContent).toBe('Completed');

    const expandedBtn = expandedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(expandedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(expandedBtn.textContent).toBe('Completed');
    expect(expandedBtn.className).toContain('justify-end');
    expect(expandedBtn.className).toContain('left-[45px]');
    expect(expandedBtn.className).toContain('sm:left-[49px]');
    expect(expandedBtn.className).toContain('desktop:left-[47px]');
    expect(expandedBtn.className).toContain('right-0');
    const expandedIcon = expandedBtn.querySelector('svg');
    expect(expandedIcon?.getAttribute('class') ?? '').toContain('rotate-180');

    act(() => expandedWrapper.click());
    expect(onExpandedToggle).not.toHaveBeenCalled();
    act(() => expandedBtn.click());
    expect(onExpandedToggle).toHaveBeenCalledTimes(1);

    const staticView = mount(
      <TaskGroupHeader label="Today" collapsible={false} />
    );
    mounted.push(staticView.unmount);
    expect(staticView.container.textContent).toBe('Today');
    expect(staticView.container.querySelector('button')).toBeNull();
    expect(staticView.container.querySelector('[aria-expanded]')).toBeNull();
    expect(staticView.container.querySelector('svg')).toBeNull();
  });

  it('TaskGroupHeader renders a closed tray surface and count pill when collapsed with count', () => {
    const collapsedView = mount(
      <TaskGroupHeader label="Soon" count={4} collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(collapsedView.unmount);

    const collapsedBtn = collapsedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(collapsedBtn.getAttribute('aria-label')).toBe('Soon (4)');
    expect(collapsedBtn.className).toContain('bg-elevated');
    expect(collapsedBtn.className).toContain('desktop:bg-field');
    expect(collapsedBtn.className).toContain('border-line');
    expect(collapsedBtn.className).not.toContain('border-transparent');
    const countPill = collapsedBtn.querySelector<HTMLElement>('[data-testid="task-group-count"]')!;
    expect(countPill.textContent).toBe('4');
    expect(countPill.className).toContain('bg-accent-hover');
    expect(countPill.className).toContain('text-white');
    expect(countPill.className).toContain('font-bold');

    const emptyView = mount(
      <TaskGroupHeader label="Today" count={0} collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(emptyView.unmount);

    const emptyPill = emptyView.container.querySelector<HTMLElement>('[data-testid="task-group-count"]')!;
    expect(emptyPill.textContent).toBe('0');
    expect(emptyPill.className).toContain('bg-secondary');
    expect(emptyPill.className).toContain('text-white');

    const overdueView = mount(
      <TaskGroupHeader label="Overdue" count={2} tone="overdue" collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(overdueView.unmount);

    const overduePill = overdueView.container.querySelector<HTMLElement>('[data-testid="task-group-count"]')!;
    expect(overduePill.textContent).toBe('2');
    expect(overduePill.className).toContain('bg-overdue');
    expect(overduePill.className).toContain('text-white');

    const expandedView = mount(
      <TaskGroupHeader label="Soon" count={4} collapsed={false} onToggle={vi.fn()} />
    );
    mounted.push(expandedView.unmount);

    const expandedWrapper = expandedView.container.firstElementChild as HTMLElement;
    const expandedBtn = expandedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(expandedBtn.hasAttribute('aria-label')).toBe(false);
    expect(expandedWrapper.querySelector('[data-testid="task-group-count"]')).toBeNull();
    expect(expandedWrapper.className).toContain('border-transparent');
    expect(expandedWrapper.className).not.toContain('border-line');
    expect(expandedWrapper.className).not.toContain('bg-elevated');
  });
});
