// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('diagnostics flush', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('diagnostics flushes buffered events on pagehide and visibilitychange (hidden)', async () => {
    vi.resetModules();
    const diag = await import('../diagnostics');
    diag.initDiagnostics();

    diag.recordDiagEvent('test_before_pagehide', 'payload-1');
    expect(localStorage.getItem('tempo_diag_log_v1')).toBeNull();

    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem('tempo_diag_log_v1')).toContain('payload-1');

    diag.recordDiagEvent('test_before_hidden', 'payload-2');
    const prevState = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(localStorage.getItem('tempo_diag_log_v1')).toContain('payload-2');
    } finally {
      if (prevState) {
        Object.defineProperty(document, 'visibilityState', prevState);
      }
    }
  });
});
