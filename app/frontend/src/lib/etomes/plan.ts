import type { PlanStep, ProjectFile } from './types';

/**
 * Parsers for Alex's output protocol:
 *
 * THINKING: <main reasoning>
 * PLAN: 1. … 2. …
 * STEP 1 / FILE blocks / STEP 2 / FILE blocks …
 * SUMMARY: ## 实现思路 … ## 验证方式 …
 */

const FILE_BLOCK = /^FILE:[ \t]*([^\n]+?)[ \t]*\n```[^\n]*\n([\s\S]*?)\n```[ \t]*$/gm;
const FILE_HEADER = /^FILE:[ \t]*\S/m;
const STEP_MARKER = /^STEP[ \t]+(\d+)[ \t]*$/gm;

export const TEST_FILE = /^tests\/.+\.test\.ts$/;

export function parseThinking(raw: string): string {
  const at = raw.search(/^THINKING:/m);
  if (at < 0) return '';
  const rest = raw.slice(at).replace(/^THINKING:[ \t]*\n?/, '');
  const end = rest.search(/^(?:PLAN:|STEP[ \t]+\d+|FILE:|SUMMARY:)/m);
  return (end < 0 ? rest : rest.slice(0, end)).trim().slice(0, 3000);
}

export function lastStep(raw: string): number {
  let max = 0;
  for (const m of raw.matchAll(STEP_MARKER)) max = Math.max(max, Number(m[1]));
  return max;
}

/** Steps before the one currently being written are done; everything is done once finished. */
export function parsePlan(raw: string, finished: boolean): PlanStep[] {
  const head = /^PLAN:[ \t]*\n((?:[ \t]*\d+[.)、][^\n]*(?:\n|$))+)/m.exec(raw);
  if (!head) return [];
  const titles = head[1]
    .split('\n')
    .map((line) => line.replace(/^[ \t]*\d+[.)、][ \t]*/, '').trim())
    .filter(Boolean)
    .slice(0, 12);
  const current = lastStep(raw);
  return titles.map((title, i) => ({ index: i + 1, title, done: finished || i + 1 < current }));
}

export function parseSummary(raw: string): string {
  const at = raw.search(/^SUMMARY:[ \t]*$/m);
  if (at < 0) return '';
  return raw
    .slice(at)
    .replace(/^SUMMARY:[ \t]*\n?/, '')
    .trim()
    .slice(0, 4000);
}

export interface ExtractResult {
  files: ProjectFile[];
  /** Output up to the end of the last complete FILE block; safe to keep when resuming. */
  completePrefix: string;
  truncated: boolean;
}

/** Extract FILE blocks; a later block for the same path replaces the earlier one. */
export function extractFiles(raw: string): ExtractResult {
  const byPath = new Map<string, ProjectFile>();
  let lastEnd = 0;
  for (const m of raw.matchAll(FILE_BLOCK)) {
    lastEnd = (m.index ?? 0) + m[0].length;
    const path = m[1].trim().replace(/^`+|`+$/g, '');
    if (!path || path.startsWith('/') || path.split('/').some((seg) => seg === '..' || seg === '')) continue;
    byPath.set(path, { path, content: m[2].trim() });
  }
  return {
    files: [...byPath.values()],
    completePrefix: raw.slice(0, lastEnd),
    truncated: FILE_HEADER.test(raw.slice(lastEnd)),
  };
}
