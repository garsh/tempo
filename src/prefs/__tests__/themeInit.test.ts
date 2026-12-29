// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyTheme } from '../theme';
import { PREFS_STORAGE_KEY, resetPrefsCache } from '../prefs';
import themeInitCode from '../../../public/theme-init.js?raw';

describe('theme-init.js', () => {
  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
  });

  afterEach(() => {
    localStorage.removeItem(PREFS_STORAGE_KEY);
    resetPrefsCache();
    document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
    delete document.documentElement.dataset.theme;
  });

  it('theme-init.js syncs theme-color metas early while preserving data-media so applyTheme("system") restores them', () => {
    const lightMeta = document.createElement('meta');
    lightMeta.name = 'theme-color';
    lightMeta.setAttribute('media', '(prefers-color-scheme: light)');
    lightMeta.content = '#f2f4f9';

    const darkMeta = document.createElement('meta');
    darkMeta.name = 'theme-color';
    darkMeta.setAttribute('media', '(prefers-color-scheme: dark)');
    darkMeta.content = '#000000';

    document.head.append(lightMeta, darkMeta);
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }));

    new Function(themeInitCode)();

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(lightMeta.getAttribute('data-media')).toBe('(prefers-color-scheme: light)');
    expect(darkMeta.getAttribute('data-media')).toBe('(prefers-color-scheme: dark)');
    expect(lightMeta.hasAttribute('media')).toBe(false);
    expect(darkMeta.hasAttribute('media')).toBe(false);
    expect(lightMeta.content).toBe('#000000');
    expect(darkMeta.content).toBe('#000000');

    applyTheme('system', document);
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(lightMeta.getAttribute('media')).toBe('(prefers-color-scheme: light)');
    expect(darkMeta.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
  });
});
