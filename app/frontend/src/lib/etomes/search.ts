export interface SearchOptions {
  caseSensitive?: boolean;
  regex?: boolean;
  wholeWord?: boolean;
}

export interface SearchHit {
  path: string;
  /** Zero-based line index inside the file. */
  line: number;
  /** Match offset inside the whole file content. */
  start: number;
  end: number;
  /** The matched text, used for replace previews. */
  text: string;
  /** Full text of the matched line, used for the result list. */
  lineText: string;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Build the matcher for one query; returns null when the pattern is invalid. */
export function buildMatcher(query: string, options: SearchOptions = {}): RegExp | null {
  if (!query) return null;
  let source = options.regex ? query : escapeRegExp(query);
  if (options.wholeWord) source = `\\b(?:${source})\\b`;
  try {
    return new RegExp(source, options.caseSensitive ? 'g' : 'gi');
  } catch {
    return null;
  }
}

function lineStarts(content: string): number[] {
  const starts = [0];
  for (let i = 0; i < content.length; i += 1) {
    if (content[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineIndexAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

const MAX_HITS = 2000;

/** Find every match in one file; empty matches are skipped so replace never loops. */
export function searchFile(path: string, content: string, matcher: RegExp, limit = MAX_HITS): SearchHit[] {
  const hits: SearchHit[] = [];
  const starts = lineStarts(content);
  const re = new RegExp(matcher.source, matcher.flags.includes('g') ? matcher.flags : `${matcher.flags}g`);
  let match = re.exec(content);
  while (match !== null && hits.length < limit) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
    } else {
      const line = lineIndexAt(starts, match.index);
      const lineEnd = content.indexOf('\n', starts[line]);
      hits.push({
        path,
        line,
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
        lineText: content.slice(starts[line], lineEnd === -1 ? content.length : lineEnd),
      });
    }
    match = re.exec(content);
  }
  return hits;
}

export function searchFiles(
  files: { path: string; content: string }[],
  query: string,
  options: SearchOptions = {}
): SearchHit[] {
  const matcher = buildMatcher(query, options);
  if (!matcher) return [];
  const hits: SearchHit[] = [];
  for (const file of files) {
    for (const hit of searchFile(file.path, file.content, matcher)) {
      hits.push(hit);
      if (hits.length >= MAX_HITS) return hits;
    }
  }
  return hits;
}

/** Replace one match. For regex searches, `$1`-style references in `replacement` are expanded. */
export function replaceHit(content: string, hit: SearchHit, replacement: string, options: SearchOptions = {}): string {
  let text = replacement;
  if (options.regex) {
    const matcher = buildMatcher(hit.text, { caseSensitive: true });
    text = matcher ? hit.text.replace(new RegExp(matcher.source), replacement) : replacement;
  }
  return content.slice(0, hit.start) + text + content.slice(hit.end);
}

/** Replace every match inside one file content; returns the new content and the replaced count. */
export function replaceAllInContent(
  content: string,
  query: string,
  replacement: string,
  options: SearchOptions = {}
): { content: string; count: number } {
  const matcher = buildMatcher(query, options);
  if (!matcher) return { content, count: 0 };
  const hits = searchFile('', content, matcher);
  if (!hits.length) return { content, count: 0 };
  let next = content;
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    next = replaceHit(next, hits[i], replacement, options);
  }
  return { content: next, count: hits.length };
}
