interface LinkSegment {
  type: 'text' | 'link';
  text: string;
  href?: string;
}

const HTTP_URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?]$/;
const CLOSING_TO_OPENING: Record<string, string> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

function countChar(str: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) count++;
  }
  return count;
}

function trimTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let end = raw.length;
  while (end > 0) {
    const candidate = raw.slice(0, end);
    const last = candidate[end - 1];
    if (TRAILING_PUNCT_RE.test(last)) {
      end--;
      continue;
    }
    const opener = CLOSING_TO_OPENING[last];
    if (opener && countChar(candidate, last) > countChar(candidate, opener)) {
      end--;
      continue;
    }
    break;
  }
  return {
    url: raw.slice(0, end),
    trailing: raw.slice(end),
  };
}

function validateHttpUrl(candidate: string): string | null {
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Split plain text into contiguous `'text'` and validated HTTP(S) `'link'` segments.
 * Preserves all original characters so joining `segment.text` always reproduces `text`.
 */
export function splitTextWithLinks(text: string): LinkSegment[] {
  if (!text) return [];

  const segments: LinkSegment[] = [];
  let cursor = 0;
  let foundLink = false;

  HTTP_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTTP_URL_RE.exec(text)) !== null) {
    const matchStart = match.index;
    const rawMatch = match[0];
    const { url, trailing } = trimTrailingPunctuation(rawMatch);
    const href = validateHttpUrl(url);
    if (!href) continue;

    foundLink = true;
    if (matchStart > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, matchStart) });
    }
    segments.push({ type: 'link', text: url, href });
    cursor = matchStart + url.length;

    // Keep stripped trailing punctuation contiguous with whatever follows.
    if (trailing.length > 0 && HTTP_URL_RE.lastIndex === matchStart + rawMatch.length) {
      // Leave `cursor` before `trailing` so it joins the next text segment.
    }
  }

  if (!foundLink) {
    return [{ type: 'text', text }];
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) });
  }
  return segments;
}

/** Extract deduplicated validated HTTP(S) URLs from text in order of first appearance. */
export function extractLinks(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const links: string[] = [];
  for (const seg of splitTextWithLinks(text)) {
    if (seg.type === 'link' && seg.href && !seen.has(seg.href)) {
      seen.add(seg.href);
      links.push(seg.href);
    }
  }
  return links;
}

/** Format an HTTP(S) URL into a compact display label for link chips. */
export function formatLinkLabel(href: string, maxLength = 42): string {
  try {
    const parsed = new URL(href);
    const host = parsed.hostname.replace(/^www\./, '');
    const rawPath = parsed.pathname === '/' && !parsed.search && !parsed.hash ? '' : parsed.pathname;
    let decodedPath = rawPath;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      /* keep raw path when percent-encoding is malformed */
    }
    const label = `${host}${decodedPath}${parsed.search}${parsed.hash}`;
    return label.length > maxLength ? `${label.slice(0, maxLength - 1)}…` : label;
  } catch {
    return href.length > maxLength ? `${href.slice(0, maxLength - 1)}…` : href;
  }
}
