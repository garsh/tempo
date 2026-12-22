interface TextSegment {
  text: string;
  highlighted: boolean;
}

interface NormalizedIndexMap {
  normalized: string;
  startMap: number[];
  endMap: number[];
}

const DIACRITIC_RE = /\p{Diacritic}/gu;
const WHITESPACE_RE = /\s+/;

/** Case-fold and strip combining diacritical marks after NFD decomposition. */
export function normalizeSearchText(input: string): string {
  return input.normalize('NFD').toLowerCase().replace(DIACRITIC_RE, '');
}

/** Split a trimmed, normalized query into whitespace-delimited search tokens. */
export function tokenizeSearchQuery(query: string): string[] {
  const normalized = normalizeSearchText(query).trim();
  if (!normalized) return [];
  return normalized.split(WHITESPACE_RE);
}

/**
 * Build a normalized string alongside UTF-16 start/end offset maps so matches
 * found in diacritic-stripped, case-folded text slice exact substrings of `raw`.
 */
function buildNormalizedIndexMap(raw: string): NormalizedIndexMap {
  let normalized = '';
  const startMap: number[] = [];
  const endMap: number[] = [];

  let utf16Offset = 0;
  for (const ch of raw) {
    const start = utf16Offset;
    const end = start + ch.length;
    utf16Offset = end;

    const norm = ch.normalize('NFD').toLowerCase().replace(DIACRITIC_RE, '');
    if (norm.length === 0) {
      // Absorb trailing combining marks into the preceding base character's span.
      if (endMap.length > 0) {
        endMap[endMap.length - 1] = end;
      }
      continue;
    }

    for (let i = 0; i < norm.length; i++) {
      normalized += norm[i];
      startMap.push(start);
      endMap.push(end);
    }
  }

  return { normalized, startMap, endMap };
}

function findMatchRanges(text: string, tokens: string[]): Array<[number, number]> {
  if (!text || tokens.length === 0) return [];
  const { normalized, startMap, endMap } = buildNormalizedIndexMap(text);
  if (!normalized) return [];

  const ranges: Array<[number, number]> = [];
  for (const token of tokens) {
    if (!token) continue;
    let searchFrom = 0;
    while (searchFrom <= normalized.length - token.length) {
      const idx = normalized.indexOf(token, searchFrom);
      if (idx === -1) break;
      const origStart = startMap[idx];
      const origEnd = endMap[idx + token.length - 1];
      if (origStart !== undefined && origEnd !== undefined && origEnd > origStart) {
        ranges.push([origStart, origEnd]);
      }
      searchFrom = idx + token.length;
    }
  }

  if (ranges.length === 0) return [];
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** Split `text` into contiguous plain and highlighted segments for `<mark>` rendering. */
export function splitHighlightSegments(text: string, tokens: string[]): TextSegment[] {
  if (!text) return [];
  const ranges = findMatchRanges(text, tokens);
  if (ranges.length === 0) {
    return [{ text, highlighted: false }];
  }

  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), highlighted: false });
    }
    segments.push({ text: text.slice(start, end), highlighted: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }
  return segments;
}

/**
 * Extract a short single-line window around a matched token in `notes` so CSS
 * line truncation does not hide why the task matched.
 */
export function extractNotesSnippet(
  notes: string | undefined,
  tokens: string[],
  maxLength: number = 96,
  prioritizedTokens?: string[]
): string | undefined {
  if (!notes || tokens.length === 0) return undefined;

  const lines = notes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return undefined;

  const priorityList = prioritizedTokens && prioritizedTokens.length > 0 ? prioritizedTokens : tokens;
  let chosenLine = '';
  let bestScore = -1;

  for (const line of lines) {
    const normLine = normalizeSearchText(line);
    let priorityHits = 0;
    for (const tok of priorityList) {
      if (normLine.includes(tok)) priorityHits++;
    }
    let totalHits = 0;
    for (const tok of tokens) {
      if (normLine.includes(tok)) totalHits++;
    }
    if (totalHits === 0) continue;
    const score = priorityHits * 100 + totalHits;
    if (score > bestScore) {
      bestScore = score;
      chosenLine = line;
    }
  }

  if (!chosenLine) {
    chosenLine = lines.join(' ');
  }
  if (chosenLine.length <= maxLength) {
    return chosenLine;
  }

  const priorityRanges = findMatchRanges(chosenLine, priorityList);
  const ranges = priorityRanges.length > 0 ? priorityRanges : findMatchRanges(chosenLine, tokens);
  const [matchStart, matchEnd] = ranges[0] ?? [0, 0];

  const leadContext = 24;
  let start = Math.max(0, matchStart - leadContext);
  if (start > 0) {
    // Advance past a cut leading word without skipping past the match itself.
    const nextSpace = chosenLine.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace + 1 <= matchStart) {
      start = nextSpace + 1;
    }
  }

  let end = Math.min(chosenLine.length, start + maxLength);
  if (end === chosenLine.length && chosenLine.length > maxLength) {
    start = Math.max(0, end - maxLength);
    if (start > 0) {
      const nextSpace = chosenLine.indexOf(' ', start);
      if (nextSpace !== -1 && nextSpace + 1 <= matchStart) {
        start = nextSpace + 1;
      }
    }
  }
  if (matchEnd > end) {
    end = Math.min(chosenLine.length, matchEnd);
  }

  let snippet = chosenLine.slice(start, end).trim();
  if (start > 0) snippet = `…${snippet}`;
  if (end < chosenLine.length) snippet = `${snippet}…`;
  return snippet;
}

