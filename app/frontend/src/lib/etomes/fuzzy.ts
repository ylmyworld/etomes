export type MatchRange = [number, number];

export interface FuzzyResult {
  score: number;
  ranges: MatchRange[];
}

/**
 * Lightweight fuzzy matcher. Each whitespace-separated token must match either as a
 * substring (scored higher) or as an in-order character subsequence with limited gaps.
 */
export function fuzzyMatch(text: string, query: string): FuzzyResult | null {
  const hay = text.toLowerCase();
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || !hay) return null;

  let score = 0;
  const ranges: MatchRange[] = [];
  for (const token of tokens) {
    const idx = hay.indexOf(token);
    if (idx >= 0) {
      score += 100 + token.length * 4 - Math.min(idx, 200) / 10;
      ranges.push([idx, idx + token.length]);
      continue;
    }
    let pos = 0;
    let gaps = 0;
    let started = false;
    const local: MatchRange[] = [];
    for (const ch of token) {
      const found = hay.indexOf(ch, pos);
      if (found < 0) return null;
      if (started) gaps += found - pos;
      started = true;
      local.push([found, found + 1]);
      pos = found + 1;
    }
    if (gaps > token.length * 12) return null;
    score += 40 + token.length * 2 - gaps;
    ranges.push(...local);
  }

  ranges.sort((a, b) => a[0] - b[0]);
  const merged: MatchRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return { score, ranges: merged };
}
