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
 * Computes the edit script between two line lists with a longest-common-
 * subsequence table, after trimming the shared head and tail.
 * @param {string[]} before - The original lines.
 * @param {string[]} after - The new lines.
 * @returns {Op[]} Context, removed and added lines in document order.
 */
function editScript(before: string[], after: string[]): Op[] {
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

  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array.from<number>({ length: b.length + 1 }).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] =
        a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const ops: Op[] = before.slice(0, head).map((text) => ({ kind: ' ', text }));
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: ' ', text: a[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      ops.push({ kind: '-', text: a[i++] });
    } else {
      ops.push({ kind: '+', text: b[j++] });
    }
  }
  while (i < a.length) ops.push({ kind: '-', text: a[i++] });
  while (j < b.length) ops.push({ kind: '+', text: b[j++] });
  for (const text of before.slice(before.length - tail)) ops.push({ kind: ' ', text });
  return ops;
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
  const ops = editScript(splitLines(before), splitLines(after));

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

  const output = [`--- ${beforeLabel}`, `+++ ${afterLabel}`];
  for (const [start, end] of ranges) {
    const slice = ops.slice(start, end);
    const beforeStart = ops.slice(0, start).filter((op) => op.kind !== '+').length;
    const afterStart = ops.slice(0, start).filter((op) => op.kind !== '-').length;
    const beforeCount = slice.filter((op) => op.kind !== '+').length;
    const afterCount = slice.filter((op) => op.kind !== '-').length;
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
