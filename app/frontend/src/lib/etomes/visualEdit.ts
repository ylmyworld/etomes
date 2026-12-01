import type { ProjectFile } from './types';

const EDITABLE = /\.(tsx|ts|jsx|js|html|json)$/;
const SKIP = new Set(['package.json', 'tsconfig.json']);
/** Characters that could break JSX / string literals; such edits go through the AI instead. */
const UNSAFE = /[{}<>`'"\\]/;

interface Hit {
  path: string;
  index: number;
  length: number;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findHits(files: ProjectFile[], pattern: RegExp): Hit[] {
  const hits: Hit[] = [];
  for (const file of files) {
    for (const match of file.content.matchAll(pattern)) {
      hits.push({ path: file.path, index: match.index ?? 0, length: match[0].length });
    }
  }
  return hits;
}

function pickUnique(hits: Hit[]): Hit | null {
  if (hits.length === 1) return hits[0];
  const tsx = hits.filter((h) => h.path.endsWith('.tsx'));
  return tsx.length === 1 ? tsx[0] : null;
}

/**
 * Apply an in-preview text edit directly to the source when the original text can be
 * located unambiguously. Returns null when the AI should handle the change instead.
 */
export function applyTextEdit(files: ProjectFile[], oldText: string, newText: string): ProjectFile[] | null {
  const previous = oldText.replace(/\s+/g, ' ').trim();
  const next = newText.replace(/\s+/g, ' ').trim();
  if (!previous || !next || previous === next || UNSAFE.test(next)) return null;

  const candidates = files.filter((f) => EDITABLE.test(f.path) && !SKIP.has(f.path));
  const exact = new RegExp(escapeRegExp(previous), 'g');
  let hit = pickUnique(findHits(candidates, exact));
  if (!hit) {
    const flexible = new RegExp(previous.split(' ').map(escapeRegExp).join('\\s+'), 'g');
    hit = pickUnique(findHits(candidates, flexible));
  }
  if (!hit) return null;

  const target = hit;
  return files.map((file) =>
    file.path === target.path
      ? {
          ...file,
          content: file.content.slice(0, target.index) + next + file.content.slice(target.index + target.length),
        }
      : file
  );
}
