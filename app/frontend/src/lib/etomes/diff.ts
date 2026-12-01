import type { ProjectFile } from './types';

export type DiffRowType = 'context' | 'add' | 'remove' | 'gap';

export interface DiffRow {
  type: DiffRowType;
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface FileDiff {
  path: string;
  status: 'added' | 'modified' | 'removed';
  additions: number;
  deletions: number;
  rows: DiffRow[];
  /** True when the file was too large for an exact LCS and is shown as a full replacement. */
  approximate: boolean;
}

const MAX_CELLS = 2_500_000;
const CONTEXT = 3;

const splitLines = (content?: string): string[] => (content ? content.split('\n') : []);

function lineDiff(a: string[], b: string[]): { rows: DiffRow[]; approximate: boolean } {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const rows: DiffRow[] = [];
  for (let i = 0; i < start; i++) rows.push({ type: 'context', text: a[i], oldNo: i + 1, newNo: i + 1 });

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  const remove = (i: number) => rows.push({ type: 'remove', text: midA[i], oldNo: start + i + 1 });
  const add = (j: number) => rows.push({ type: 'add', text: midB[j], newNo: start + j + 1 });
  let approximate = false;

  if (n * m > MAX_CELLS) {
    approximate = true;
    for (let i = 0; i < n; i++) remove(i);
    for (let j = 0; j < m; j++) add(j);
  } else {
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] =
          midA[i] === midB[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        rows.push({ type: 'context', text: midA[i], oldNo: start + i + 1, newNo: start + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        remove(i++);
      } else {
        add(j++);
      }
    }
    while (i < n) remove(i++);
    while (j < m) add(j++);
  }

  for (let k = 0; k < a.length - endA; k++) {
    rows.push({ type: 'context', text: a[endA + k], oldNo: endA + k + 1, newNo: endB + k + 1 });
  }
  return { rows, approximate };
}

function collapseContext(rows: DiffRow[]): DiffRow[] {
  const keep = new Uint8Array(rows.length);
  rows.forEach((r, i) => {
    if (r.type === 'context') return;
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k++) keep[k] = 1;
  });
  const out: DiffRow[] = [];
  let skipped = 0;
  const flush = () => {
    if (skipped) out.push({ type: 'gap', text: `⋯ ${skipped} 行未变更` });
    skipped = 0;
  };
  rows.forEach((r, i) => {
    if (keep[i]) {
      flush();
      out.push(r);
    } else skipped++;
  });
  flush();
  return out;
}

/** Line-level diff of two complete project snapshots; unchanged files are omitted. */
export function diffFiles(before: ProjectFile[], after: ProjectFile[]): FileDiff[] {
  const oldMap = new Map(before.map((f) => [f.path, f.content]));
  const newMap = new Map(after.map((f) => [f.path, f.content]));
  const paths = [...new Set([...oldMap.keys(), ...newMap.keys()])].sort();
  const result: FileDiff[] = [];
  for (const path of paths) {
    const oldContent = oldMap.get(path);
    const newContent = newMap.get(path);
    if (oldContent === newContent) continue;
    const { rows, approximate } = lineDiff(splitLines(oldContent), splitLines(newContent));
    result.push({
      path,
      status: oldContent === undefined ? 'added' : newContent === undefined ? 'removed' : 'modified',
      additions: rows.filter((r) => r.type === 'add').length,
      deletions: rows.filter((r) => r.type === 'remove').length,
      rows: collapseContext(rows),
      approximate,
    });
  }
  return result;
}
