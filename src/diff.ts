/**
 * A small unified-diff renderer for `--show-diff`.
 *
 * It is written here rather than imported so the published bundle gains no
 * runtime dependency — see "Published bundles are self-contained" in
 * `docs/tool-contract.md`.
 */

const CONTEXT_LINES = 3;

type Op = { kind: ' ' | '-' | '+'; text: string };

/**
 * Tags a final line that has no newline. The tag makes it differ from the same
 * text with a newline, so adding or removing the final newline is a change.
 */
const NO_NEWLINE = '\u0000no-newline';

/**
 * Splits a document into lines, tagging a last line that has no newline. Line
 * terminators other than `\n` stay on the line's text, so a CRLF document is
 * compared byte for byte.
 * @param {string} text - The document.
 * @returns {string[]} The lines.
 */
function splitLines(text: string): string[] {
  if (text === '') return [];
  if (text.endsWith('\n')) return text.slice(0, -1).split('\n');
  const lines = text.split('\n');
  lines[lines.length - 1] += NO_NEWLINE;
  return lines;
}

/**
 * The most added-plus-removed lines Myers' algorithm is asked to find. It runs
 * in O(N * D) time, and keeping its trace takes O(D^2) memory (about 36 MB at
 * this bound), so both are bounded however large the document is. Past it the
 * changed region is shown as one replacement rather than minimised.
 */
const MAX_EDITS = 3000;

type Script = { ops: Op[]; minimal: boolean };

/**
 * Finds a shortest edit script between two line lists with Myers' O(ND)
 * algorithm.
 * @param {string[]} a - The original lines.
 * @param {string[]} b - The new lines.
 * @returns {Op[] | undefined} The ops in order, or undefined when more than
 *   {@link MAX_EDITS} lines differ.
 */
function myers(a: string[], b: string[]): Op[] | undefined {
  const n = a.length;
  const m = b.length;
  const limit = Math.min(n + m, MAX_EDITS);
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  let found = -1;

  for (let d = 0; d <= limit && found === -1; d++) {
    // The frontier as it stood after d - 1 edits, for the walk back.
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found === -1) return undefined;

  const reversed: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const frontier = trace[d];
    const at = (k: number): number => frontier[k + d + 1];
    const k = x - y;
    const previousK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const previousX = at(previousK);
    const previousY = previousX - previousK;
    while (x > previousX && y > previousY) {
      reversed.push({ kind: ' ', text: a[--x] });
      y--;
    }
    if (x === previousX) reversed.push({ kind: '+', text: b[--y] });
    else reversed.push({ kind: '-', text: a[--x] });
  }
  while (x > 0 && y > 0) {
    reversed.push({ kind: ' ', text: a[--x] });
    y--;
  }
  return reversed.reverse();
}

/**
 * Computes the edit script between two line lists after trimming the shared
 * head and tail. When too many lines differ for {@link myers}, the whole
 * changed region is reported as removed and re-added, which is still a correct
 * diff, just not a minimal one.
 * @param {string[]} before - The original lines.
 * @param {string[]} after - The new lines.
 * @returns {Script} Context, removed and added lines in document order.
 */
function editScript(before: string[], after: string[]): Script {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail++;
  }
  const a = before.slice(head, before.length - tail);
  const b = after.slice(head, after.length - tail);

  const middle = myers(a, b);
  const ops: Op[] = before.slice(0, head).map((text) => ({ kind: ' ', text }));
  if (middle) {
    for (const op of middle) ops.push(op);
  } else {
    for (const text of a) ops.push({ kind: '-', text });
    for (const text of b) ops.push({ kind: '+', text });
  }
  for (const text of before.slice(before.length - tail)) ops.push({ kind: ' ', text });
  return { ops, minimal: middle !== undefined };
}

/**
 * Renders the difference between two documents as a unified diff.
 * @param {string} before - The document as it is.
 * @param {string} after - The document as it would be written.
 * @param {string} beforeLabel - The name shown after `---`.
 * @param {string} afterLabel - The name shown after `+++`.
 * @returns {string} The diff, or an empty string when the documents are equal.
 */
export function unifiedDiff(
  before: string,
  after: string,
  beforeLabel: string,
  afterLabel: string,
): string {
  if (before === after) return '';
  const { ops, minimal } = editScript(splitLines(before), splitLines(after));

  // Group changes into hunks, each padded with context and merged when the
  // padding of neighbours overlaps.
  const changed = ops.flatMap((op, index) => (op.kind === ' ' ? [] : [index]));
  const ranges: [number, number][] = [];
  for (const index of changed) {
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(ops.length, index + CONTEXT_LINES + 1);
    const previous = ranges.at(-1);
    if (previous && start <= previous[1]) previous[1] = end;
    else ranges.push([start, end]);
  }

  // Running line numbers: how many before/after lines precede each op.
  const beforeBefore = new Uint32Array(ops.length + 1);
  const afterBefore = new Uint32Array(ops.length + 1);
  for (const [index, op] of ops.entries()) {
    beforeBefore[index + 1] = beforeBefore[index] + (op.kind === '+' ? 0 : 1);
    afterBefore[index + 1] = afterBefore[index] + (op.kind === '-' ? 0 : 1);
  }

  const output = minimal
    ? []
    : ['# note: the changed region is too large to minimise; it is shown as one replacement'];
  output.push(`--- ${beforeLabel}`, `+++ ${afterLabel}`);
  for (const [start, end] of ranges) {
    const slice = ops.slice(start, end);
    const beforeStart = beforeBefore[start];
    const afterStart = afterBefore[start];
    const beforeCount = beforeBefore[end] - beforeStart;
    const afterCount = afterBefore[end] - afterStart;
    const range = (from: number, count: number): string =>
      count === 1 ? `${from + 1}` : `${count === 0 ? from : from + 1},${count}`;
    output.push(`@@ -${range(beforeStart, beforeCount)} +${range(afterStart, afterCount)} @@`);
    for (const op of slice) {
      if (op.text.endsWith(NO_NEWLINE)) {
        output.push(`${op.kind}${op.text.slice(0, -NO_NEWLINE.length)}`);
        output.push('\\ No newline at end of file');
      } else {
        output.push(`${op.kind}${op.text}`);
      }
    }
  }
  return `${output.join('\n')}\n`;
}
