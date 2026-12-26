import { describe, expect, it } from 'vitest';
import { extractLinks, formatLinkLabel, splitTextWithLinks } from '../linkify';

describe('splitTextWithLinks', () => {
  it('returns an empty array for empty text and a single text segment when there are no URLs', () => {
    expect(splitTextWithLinks('')).toEqual([]);
    expect(splitTextWithLinks('Plain task note with example.com bare domain')).toEqual([
      { type: 'text', text: 'Plain task note with example.com bare domain' },
    ]);
  });

  it('links http and https URLs while preserving exact text', () => {
    const input = 'Check https://tempo.bot.nu/docs and http://example.com:8080/a?b=1#top today';
    const segments = splitTextWithLinks(input);
    expect(segments).toEqual([
      { type: 'text', text: 'Check ' },
      { type: 'link', text: 'https://tempo.bot.nu/docs', href: 'https://tempo.bot.nu/docs' },
      { type: 'text', text: ' and ' },
      {
        type: 'link',
        text: 'http://example.com:8080/a?b=1#top',
        href: 'http://example.com:8080/a?b=1#top',
      },
      { type: 'text', text: ' today' },
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(input);
  });

  it('strips trailing sentence punctuation without losing it', () => {
    const cases: Array<[string, string, string]> = [
      ['See https://example.com.', 'https://example.com', '.'],
      ['Visit https://example.com/a, then go', 'https://example.com/a', ', then go'],
      ['Link: https://example.com/b;', 'https://example.com/b', ';'],
      ['Wait https://example.com/c: ok', 'https://example.com/c', ': ok'],
      ['Go https://example.com/d!', 'https://example.com/d', '!'],
      ['Really https://example.com/e?', 'https://example.com/e', '?'],
    ];
    for (const [input, expectedUrl, expectedTrailing] of cases) {
      const segments = splitTextWithLinks(input);
      const link = segments.find((s) => s.type === 'link');
      expect(link?.text).toBe(expectedUrl);
      expect(segments[segments.length - 1]).toEqual({ type: 'text', text: expectedTrailing });
      expect(segments.map((s) => s.text).join('')).toBe(input);
    }
  });

  it('keeps balanced parentheses in URLs and strips unmatched closing wrappers', () => {
    const wiki = 'Read https://en.wikipedia.org/wiki/Tempo_(music) later';
    expect(splitTextWithLinks(wiki)).toEqual([
      { type: 'text', text: 'Read ' },
      {
        type: 'link',
        text: 'https://en.wikipedia.org/wiki/Tempo_(music)',
        href: 'https://en.wikipedia.org/wiki/Tempo_(music)',
      },
      { type: 'text', text: ' later' },
    ]);

    const wrapped = '(see https://example.com/a)';
    expect(splitTextWithLinks(wrapped)).toEqual([
      { type: 'text', text: '(see ' },
      { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', text: ')' },
    ]);
  });

  it('ignores non-http(s) schemes and malformed URLs', () => {
    const input = 'Ignore javascript:alert(1) and data:text/html,hi and file:///etc/passwd';
    expect(splitTextWithLinks(input)).toEqual([{ type: 'text', text: input }]);
  });
});

describe('extractLinks', () => {
  it('returns deduplicated hrefs in order of first appearance', () => {
    const text = 'One https://example.com/a and https://example.com/b then https://example.com/a.';
    expect(extractLinks(text)).toEqual(['https://example.com/a', 'https://example.com/b']);
  });
});

describe('formatLinkLabel', () => {
  it('strips www and trailing root slash and truncates long URLs', () => {
    expect(formatLinkLabel('https://www.example.com/')).toBe('example.com');
    expect(formatLinkLabel('https://www.example.com/docs/getting-started')).toBe(
      'example.com/docs/getting-started'
    );
    const longUrl = 'https://example.com/very/long/path/that/exceeds/the/maximum/label/length';
    const label = formatLinkLabel(longUrl, 24);
    expect(label.length).toBe(24);
    expect(label.endsWith('…')).toBe(true);
  });
});
