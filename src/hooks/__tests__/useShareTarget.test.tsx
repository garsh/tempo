// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shareMocks = vi.hoisted(() => ({
  takeSharedText: vi.fn(async (): Promise<string | null> => null),
}));

vi.mock('../../pwa/shareText', () => ({
  takeSharedText: shareMocks.takeSharedText,
}));

import { useShareTarget } from '../useShareTarget';

describe('useShareTarget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('consumes shared text and strips share query params while preserving unrelated params', async () => {
    window.history.replaceState({}, '', '/?share=1&title=Foo&text=Bar&url=https://example.com&keep=yes');
    shareMocks.takeSharedText.mockResolvedValueOnce('Buy paint');
    const onSharedText = vi.fn();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    function Harness() {
      useShareTarget(onSharedText);
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
      await Promise.resolve();
    });

    expect(onSharedText).toHaveBeenCalledWith('Buy paint');
    expect(window.location.search).toBe('?keep=yes');

    act(() => root.unmount());
    container.remove();
  });

  it('does not invoke callback when no payload is stashed or when unmounted before resolution', async () => {
    const onEmpty = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    function Harness({ cb }: { cb: (text: string) => void }) {
      useShareTarget(cb);
      return null;
    }

    await act(async () => {
      root.render(<Harness cb={onEmpty} />);
      await Promise.resolve();
    });
    expect(onEmpty).not.toHaveBeenCalled();

    let resolveLate!: (v: string | null) => void;
    shareMocks.takeSharedText.mockReturnValueOnce(
      new Promise<string | null>((res) => {
        resolveLate = res;
      })
    );
    const onLate = vi.fn();
    const container2 = document.createElement('div');
    document.body.appendChild(container2);
    const root2: Root = createRoot(container2);
    act(() => {
      root2.render(<Harness cb={onLate} />);
    });
    act(() => root2.unmount());
    await act(async () => {
      resolveLate('Late shared text');
      await Promise.resolve();
    });
    expect(onLate).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
    container2.remove();
  });
});
