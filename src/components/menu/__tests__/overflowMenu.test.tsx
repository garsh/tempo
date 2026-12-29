// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OverflowMenu } from '../OverflowMenu';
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
describe('OverflowMenu', () => {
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

  it('OverflowMenu supports arrow keys, Home/End, maxHeight scroll clamping, and focus restoration on Escape', () => {
    const anchorBtn = document.createElement('button');
    anchorBtn.textContent = 'More';
    document.body.appendChild(anchorBtn);
    anchorBtn.focus();
    const anchorRect = new DOMRect(100, 100, 32, 32);

    const onClose = vi.fn();
    const view = mount(
      <OverflowMenu
        open={true}
        anchor={anchorRect}
        showDetails={false}
        hideCompleted={false}
        showOverdue={true}
        showUndated={true}
        onClose={onClose}
        onToggleDetails={vi.fn()}
        onToggleHideCompleted={vi.fn()}
        onToggleShowOverdue={vi.fn()}
        onToggleShowUndated={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    const menu = view.container.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.style.maxHeight).toBeTruthy();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemcheckbox"]'));
    const enabledItems = items.filter((item) => !item.disabled);
    const undoItem = items.find((item) => item.dataset.testid === 'overflow-undo');
    expect(undoItem?.disabled).toBe(true);
    expect(undoItem?.textContent).toBe('Undo');
    expect(document.activeElement).toBe(enabledItems[0]);
    expect(document.activeElement).not.toBe(undoItem);

    act(() => {
      enabledItems[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(enabledItems[1]);

    act(() => {
      enabledItems[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(enabledItems[enabledItems.length - 1]);

    act(() => {
      enabledItems[enabledItems.length - 1].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
    });
    expect(document.activeElement).toBe(enabledItems[0]);

    act(() => {
      enabledItems[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(enabledItems[enabledItems.length - 1]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchorBtn);
  });

  it('enables the More menu Undo row when a label is set', () => {
    const onUndo = vi.fn();
    const onClose = vi.fn();
    const view = mount(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={false}
        hideCompleted={false}
        showOverdue={false}
        showUndated={true}
        toggleMode="none"
        onClose={onClose}
        onToggleDetails={vi.fn()}
        onToggleHideCompleted={vi.fn()}
        onToggleShowOverdue={vi.fn()}
        onToggleShowUndated={vi.fn()}
        undoLabel='Deleted "Buy milk"'
        onUndo={onUndo}
      />
    );
    mounted.push(view.unmount);

    const items = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const undoItem = items.find((item) => item.dataset.testid === 'overflow-undo')!;
    expect(undoItem.disabled).toBe(false);
    expect(undoItem.textContent).toBe('Undo · Deleted "Buy milk"');
    expect(items).toHaveLength(1);

    act(() => {
      undoItem.click();
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders OverflowMenu checkbox items for Tasks and Calendar modes with last-source guard', () => {
    const onClose = vi.fn();
    const onToggleDetails = vi.fn();
    const onToggleHideCompleted = vi.fn();
    const onToggleShowOverdue = vi.fn();
    const onToggleShowDated = vi.fn();
    const onToggleShowRecurring = vi.fn();
    const onToggleShowUndated = vi.fn();

    const view = mount(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={true}
        hideCompleted={false}
        showOverdue={false}
        showDated={true}
        showRecurring={true}
        showUndated={true}
        toggleMode="custom"
        onClose={onClose}
        onToggleDetails={onToggleDetails}
        onToggleHideCompleted={onToggleHideCompleted}
        onToggleShowOverdue={onToggleShowOverdue}
        onToggleShowDated={onToggleShowDated}
        onToggleShowRecurring={onToggleShowRecurring}
        onToggleShowUndated={onToggleShowUndated}
      />
    );
    mounted.push(view.unmount);

    const checkboxItems = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    expect(checkboxItems.map((el) => el.textContent?.trim())).toEqual([
      'Details',
      'Calendar',
      'Recurring',
      'Soon',
      'Overdue',
      'Completed',
    ]);
    expect(checkboxItems.map((el) => el.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
    ]);
    for (const el of checkboxItems) {
      expect(el.textContent).not.toMatch(/\b(Show|Hide)\b/);
    }
    expect(view.container.textContent).not.toContain('Search');
    expect(view.container.textContent).not.toContain('Update App');
    expect(view.container.textContent).not.toContain('Settings');

    act(() => checkboxItems[0].click());
    expect(onToggleDetails).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[1].click());
    expect(onToggleShowDated).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[2].click());
    expect(onToggleShowRecurring).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[3].click());
    expect(onToggleShowUndated).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[4].click());
    expect(onToggleShowOverdue).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[5].click());
    expect(onToggleHideCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Only Soon left on -> Soon checkbox is disabled while others remain enabled
    view.rerender(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={false}
        hideCompleted={true}
        showOverdue={true}
        showDated={false}
        showRecurring={false}
        showUndated={true}
        toggleMode="custom"
        onClose={onClose}
        onToggleDetails={onToggleDetails}
        onToggleHideCompleted={onToggleHideCompleted}
        onToggleShowOverdue={onToggleShowOverdue}
        onToggleShowDated={onToggleShowDated}
        onToggleShowRecurring={onToggleShowRecurring}
        onToggleShowUndated={onToggleShowUndated}
      />
    );
    const rerenderedItems = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    expect(rerenderedItems.map((el) => el.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'true',
      'false',
    ]);
    expect(rerenderedItems[3].disabled).toBe(true);
    expect(rerenderedItems[1].disabled).toBe(false);

    // Pure Calendar mode omits Calendar/Recurring/Soon toggles
    view.rerender(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={true}
        hideCompleted={false}
        showOverdue={true}
        showUndated={true}
        toggleMode="calendar"
        onClose={onClose}
        onToggleDetails={onToggleDetails}
        onToggleHideCompleted={onToggleHideCompleted}
        onToggleShowOverdue={onToggleShowOverdue}
        onToggleShowUndated={onToggleShowUndated}
      />
    );
    const calItems = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    expect(calItems.map((el) => el.textContent?.trim())).toEqual([
      'Details',
      'Completed',
      'Overdue',
    ]);
  });
});
