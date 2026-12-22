// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickAddSheet } from '../quickAdd/QuickAddSheet';
import { TaskSearchView } from '../search/TaskSearchView';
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

function installMockVisualViewport(initialHeight: number) {
  const listeners = new Map<string, Set<EventListener>>();
  const vv = {
    width: 390,
    height: initialHeight,
    offsetTop: 0,
    offsetLeft: 0,
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      listeners.get(type)?.delete(cb);
    }),
    dispatch(type: string) {
      const event = new Event(type);
      for (const cb of listeners.get(type) ?? []) cb(event);
    },
  };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  return vv;
}

function installMockVirtualKeyboard(initialHeight: number) {
  const listeners = new Map<string, Set<EventListener>>();
  const vk = {
    overlaysContent: false,
    boundingRect: { height: initialHeight },
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      listeners.get(type)?.delete(cb);
    }),
    dispatch(type: string) {
      const event = new Event(type);
      for (const cb of listeners.get(type) ?? []) cb(event);
    },
  };
  Object.defineProperty(navigator, 'virtualKeyboard', { configurable: true, value: vk });
  return vk;
}

describe('QuickAddSheet VisualViewport keyboard tracking (Item N)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    delete (navigator as { virtualKeyboard?: unknown }).virtualKeyboard;
  });

  it('does not fabricate a fallback keyboard inset when visualViewport reports activeInset === 0', () => {
    installMockVisualViewport(800);
    const view = mount(
      createElement(QuickAddSheet, { isOpen: true, onSave: vi.fn(), onClose: vi.fn() })
    );

    const dialog = view.container.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.style.maxHeight).toBe(
      'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))'
    );

    view.unmount();
  });

  it('applies keyboardInset when visualViewport shrinks >100px and clears it back to 0 when dismissed', () => {
    const vv = installMockVisualViewport(800);
    const view = mount(
      createElement(QuickAddSheet, { isOpen: true, onSave: vi.fn(), onClose: vi.fn() })
    );

    const dialog = view.container.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.style.maxHeight).toBe(
      'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))'
    );

    vv.height = 500;
    act(() => {
      vv.dispatch('resize');
    });
    expect(dialog.style.maxHeight).toBe('calc(100dvh - 300px - max(24px, env(safe-area-inset-top)))');

    vv.height = 800;
    act(() => {
      vv.dispatch('resize');
    });
    expect(dialog.style.maxHeight).toBe(
      'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))'
    );

    view.unmount();
  });

  it('applies keyboardInset bottom offset in expanded QuickAddSheet mode and clears it when dismissed', () => {
    const vv = installMockVisualViewport(800);
    const task: Task = {
      id: 'task-1',
      title: 'Long task',
      notes: 'Line 1\nLine 2',
      dueAt: null,
      completedAt: null,
      recurrence: null,
      completionHistory: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const view = mount(
      createElement(QuickAddSheet, { isOpen: true, onSave: vi.fn(), onClose: vi.fn(), initialTask: task })
    );

    const dialog = view.container.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.style.bottom).toBe('');

    vv.height = 500;
    act(() => {
      vv.dispatch('resize');
    });
    expect(dialog.style.bottom).toBe('300px');
    expect(dialog.style.paddingBottom).toBe('0px');

    vv.height = 800;
    act(() => {
      vv.dispatch('resize');
    });
    expect(dialog.style.bottom).toBe('');

    view.unmount();
  });

  it('uses bg-scrim and hover-pointer-scoped backdrop-blur on QuickAddSheet backdrop', () => {
    installMockVisualViewport(800);
    const view = mount(
      createElement(QuickAddSheet, { isOpen: true, onSave: vi.fn(), onClose: vi.fn() })
    );

    const dismissButton = view.container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!;
    const classNameParts = dismissButton.className.split(/\s+/);

    expect(classNameParts).toContain('bg-scrim');
    expect(classNameParts).toContain('hover-pointer:backdrop-blur-[2px]');
    expect(classNameParts).not.toContain('backdrop-blur-[2px]');
    expect(classNameParts).not.toContain('bg-black/40');

    view.unmount();
  });

  it('tracks navigator.virtualKeyboard geometrychange when visualViewport height stays full in overlays-content mode', () => {
    installMockVisualViewport(800);
    const vk = installMockVirtualKeyboard(0);
    const view = mount(
      createElement(QuickAddSheet, { isOpen: true, onSave: vi.fn(), onClose: vi.fn() })
    );

    const dialog = view.container.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.style.maxHeight).toBe(
      'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))'
    );

    vk.boundingRect = { height: 320 };
    act(() => {
      vk.dispatch('geometrychange');
    });
    expect(dialog.style.maxHeight).toBe('calc(100dvh - 320px - max(24px, env(safe-area-inset-top)))');

    vk.boundingRect = { height: 0 };
    act(() => {
      vk.dispatch('geometrychange');
    });
    expect(dialog.style.maxHeight).toBe(
      'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))'
    );

    view.unmount();
  });
});

describe('TaskSearchView keyboard inset tracking', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    delete (navigator as { virtualKeyboard?: unknown }).virtualKeyboard;
  });

  function makeSearchProps(embedded: boolean) {
    return {
      embedded,
      tasks: [] as Task[],
      query: '',
      onQueryChange: vi.fn(),
      onClose: vi.fn(),
      showDetails: true,
      onJumpToDate: vi.fn(),
      onComplete: vi.fn(),
      onUncomplete: vi.fn(),
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onMoveToSoon: vi.fn(),
      onRequestChangeDate: vi.fn(),
      onRequestLogDate: vi.fn(),
      onRequestSnooze: vi.fn(),
      onRequestSkipOccurrence: vi.fn(),
      onRequestDelete: vi.fn(),
    };
  }

  it('adds keyboardInset bottom padding to TaskSearchView scroll container when not embedded', () => {
    const vv = installMockVisualViewport(800);
    const view = mount(createElement(TaskSearchView, makeSearchProps(false)));

    const scrollContainer = view.container.querySelector('[data-testid="search-results"]')!.parentElement as HTMLElement;
    expect(scrollContainer.style.paddingBottom).toBe('');

    vv.height = 500;
    act(() => {
      vv.dispatch('resize');
    });
    expect(scrollContainer.style.paddingBottom).toBe('calc(5rem + 300px)');

    vv.height = 800;
    act(() => {
      vv.dispatch('resize');
    });
    expect(scrollContainer.style.paddingBottom).toBe('');

    view.unmount();

    const embeddedView = mount(createElement(TaskSearchView, makeSearchProps(true)));
    const embeddedScrollContainer = embeddedView.container.querySelector('[data-testid="search-results"]')!.parentElement as HTMLElement;

    vv.height = 500;
    act(() => {
      vv.dispatch('resize');
    });
    expect(embeddedScrollContainer.style.paddingBottom).toBe('');

    embeddedView.unmount();
  });

  it('tracks navigator.virtualKeyboard geometrychange on non-embedded TaskSearchView when visualViewport stays full', () => {
    installMockVisualViewport(800);
    const vk = installMockVirtualKeyboard(0);
    const view = mount(createElement(TaskSearchView, makeSearchProps(false)));

    const scrollContainer = view.container.querySelector('[data-testid="search-results"]')!.parentElement as HTMLElement;
    expect(scrollContainer.style.paddingBottom).toBe('');

    vk.boundingRect = { height: 320 };
    act(() => {
      vk.dispatch('geometrychange');
    });
    expect(scrollContainer.style.paddingBottom).toBe('calc(5rem + 320px)');

    vk.boundingRect = { height: 0 };
    act(() => {
      vk.dispatch('geometrychange');
    });
    expect(scrollContainer.style.paddingBottom).toBe('');

    view.unmount();
  });
});
