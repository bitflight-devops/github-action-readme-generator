import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { describe, expect, it } from 'vite-plus/test';

import { unifiedDiff } from '../src/diff.js';

describe('unifiedDiff', () => {
  it('returns an empty string when nothing changed', () => {
    expect(unifiedDiff('a\nb\n', 'a\nb\n', 'a/README.md', 'b/README.md')).toBe('');
  });

  it('names both files and reports a changed line with context', () => {
    const before = ['one', 'two', 'three', 'four', 'five', ''].join('\n');
    const after = ['one', 'two', 'THREE', 'four', 'five', ''].join('\n');

    expect(unifiedDiff(before, after, 'a/README.md', 'b/README.md')).toBe(
      [
        '--- a/README.md',
        '+++ b/README.md',
        '@@ -1,5 +1,5 @@',
        ' one',
        ' two',
        '-three',
        '+THREE',
        ' four',
        ' five',
        '',
      ].join('\n'),
    );
  });

  it('reports insertions and deletions', () => {
    const diff = unifiedDiff('a\nb\n', 'a\nx\ny\nb\n', 'a/f', 'b/f');

    expect(diff).toContain('+x\n+y\n');
    expect(unifiedDiff('a\nx\nb\n', 'a\nb\n', 'a/f', 'b/f')).toContain('-x\n');
  });

  it('marks a missing final newline', () => {
    expect(unifiedDiff('a\nb', 'a\nb\n', 'a/f', 'b/f')).toContain('\\ No newline at end of file');
  });

  it('keeps distant changes in separate hunks', () => {
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`);
    const changed = [...lines];
    changed[1] = 'first';
    changed[28] = 'last';

    const diff = unifiedDiff(`${lines.join('\n')}\n`, `${changed.join('\n')}\n`, 'a/f', 'b/f');

    expect(diff.match(/^@@ /gm)).toHaveLength(2);
  });

  describe('against diff -u', () => {
    const hasDiff = spawnSync('diff', ['--version']).status === 0;
    const lines = (count: number, edit: (index: number) => string = String): string =>
      `${Array.from({ length: count }, (_, index) => `line ${edit(index)}`).join('\n')}\n`;

    it.skipIf(!hasDiff).each([
      ['a replaced line', lines(12), lines(12, (index) => (index === 5 ? 'five' : String(index)))],
      [
        'two distant edits',
        lines(40),
        lines(40, (index) => (index % 25 === 1 ? 'x' : String(index))),
      ],
      ['an insertion', 'a\nb\nc\n', 'a\nb\nnew\nc\n'],
      ['a deletion', 'a\nb\nc\nd\n', 'a\nc\nd\n'],
      ['a change at the very start', 'a\nb\nc\n', 'z\nb\nc\n'],
      ['a missing final newline', 'a\nb', 'a\nb\n'],
    ])('matches for %s', (_name, before, after) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gha-diff-'));
      try {
        fs.writeFileSync(path.join(dir, 'a'), before);
        fs.writeFileSync(path.join(dir, 'b'), after);
        const expected = spawnSync(
          'diff',
          ['-u', '--label', 'a/f', '--label', 'b/f', path.join(dir, 'a'), path.join(dir, 'b')],
          { encoding: 'utf8' },
        ).stdout;

        expect(unifiedDiff(before, after, 'a/f', 'b/f')).toBe(expected);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('large inputs', () => {
    it('diffs 50k changed lines quickly, as one marked replacement', () => {
      const before = `${Array.from({ length: 50_000 }, (_, index) => `old ${index}`).join('\n')}\n`;
      const after = `${Array.from({ length: 50_000 }, (_, index) => `new ${index}`).join('\n')}\n`;

      const started = Date.now();
      const diff = unifiedDiff(before, after, 'a/f', 'b/f');

      expect(Date.now() - started).toBeLessThan(5000);
      expect(diff).toContain('# note: the changed region is too large to minimise');
      expect(diff).toContain('@@ -1,50000 +1,50000 @@');
      expect(diff.match(/^-old /gm)).toHaveLength(50_000);
      expect(diff.match(/^\+new /gm)).toHaveLength(50_000);
    });

    it('keeps a small edit in a 50k-line document minimal and fast', () => {
      const body = Array.from({ length: 50_000 }, (_, index) => `line ${index}`);
      const edited = [...body];
      edited[25_000] = 'changed';

      const started = Date.now();
      const diff = unifiedDiff(`${body.join('\n')}\n`, `${edited.join('\n')}\n`, 'a/f', 'b/f');

      expect(Date.now() - started).toBeLessThan(5000);
      expect(diff).not.toContain('# note');
      expect(diff).toContain('-line 25000\n+changed\n');
    });

    it('numbers many hunks correctly without quadratic work', () => {
      const body = Array.from({ length: 20_000 }, (_, index) => `line ${index}`);
      const edited = body.map((line, index) => (index % 20 === 0 ? `${line}!` : line));

      const started = Date.now();
      const diff = unifiedDiff(`${body.join('\n')}\n`, `${edited.join('\n')}\n`, 'a/f', 'b/f');

      expect(Date.now() - started).toBeLessThan(5000);
      expect(diff.match(/^@@ /gm)?.length).toBeGreaterThan(900);
      expect(diff).toContain('@@ -19978,7 +19978,7 @@');
    });
  });
});
