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
});
