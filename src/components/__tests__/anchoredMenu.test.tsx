// @vitest-environment happy-dom
import { act, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dateChoiceMenuPosition,
  handleMenuArrowKeyDown,
  useAnchoredMenu,
  type ViewportBox,
} from '../menu/useAnchoredMenu';
import { DateChoiceMenu } from '../menu/DateChoiceMenu';

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(nextUi: ReactElement) {
      act(() => {
        root.render(nextUi);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('dateChoiceMenuPosition', () => {
  const viewport: ViewportBox = { width: 400, height: 600, offsetTop: 0, offsetLeft: 0 };

  it('returns margin fallback when anchor is null', () => {
    expect(dateChoiceMenuPosition(null, viewport)).toEqual({ top: 8, left: 8 });
  });

  it('places menu below anchor when space below fits', () => {
    expect(dateChoiceMenuPosition({ top: 80, bottom: 120, left: 40 }, viewport, 150, 180)).toEqual({
      top: 126,
      left: 40,
    });
  });

  it('flips above anchor when space below is short and space above is larger', () => {
    expect(dateChoiceMenuPosition({ top: 500, bottom: 540, left: 40 }, viewport, 150, 180)).toEqual({
      top: 344,
      left: 40,
    });
  });

  it('clamps inside visualViewport bounds including offsetTop and offsetLeft', () => {
    const offsetViewport: ViewportBox = { width: 320, height: 500, offsetTop: 50, offsetLeft: 20 };
    expect(
      dateChoiceMenuPosition({ top: 60, bottom: 90, left: 260 }, offsetViewport, 150, 180)
    ).toEqual({
      top: 96,
      left: 152,
    });
  });
});

describe('handleMenuArrowKeyDown', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('navigates across menuitemradio, menuitemcheckbox, and menuitem, skipping disabled items', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <button role="menuitemradio">First</button>
      <button role="menuitemcheckbox" disabled>Disabled</button>
      <button role="menuitem" aria-disabled="true">AriaDisabled</button>
      <button role="menuitemcheckbox">Middle</button>
      <button role="menuitem">Last</button>
    `;
    document.body.appendChild(container);
    const items = [...container.querySelectorAll<HTMLButtonElement>('button')];
    const [first, , , middle, last] = items;

    first.focus();
    const down = (key: string) =>
      handleMenuArrowKeyDown(
        {
          key,
          preventDefault: vi.fn(),
        } as unknown as React.KeyboardEvent<HTMLDivElement>,
        container
      );

    down('ArrowDown');
    expect(document.activeElement).toBe(middle);

    down('ArrowDown');
    expect(document.activeElement).toBe(last);

    down('ArrowDown');
    expect(document.activeElement).toBe(first);

    down('ArrowUp');
    expect(document.activeElement).toBe(last);

    down('Home');
    expect(document.activeElement).toBe(first);

    down('End');
    expect(document.activeElement).toBe(last);

    const ignoredPrevent = vi.fn();
    handleMenuArrowKeyDown(
      { key: 'Enter', preventDefault: ignoredPrevent } as unknown as React.KeyboardEvent<HTMLDivElement>,
      container
    );
    expect(ignoredPrevent).not.toHaveBeenCalled();
  });
});

describe('useAnchoredMenu', () => {
  const mounted: Array<() => void> = [];

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    vi.restoreAllMocks();
  });

  it('focuses the first enabled menuitemcheckbox/menuitemradio/menuitem on open and closes on Escape', () => {
    const onClose = vi.fn();

    function MenuHarness({ open }: { open: boolean }) {
      const anchorRef = useRef<HTMLButtonElement>(null);
      const cardRef = useRef<HTMLDivElement>(null);
      const pos = useAnchoredMenu({
        open,
        anchorRef,
        cardRef,
        menuHeight: 140,
        menuWidth: 200,
        onClose,
      });

      return (
        <div>
          <button ref={anchorRef} type="button">
            Anchor
          </button>
          {open && (
            <div ref={cardRef} role="menu" style={{ top: pos.top, left: pos.left }}>
              <button type="button" role="menuitemradio" disabled>
                Disabled radio
              </button>
              <button type="button" role="menuitemcheckbox" data-testid="first-enabled">
                Checkbox item
              </button>
              <button type="button" role="menuitem">
                Plain item
              </button>
            </div>
          )}
        </div>
      );
    }

    const view = mount(<MenuHarness open={true} />);
    mounted.push(view.unmount);

    const expected = view.container.querySelector('[data-testid="first-enabled"]');
    expect(document.activeElement).toBe(expected);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('DateChoiceMenu', () => {
  const mounted: Array<() => void> = [];

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    vi.restoreAllMocks();
  });

  it.each(['last_done', 'completed'] as const)(
    'enforces maxDate on <input type="date"> in %s mode and ignores typed future dates',
    (mode) => {
      const onDatePicked = vi.fn();
      const onClose = vi.fn();
      const anchorRef = { current: document.createElement('button') };

      const view = mount(
        <DateChoiceMenu
          open={true}
          anchorRef={anchorRef}
          active={null}
          dateValue=""
          mode={mode}
          maxDate="2026-11-28"
          onClose={onClose}
          onToday={vi.fn()}
          onYesterday={vi.fn()}
          onNoDate={vi.fn()}
          onDatePicked={onDatePicked}
        />
      );
      mounted.push(view.unmount);

      const setNativeInputValue = (el: HTMLInputElement, val: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };

      const input = view.container.querySelector<HTMLInputElement>('input[type="date"]')!;
      expect(input.max).toBe('2026-11-28');

      act(() => {
        setNativeInputValue(input, '2026-12-01');
      });
      expect(onDatePicked).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      act(() => {
        setNativeInputValue(input, '2026-11-27');
      });
      expect(onDatePicked).toHaveBeenCalledWith('2026-11-27');
      expect(onClose).toHaveBeenCalledTimes(1);
    }
  );
});
