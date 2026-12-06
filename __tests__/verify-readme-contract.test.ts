import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it } from 'vite-plus/test';

const SCRIPT = path.resolve('scripts/verify-readme-contract.mjs');
const temporaryDirectories: string[] = [];

const ACTION = String.raw`name: Release
description: __bold__
branding:
  icon: file
  color: blue
inputs:
  path:
    description: A \| B
    required: false
runs:
  using: node20
  main: index.js
`;

const README =
  String.raw`<!-- start title -->
# GitHub Action: Release
<!-- end title -->
<!-- start description -->
**bold**
<!-- end description -->
<!-- start branding -->
<img src=".github/ghadocs/branding.svg" width="15%" align="center" alt="branding<icon:file color:blue>" />
<!-- end branding -->
<!-- start usage -->
` +
  '```yaml\n' +
  String.raw`- uses: owner/repo@v1
  with:
    # Description: A \| B
    # 
    path: ''
` +
  '```\n' +
  String.raw`
<!-- end usage -->
<!-- start inputs -->
| **Input** | **Description** | **Default** | **Required** |
|---|---|---|---|
| <b><code>path</code></b> | A \\\| B |  | **false** |
<!-- end inputs -->
<!-- start outputs -->
<!-- end outputs -->
`;

/**
 * The inputs table as the generator emits it with the formatter off.
 * `update-inputs.ts` writes `__false__` for an optional input; prettier is what
 * rewrites that to `**false**`, so with `pretty` off the marker survives.
 */
const unformatted = (readme: string): string => readme.replace('**false**', '__false__');

const BADGES =
  '<a href="https://github.com/owner/repo/releases/latest"><img src="https://img.shields.io/github/v/release/owner/repo?display_name=tag&amp;sort=semver&amp;logo=github&amp;style=flat-square" alt="Release by tag" /></a>' +
  '<a href="https://github.com/owner/repo/releases/latest"><img src="https://img.shields.io/github/release-date/owner/repo?display_name=tag&amp;sort=semver&amp;logo=github&amp;style=flat-square" alt="Release by date" /></a>' +
  '<img src="https://img.shields.io/github/last-commit/owner/repo?logo=github&amp;style=flat-square" alt="Commit" />' +
  '<a href="https://github.com/owner/repo/issues"><img src="https://img.shields.io/github/issues/owner/repo?logo=github&amp;style=flat-square" alt="Open Issues" /></a>' +
  '<img src="https://img.shields.io/github/downloads/owner/repo/total?logo=github&amp;style=flat-square" alt="Downloads" />';

const verify = (
  readme = README,
  action = ACTION,
  config: Record<string, unknown> = {
    title_prefix: 'GitHub Action: ',
    branding_as_title_prefix: false,
  },
  readmeDirectory = '.',
  originalReadme?: string,
  expectedRepository?: string,
): string => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ghadocs-contract-verifier-'));
  temporaryDirectories.push(directory);
  const actionPath = path.join(directory, 'action.yml');
  const readmeParent = path.join(directory, readmeDirectory);
  fs.mkdirSync(readmeParent, { recursive: true });
  const readmePath = path.join(readmeParent, 'README.md');
  const originalReadmePath = path.join(directory, 'README.original.md');
  fs.writeFileSync(actionPath, action);
  fs.writeFileSync(readmePath, readme);
  if (originalReadme !== undefined) fs.writeFileSync(originalReadmePath, originalReadme);
  if (expectedRepository !== undefined) {
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version: '1.0.0' }));
  }
  fs.writeFileSync(path.join(directory, '.ghadocs.json'), JSON.stringify(config));
  const arguments_ = [SCRIPT, actionPath, readmePath];
  if (originalReadme !== undefined || expectedRepository !== undefined) {
    if (originalReadme === undefined) fs.writeFileSync(originalReadmePath, readme);
    arguments_.push(originalReadmePath);
  }
  if (expectedRepository !== undefined) arguments_.push(expectedRepository);
  return execFileSync(process.execPath, arguments_, {
    encoding: 'utf8',
    cwd: directory,
  });
};

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('README contract verifier regressions', () => {
  it('accepts generator-equivalent Markdown and preserves a literal backslash before a pipe', () => {
    expect(verify()).toContain('All contract checks passed');
  });

  it.each(['inputs', 'outputs'])('rejects removal of opted-in %s markers', (name) => {
    const readme = README.replace(
      new RegExp(`<!-- start ${name} -->[\\s\\S]*?<!-- end ${name} -->\\n?`),
      '',
    );
    expect(() => verify(readme, ACTION, undefined, '.', README)).toThrow();
  });

  it.each([
    ['absent', undefined, ''],
    ['empty', "''", ''],
    ['false', 'false', 'false'],
    ['zero', '0', '0'],
  ])('accepts the final pretty-on blank comment with an %s default', (_name, yaml, value) => {
    const action =
      yaml === undefined
        ? ACTION
        : ACTION.replace('required: false', `required: false\n    default: ${yaml}`);
    let readme = README.replace('    # \n', '    #\n');
    if (yaml !== undefined) {
      readme = readme.replace(
        "    path: ''",
        `    # Default:${value === '' ? '' : ` ${value}`}\n    path: ''`,
      );
      if (value !== '') {
        readme = readme.replace(
          String.raw`A \\\| B |  | **false**`,
          String.raw`A \\\| B | <code>${value}</code> | **false**`,
        );
      }
    }
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  it('pairs a section with the final end marker when generated content contains that marker', () => {
    const action = ACTION.replace(
      'description: __bold__',
      "description: 'Before <!-- end description --> After'",
    );
    const readme = README.replace('**bold**', 'Before <!-- end description --> After');
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  // #711: the description section keeps a description's block Markdown.
  it('expects a block Markdown description as written', () => {
    const action = ACTION.replace(
      'description: __bold__',
      'description: |\n  Intro.\n\n  - one\n  - two',
    );
    expect(verify(README.replace('**bold**', 'Intro.\n\n- one\n- two'), action)).toContain(
      'All contract checks passed',
    );
    expect(() => verify(README.replace('**bold**', 'Intro.<br />- one\n- two'), action)).toThrow();
  });

  it('validates generated usage descriptions and removed defaults exactly', () => {
    expect(() =>
      verify(README.replace('    # Description: A \\| B', '    # Description: stale')),
    ).toThrow();
    expect(() =>
      verify(README.replace("    # \n    path: ''", "    # \n    # Default: stale\n    path: ''")),
    ).toThrow();
  });

  it('accepts the generator-wrapped usage description', () => {
    const description =
      'This is a deliberately long description that should wrap across more than one generated usage comment line for exact validation.';
    const action = ACTION.replace(String.raw`A \| B`, description);
    const readme = README.replace(
      '    # Description: A \\| B\n    # ',
      '    # Description: This is a deliberately long description that should wrap across\n    # more than one generated usage comment line for exact validation.\n    # ',
    ).replace(String.raw`A \\\| B`, description);
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  it('ignores leading blank lines before selecting an output table paragraph', () => {
    const action = ACTION.replace(
      'runs:',
      'outputs:\n  result:\n    description: "\\n\\nActual output\\nSecond line\\n\\nBody"\nruns:',
    );
    const table = String.raw`| **Output** | **Description** | **Value** |
|---|---|---|
| <b><code>result</code></b> | Actual output<br />Second line |  |`;
    const readme = README.replace(
      '<!-- start outputs -->\n<!-- end outputs -->',
      `<!-- start outputs -->\n${table}\n<!-- end outputs -->`,
    );

    expect(verify(readme, action)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('Actual output<br />Second line', ''), action)).toThrow();
  });

  it('accepts a structured usage description without losing its wrapped blocks', () => {
    const action = ACTION.replace(
      String.raw`description: A \| B`,
      'description: |-\n      Intro.\n\n      - one\n      - two',
    );
    const readme = README.replace(
      '    # Description: A \\| B\n    # ',
      '    # Description: Intro.\n    # \n    # - one\n    # - two\n    # ',
    ).replace(String.raw`A \\\| B`, 'Intro.');
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  it('matches the generator literal blank-line boundary in table descriptions', () => {
    const action = ACTION.replace(
      String.raw`description: A \| B`,
      'description: "first\\n  \\nsecond"',
    );
    const readme = README.replace(
      '    # Description: A \\| B\n    # ',
      '    # Description: first\n    #\n    # second\n    #',
    ).replace(String.raw`A \\\| B`, 'first<br /> <br />second');
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  it('validates complete first paragraphs and whitespace-only lines in output descriptions', () => {
    const action = ACTION.replace(
      'runs:',
      'outputs:\n  soft:\n    description: "First\\nSecond\\nThird\\n\\nBody"\n  spaced:\n    description: "first\\n  \\nsecond"\nruns:',
    );
    const outputTable = String.raw`| **Output** | **Description** | **Value** |
|---|---|---|
| <b><code>soft</code></b> | First<br />Second<br />Third |  |
| <b><code>spaced</code></b> | first<br />  <br />second |  |`;
    const readme = README.replace('**bold**', '__bold__').replace(
      '<!-- start outputs -->\n<!-- end outputs -->',
      `<!-- start outputs -->\n${outputTable}\n<!-- end outputs -->`,
    );
    expect(
      verify(unformatted(readme), action, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier: false,
      }),
    ).toContain('All contract checks passed');
  });

  it.each([
    ['a changed header', README.replace('**Input**', '**Argument**')],
    ['a malformed delimiter', README.replace('|---|---|---|---|', '|--|---|---|---|')],
    [
      'an aligned delimiter the generator does not emit',
      README.replace('|---|---|---|---|', '|:---|---|---|---|'),
    ],
    ['a short data row', README.replace(String.raw` |  | **false** |`, ' |  |')],
  ])('rejects %s in a generated table', (_name, readme) => {
    expect(() => verify(readme)).toThrow();
  });

  it.each([
    [
      'a stale leading word in the title',
      README.replace('# GitHub Action: Release', '# GitHub Action: Legacy Release'),
    ],
    [
      'a branding icon prefix collision',
      README.replace('icon:file color:blue', 'icon:file-plus color:blue'),
    ],
    [
      'a stale zero-entry output row',
      README.replace('<!-- end outputs -->', '| old | stale | value |\n<!-- end outputs -->'),
    ],
    [
      'an undeclared usage input',
      README.replace("    path: ''", "    path: ''\n    removed: stale"),
    ],
    [
      'an undeclared table row',
      README.replace('<!-- end inputs -->', '| removed | stale |  | false |\n<!-- end inputs -->'),
    ],
    [
      'a stale branding image path',
      README.replace('.github/ghadocs/branding.svg', '.github/ghadocs/old.svg'),
    ],
    ['a mangled branding width', README.replace('width="15%"', 'width="9999px"')],
    ['a mangled branding alignment', README.replace('align="center"', 'align="left"')],
    [
      'the title branding width in the branding section',
      README.replace('width="15%"', 'width="60px"'),
    ],
  ])('rejects %s', (_name, readme) => {
    expect(() => verify(readme)).toThrow();
  });

  it('reads configuration from the generator working directory for nested READMEs', () => {
    const readme = README.replace('# GitHub Action: Release', '# Custom: Release');
    expect(
      verify(readme, ACTION, { title_prefix: 'Custom: ', branding_as_title_prefix: false }, 'docs'),
    ).toContain('All contract checks passed');
  });

  it('canonicalizes equivalent Markdown in titles and table descriptions', () => {
    const action = ACTION.replace('name: Release', 'name: __Release__').replace(
      String.raw`description: A \| B`,
      'description: __bold__',
    );
    const readme = README.replace('# GitHub Action: Release', '# GitHub Action: **Release**')
      .replace('    # Description: A \\| B', '    # Description: **bold**')
      .replace(String.raw`A \\\| B`, '**bold**');
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  it('rejects dropped Markdown syntax in metadata and table descriptions', () => {
    expect(() => verify(README.replace('**bold**', 'bold'))).toThrow();

    const action = ACTION.replace(String.raw`description: A \| B`, "description: '**important**'");
    const readme = README.replace(
      '    # Description: A \\| B',
      '    # Description: **important**',
    ).replace(String.raw`A \\\| B`, 'important');
    expect(() => verify(readme, action)).toThrow();
  });

  it.each([false, 'false'])('accepts unformatted Markdown with prettier %j', (prettier) => {
    const action = ACTION.replace('name: Release', 'name: __Release__').replace(
      String.raw`description: A \| B`,
      'description: __bold__',
    );
    const readme = README.replace('# GitHub Action: Release', '# GitHub Action: __Release__')
      .replace('**bold**', '__bold__')
      .replace('    # Description: A \\| B', '    # Description: **bold**')
      .replace(String.raw`A \\\| B`, '__bold__');
    expect(
      verify(unformatted(readme), action, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier,
      }),
    ).toContain('All contract checks passed');
  });

  it.each([false, 'false'])('rejects formatted Markdown when prettier is %j', (prettier) => {
    const action = ACTION.replace('name: Release', 'name: __Release__').replace(
      String.raw`description: A \| B`,
      'description: __bold__',
    );
    const readme = README.replace('# GitHub Action: Release', '# GitHub Action: **Release**')
      .replace('    # Description: A \\| B', '    # Description: **bold**')
      .replace(String.raw`A \\\| B`, '**bold**');
    expect(() =>
      verify(unformatted(readme), action, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier,
      }),
    ).toThrow();
  });

  it('rejects an even-backslash pipe that splits an unformatted table row', () => {
    const readme = README.replace('**bold**', '__bold__').replace(
      String.raw`A \\\| B`,
      String.raw`A \\| B`,
    );
    expect(() =>
      verify(unformatted(readme), ACTION, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier: false,
      }),
    ).toThrow();
  });

  it('accepts an ordinary table-cell backslash left unchanged by the generator', () => {
    const action = ACTION.replace(
      String.raw`description: A \| B`,
      String.raw`description: 'C:\temp'`,
    );
    const readme = README.replace('**bold**', '__bold__')
      .replace(String.raw`A \\\| B`, String.raw`C:\temp`)
      .replace('    # Description: A \\| B', String.raw`    # Description: C:\temp`);
    expect(
      verify(unformatted(readme), action, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier: false,
      }),
    ).toContain('All contract checks passed');
  });

  it('accepts every newline projected from a multiline table description', () => {
    const action = ACTION.replace(
      String.raw`description: A \| B`,
      'description: |-\n      one\n      two\n      three',
    );
    const readme = README.replace('**bold**', '__bold__')
      .replace('    # Description: A \\| B', '    # Description: one two three')
      .replace(String.raw`A \\\| B`, 'one<br />two<br />three');
    expect(
      verify(unformatted(readme), action, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier: false,
      }),
    ).toContain('All contract checks passed');
  });

  it('preserves syntax-bearing input defaults in usage and table projections', () => {
    const action = ACTION.replace('required: false', "required: false\n    default: 'a **b**'");
    const readme = README.replace("    path: ''", "    # Default: a **b**\n    path: ''").replace(
      String.raw`A \\\| B |  | **false**`,
      String.raw`A \\\| B | <code>a **b**</code> | **false**`,
    );
    expect(verify(readme, action)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('# Default: a **b**', '# Default: a b'), action)).toThrow();
    expect(() =>
      verify(readme.replace('<code>a **b**</code>', '<code>a b</code>'), action),
    ).toThrow();
  });

  it.each(['false', '0'])('accepts the declared falsy input default %s', (value) => {
    const action = ACTION.replace('required: false', `required: false\n    default: ${value}`);
    const readme = README.replace("    path: ''", `    # Default: ${value}\n    path: ''`).replace(
      String.raw`A \\\| B |  | **false**`,
      String.raw`A \\\| B | <code>${value}</code> | **false**`,
    );
    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  // `normalise` strips `**` but not `__`, so comparing the bare word `false`
  // read the formatter-off marker as a mismatch and failed a correct README.
  it('accepts the unformatted required marker when pretty is disabled', () => {
    expect(
      verify(unformatted(README.replace('**bold**', '__bold__')), ACTION, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: false,
        prettier: false,
      }),
    ).toContain('All contract checks passed');
  });

  it('rejects a required flag that contradicts action.yml', () => {
    expect(() => verify(README.replace('| **false** |', '| **true** |'))).toThrow();
  });

  // Usage preserves the complete description while table cells use its first
  // trimmed paragraph.
  it('accepts a description that opens with blank lines', () => {
    const action = ACTION.replace(String.raw`description: A \| B`, 'description: "\\n\\nVisible"');
    const readme = README.replace(
      '    # Description: A \\| B\n    # ',
      '    # Description:\n    #\n    # Visible\n    #',
    ).replace(String.raw`A \\\| B`, 'Visible');

    expect(verify(readme, action)).toContain('All contract checks passed');
  });

  it('accepts either quoted spelling of an empty generated usage placeholder', () => {
    expect(verify(README.replace("    path: ''", '    path: ""'))).toContain(
      'All contract checks passed',
    );
  });

  it('rejects an additional step in the generated usage sequence', () => {
    expect(() =>
      verify(README.replace("    path: ''\n", "    path: ''\n- run: echo stale\n")),
    ).toThrow();
  });

  it.each([
    ['name', '  name: stale\n'],
    ['run', '  run: echo stale\n'],
    ['env', '  env:\n    STALE: true\n'],
  ])('rejects an extra %s property in the generated usage step', (_name, property) => {
    const readme = README.replace('  with:\n', `${property}  with:\n`);
    expect(() => verify(readme)).toThrow();
  });

  it.each(['before', 'after'])('rejects stale content %s the generated usage fence', (position) => {
    const replacement =
      position === 'before'
        ? '<!-- start usage -->\nstale prose\n'
        : '```\nstale prose\n<!-- end usage -->';
    const readme =
      position === 'before'
        ? README.replace('<!-- start usage -->\n', replacement)
        : README.replace('<!-- end usage -->', 'stale prose\n<!-- end usage -->');
    expect(() => verify(readme)).toThrow();
  });

  it('compares the generated action reference with an independently resolved target', () => {
    const readme = README.replace('owner/repo@v1', 'owner/repo@v1.0.0');
    expect(verify(readme, ACTION, undefined, '.', undefined, 'owner/repo')).toContain(
      'owner/repo@v1.0.0',
    );
    expect(() =>
      verify(
        readme.replace('owner/repo@v1.0.0', 'someone/else@v1.0.0'),
        ACTION,
        undefined,
        '.',
        undefined,
        'owner/repo',
      ),
    ).toThrow();
    expect(() =>
      verify(
        readme.replace('owner/repo@v1.0.0', 'owner/repo@v9'),
        ACTION,
        undefined,
        '.',
        undefined,
        'owner/repo',
      ),
    ).toThrow();
  });

  it.each([
    ['a non-empty string', 'dangerous-default'],
    ['whitespace', "' '"],
    ['null', ''],
    ['false', 'false'],
    ['zero', '0'],
    ['a sequence', '[]'],
    ['a mapping', '{}'],
  ])('rejects %s as a generated usage placeholder', (_name, value) => {
    expect(() => verify(README.replace("    path: ''", `    path: ${value}`))).toThrow();
  });

  it.each(['path', '<code>path</code>', '<b>path</b>'])(
    'rejects the incomplete input row header %s',
    (header) => {
      expect(() => verify(README.replace('<b><code>path</code></b>', header))).toThrow();
    },
  );

  // The header's `**Input**` normalises to `Input`, so a row lookup across the
  // whole table matches the header before the data row and compares its column
  // labels against the declaration.
  it('matches a declaration whose name collides with the table header', () => {
    const action = ACTION.replace(
      'inputs:\n  path:\n    description: A \\| B\n    required: false',
      'inputs:\n  Input:\n    description: Collides\n    required: false',
    );
    const readme = README.replace("    path: ''", "    Input: ''")
      .replace('    # Description: A \\| B', '    # Description: Collides')
      .replace(
        String.raw`| <b><code>path</code></b> | A \\\| B |  | **false** |`,
        '| <b><code>Input</code></b> | Collides |  | **false** |',
      );
    expect(verify(readme, action)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('| Collides |', '| Stale |'), action)).toThrow();
    expect(() => verify(readme.replace('<b><code>Input</code></b>', 'Input'), action)).toThrow();
  });

  it('matches an output declaration whose name collides with the table header', () => {
    const action = ACTION.replace(
      'runs:',
      'outputs:\n  Output:\n    description: Collides\n    value: ${{ steps.result.outputs.value }}\nruns:',
    );
    const table = [
      '| **Output** | **Description** | **Value** |',
      '|---|---|---|',
      '| <b><code>Output</code></b> | Collides | <code>${{ steps.result.outputs.value }}</code> |',
    ].join('\n');
    const readme = README.replace(
      '<!-- start outputs -->\n<!-- end outputs -->',
      `<!-- start outputs -->\n${table}\n<!-- end outputs -->`,
    );

    expect(verify(readme, action)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('| Collides |', '| Stale |'), action)).toThrow();
    expect(() => verify(readme.replace('<b><code>Output</code></b>', 'Output'), action)).toThrow();
  });

  it('rejects an invented space after a title prefix that has none', () => {
    const readme = README.replace('# GitHub Action: Release', '# Custom: Release');
    expect(() =>
      verify(readme, ACTION, { title_prefix: 'Custom:', branding_as_title_prefix: false }),
    ).toThrow();
  });

  it('rejects a stale inline branding image when no branding section exists', () => {
    const readme = README.replace(
      '# GitHub Action: Release',
      '# <img src="old.svg" width="60px" align="center" alt="branding<icon:file color:blue>" /> GitHub Action: Release',
    ).replace(
      '<!-- start branding -->\n<img src=".github/ghadocs/branding.svg" width="15%" align="center" alt="branding<icon:file color:blue>" />\n<!-- end branding -->\n',
      '',
    );
    expect(() =>
      verify(readme, ACTION, {
        title_prefix: 'GitHub Action: ',
        branding_as_title_prefix: true,
      }),
    ).toThrow();
  });

  it('rejects an undeclared usage key when the action has no inputs', () => {
    const action = ACTION.replace(/inputs:\n[\s\S]*?runs:/, 'runs:');
    const readme = README.replace("    path: ''", '    removed: stale').replace(
      /<!-- start inputs -->[\s\S]*?<!-- end inputs -->/,
      '<!-- start inputs -->\n<!-- end inputs -->',
    );
    expect(() => verify(readme, action)).toThrow();
  });

  it.each(['inputs', 'outputs'])('rejects stale prose in a zero-declaration %s section', (name) => {
    const action = ACTION.replace(/inputs:\n[\s\S]*?runs:/, 'runs:');
    const emptyInputs = README.replace(
      /<!-- start inputs -->[\s\S]*?<!-- end inputs -->/,
      '<!-- start inputs -->\n<!-- end inputs -->',
    ).replace("  with:\n    # Description: A \\| B\n    # \n    path: ''\n", '');
    const readme = emptyInputs.replace(
      `<!-- start ${name} -->\n`,
      `<!-- start ${name} -->\nstale prose\n`,
    );
    expect(() => verify(readme, action)).toThrow();
  });

  it('requires no with property when the action has no inputs', () => {
    const action = ACTION.replace(/inputs:\n[\s\S]*?runs:/, 'runs:');
    const readme = README.replace(
      "  with:\n    # Description: A \\| B\n    # \n    path: ''\n",
      '  with:\n',
    ).replace(
      /<!-- start inputs -->[\s\S]*?<!-- end inputs -->/,
      '<!-- start inputs -->\n<!-- end inputs -->',
    );

    const zeroInput = readme.replace('  with:\n', '');
    expect(verify(zeroInput, action)).toContain('All contract checks passed');
    expect(() => verify(readme, action)).toThrow();
    expect(() => verify(readme.replace('  with:\n', '  with: {}\n'), action)).toThrow();
  });

  it('rejects a usage step missing with when the action declares inputs', () => {
    expect(() => verify(README.replace(/  with:\n[\s\S]*?path: ''\n/, ''))).toThrow();
  });

  it('rejects a duplicate row when declarations remain', () => {
    const row = String.raw`| <b><code>path</code></b> | A \\\| B |  | **false** |`;
    const readme = README.replace('<!-- end inputs -->', `${row}\n<!-- end inputs -->`);
    expect(() => verify(readme)).toThrow();
  });

  it.each([
    ['before', 'inputs'],
    ['after', 'inputs'],
    ['before', 'outputs'],
    ['after', 'outputs'],
  ])('rejects stale prose %s the nonempty %s table', (position, name) => {
    const outputAction = ACTION.replace(
      'runs:',
      'outputs:\n  result:\n    description: Result\n    value: ${{ steps.result.outputs.value }}\nruns:',
    );
    const outputTable = [
      '| **Output** | **Description** | **Value** |',
      '|---|---|---|',
      '| <b><code>result</code></b> | Result | <code>${{ steps.result.outputs.value }}</code> |',
    ].join('\n');
    const baseline =
      name === 'outputs'
        ? README.replace(
            '<!-- start outputs -->\n<!-- end outputs -->',
            `<!-- start outputs -->\n${outputTable}\n<!-- end outputs -->`,
          )
        : README;
    const action = name === 'outputs' ? outputAction : ACTION;
    const readme =
      position === 'before'
        ? baseline.replace(`<!-- start ${name} -->\n`, `<!-- start ${name} -->\nstale prose\n`)
        : baseline.replace(`\n<!-- end ${name} -->`, `\nstale prose\n<!-- end ${name} -->`);

    expect(() => verify(readme, action)).toThrow();
  });

  it('validates the complete generated contents projection', () => {
    const contents = [
      '## Table of Contents',
      '',
      '- [First Heading](#first-heading)',
      '  - [Child Heading](#child-heading)',
      '- [First Heading](#first-heading-1)',
    ].join('\n');
    const readme = `${README}<!-- start contents -->\n${contents}\n<!-- end contents -->\n## First Heading\n### Child Heading\n## First Heading\n\n\`\`\`markdown\n## Fenced Heading\n\`\`\`\n`;

    expect(verify(readme)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('#first-heading-1', '#stale'))).toThrow();
    expect(() => verify(readme.replace('- [First Heading](#first-heading)\n', ''))).toThrow();
    expect(() =>
      verify(readme.replace('\n<!-- end contents -->', '\nstale prose\n<!-- end contents -->')),
    ).toThrow();
  });

  it('ignores headings inside tilde and longer backtick fences', () => {
    const contents = ['## Table of Contents', '', '- [Visible Heading](#visible-heading)'].join(
      '\n',
    );
    const readme = `${README}<!-- start contents -->\n${contents}\n<!-- end contents -->\n## Visible Heading\n\n~~~markdown\n## Hidden By Tildes\n~~~\n\n\`\`\`\`markdown\n## Hidden By Four Backticks\n\`\`\`\n## Still Hidden By Four Backticks\n\`\`\`\`\n`;

    expect(verify(readme)).toContain('All contract checks passed');
    expect(() =>
      verify(
        readme.replace(
          '- [Visible Heading](#visible-heading)',
          '- [Visible Heading](#visible-heading)\n- [Hidden By Tildes](#hidden-by-tildes)',
        ),
      ),
    ).toThrow();
  });

  it('requires an empty contents projection when the README has no eligible headings', () => {
    const readme = `${README}<!-- start contents -->\n<!-- end contents -->\n`;
    expect(verify(readme)).toContain('All contract checks passed');
    expect(() =>
      verify(readme.replace('<!-- start contents -->', '<!-- start contents -->\nstale entry')),
    ).toThrow();
  });

  it('validates the complete enabled badges projection', () => {
    const readme = `${README}<!-- start badges -->\n${BADGES}\n<!-- end badges -->\n`;
    const config = {
      title_prefix: 'GitHub Action: ',
      branding_as_title_prefix: false,
      owner: 'owner',
      repo: 'repo',
      versioning: { badge: true },
    };

    expect(verify(readme, ACTION, config)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('Release by tag', 'Stale tag'), ACTION, config)).toThrow();
    expect(() =>
      verify(
        readme.replace('\n<!-- end badges -->', '\nstale prose\n<!-- end badges -->'),
        ACTION,
        config,
      ),
    ).toThrow();
  });

  it('preserves opted-in badges when generation is disabled', () => {
    const original = `${README}<!-- start badges -->\nuser-owned badge\n<!-- end badges -->\n`;
    const config = {
      title_prefix: 'GitHub Action: ',
      branding_as_title_prefix: false,
      versioning: { badge: false },
    };

    expect(verify(original, ACTION, config, '.', original)).toContain('All contract checks passed');
    expect(() =>
      verify(original.replace('user-owned badge', 'changed badge'), ACTION, config, '.', original),
    ).toThrow();
    expect(
      verify(
        original.replace('<!-- start badges -->\n', '<!-- start badges -->\n\n'),
        ACTION,
        config,
        '.',
        original,
      ),
    ).toContain('All contract checks passed');
  });

  it('preserves disabled badges byte-for-byte when prettier is off', () => {
    const base = unformatted(README.replace('**bold**', '__bold__'));
    const original = `${base}<!-- start badges -->\n__user badge__\n<!-- end badges -->\n`;
    const config = {
      title_prefix: 'GitHub Action: ',
      branding_as_title_prefix: false,
      prettier: false,
      versioning: { badge: false },
    };

    expect(verify(original, ACTION, config, '.', original)).toContain('All contract checks passed');
    expect(() =>
      verify(
        original.replace('<!-- start badges -->\n', '<!-- start badges -->\n\n'),
        ACTION,
        config,
        '.',
        original,
      ),
    ).toThrow();
  });

  it('validates output values and declaration order', () => {
    const action = ACTION.replace(
      'runs:',
      "outputs:\n  first:\n    description: First result\n    value: ${{ 'a **b**' }}\n  second:\n    description: Second result\n    value: ${{ '<em>x</em>' }}\n  third:\n    description: Third result\nruns:",
    );
    const first = "| <b><code>first</code></b> | First result | <code>${{ 'a **b**' }}</code> |";
    const second =
      "| <b><code>second</code></b> | Second result | <code>${{ '<em>x</em>' }}</code> |";
    const third = '| <b><code>third</code></b> | Third result |  |';
    const table = `| **Output** | **Description** | **Value** |\n|---|---|---|\n${first}\n${second}\n${third}`;
    const readme = README.replace(
      '<!-- start outputs -->\n<!-- end outputs -->',
      `<!-- start outputs -->\n${table}\n<!-- end outputs -->`,
    );

    expect(verify(readme, action)).toContain('All contract checks passed');
    expect(() => verify(readme.replace('a **b**', 'a b'), action)).toThrow();
    expect(() => verify(readme.replace('<em>x</em>', 'x'), action)).toThrow();
    expect(() =>
      verify(readme.replace(third, third.replace('|  |', '| stale |')), action),
    ).toThrow();
    expect(() =>
      verify(readme.replace(`${first}\n${second}`, `${second}\n${first}`), action),
    ).toThrow();
  });

  describe('content outside the markers', () => {
    // Prose prettier would rewrite if the formatter reached outside a marker
    // pair: a `*` bullet, `__bold__`, a run of blank lines, trailing spaces.
    const PROSE = '* a bullet\n* another\n\n\n__bold__   \n\n';
    const withProse = (readme: string): string => `${PROSE}${readme}${PROSE}`;

    // `verify` throws on a non-zero exit and the thrown message carries only
    // the command line, so read the annotations the script printed instead —
    // the point is which check failed, not that some check did.
    const annotations = (run: () => string): string => {
      try {
        return run();
      } catch (error) {
        return String((error as { stdout?: string }).stdout ?? '');
      }
    };

    it("accepts a generation that left the user's text alone", () => {
      const original = withProse(README);

      expect(verify(original, ACTION, undefined, '.', original)).toContain(
        'content outside the section markers is byte-identical to the original',
      );
    });

    it('accepts a section body that changed while the surrounding text did not', () => {
      const original = withProse(unformatted(README));

      expect(verify(withProse(README), ACTION, undefined, '.', original)).toContain(
        'content outside the section markers is byte-identical to the original',
      );
    });

    // The mask must not reuse the editor's marker pairing. If it did, a span
    // the editor paired wrongly would be masked out by construction, hiding
    // exactly the bytes that run destroyed — see issue #691.
    it('rejects a run whose span swallowed the prose after the real end marker', () => {
      const original = [
        '# Decoy',
        '',
        '<!-- start inputs -->',
        '| old | table |',
        '<!-- end inputs -->',
        '',
        'USER PROSE THE TOOL MUST NOT TOUCH',
        '',
        '```text',
        '<!-- end inputs -->',
        '```',
        '',
      ].join('\n');
      // What the editor writes when it pairs the start marker with the decoy
      // end marker inside the fence: everything between them is replaced.
      const swallowed = [
        '# Decoy',
        '',
        '<!-- start inputs -->',
        '',
        '| **Input** | **Description** |',
        '',
        '<!-- end inputs -->',
        '```',
        '',
      ].join('\n');

      expect(() => verify(swallowed, ACTION, undefined, '.', original)).toThrow();
      expect(annotations(() => verify(swallowed, ACTION, undefined, '.', original))).toContain(
        'rewrote content outside the section markers',
      );
    });

    // A marker the run wrote into a span moves the boundary, so blaming the
    // user's text for the difference would point at the wrong line.
    it('names the marker left in the span instead of blaming the surrounding text', () => {
      const original = [
        '# I',
        '',
        'USER PROSE',
        '',
        '<!-- start inputs -->',
        '<!-- end inputs -->',
        '',
        'TAIL',
        '',
      ].join('\n');
      const injected = original.replace(
        '<!-- start inputs -->\n',
        '<!-- start inputs -->\n\nsee <!-- start inputs --> for the pair\n\n',
      );

      const output = annotations(() => verify(injected, ACTION, undefined, '.', original));

      expect(output).toContain(
        'the generated inputs section contains an unguarded start inputs marker',
      );
      expect(output).not.toContain('rewrote content outside the section markers');
    });

    // A repeated marker inside code is an example, to the tool and to this
    // check alike — the usage block quoting `branding_svg_path`'s description
    // is the case.
    it('ignores a fenced marker in a generated span when the section has its own pair', () => {
      const branding = ['<!-- start branding -->', '<!-- end branding -->'];
      const original = ['<!-- start usage -->', '<!-- end usage -->', ...branding, ''].join('\n');
      const generated = [
        '<!-- start usage -->',
        '```yaml',
        '# <!-- start branding --><!-- end branding -->',
        '```',
        '<!-- end usage -->',
        ...branding,
        '',
      ].join('\n');

      const output = annotations(() => verify(generated, ACTION, undefined, '.', original));

      expect(output).not.toContain('unguarded');
      expect(output).toContain('content outside the section markers is byte-identical');
    });

    // A start marker and an end marker inside a closed code example are not a
    // pair, so a run that filled between them rewrote the user's text.
    it('rejects a run that paired a start marker with an end marker in a code example', () => {
      const original = [
        '<!-- start inputs -->',
        '',
        'USER PROSE',
        '',
        '```markdown',
        '<!-- end inputs -->',
        '```',
        '',
      ].join('\n');
      const filled = ['<!-- start inputs -->', '', 'NEW', '<!-- end inputs -->', '```', ''].join(
        '\n',
      );

      expect(annotations(() => verify(filled, ACTION, undefined, '.', original))).toContain(
        'rewrote content outside the section markers',
      );
    });

    it('names an ambiguous section and accepts it left unchanged', () => {
      const original = withProse(
        [
          '<!-- start inputs -->',
          'old',
          '<!-- end inputs -->',
          'x',
          '<!-- end inputs -->',
          '',
        ].join('\n'),
      );

      const output = annotations(() => verify(original, ACTION, undefined, '.', original));

      expect(output).toContain(
        'the original repeats a marker for the inputs section, so the tool leaves it unchanged',
      );
      expect(output).toContain('content outside the section markers is byte-identical');
    });

    // One section whose markers moved must not stand the check down for the
    // rest: a run that moves a marker in one section and destroys prose around
    // another has to report both, or the log names the lesser problem only.
    it('reports prose destroyed around one section while another section moved', () => {
      const original = [
        '# G',
        '',
        '<!-- start inputs -->',
        '<!-- end inputs -->',
        '',
        '<!-- start outputs -->',
        '| old | out |',
        '<!-- end outputs -->',
        'PROSE THE TOOL MUST NOT TOUCH',
        '```text',
        '<!-- end outputs -->',
        '```',
        '',
      ].join('\n');
      // The inputs span gains a start marker, and the outputs span is paired
      // with the decoy end marker inside the fence, swallowing the prose.
      const both = [
        '# G',
        '',
        '<!-- start inputs -->',
        'see <!-- start inputs --> for the pair',
        '<!-- end inputs -->',
        '',
        '<!-- start outputs -->',
        '| **Output** | **Description** |',
        '<!-- end outputs -->',
        '```',
        '',
      ].join('\n');

      const output = annotations(() => verify(both, ACTION, undefined, '.', original));

      expect(output).toContain(
        'the generated inputs section contains an unguarded start inputs marker',
      );
      expect(output).toContain('rewrote content outside the section markers');
    });

    // The shape that showed masking is the wrong primitive: the run duplicates
    // the user's tail, and a check that masks each document by its own markers
    // measures the run against the boundary the run moved, then certifies the
    // result byte-identical. The walk has nowhere to put the leftover.
    it("rejects a run that duplicated the user's tail", () => {
      const original = [
        '# Doc',
        '',
        '<!-- start inputs -->',
        'old table',
        '<!-- end inputs -->',
        '',
        'TAIL PROSE MUST SURVIVE ONCE',
        '',
        '```markdown',
        '<!-- start inputs -->',
        '```',
        '',
      ].join('\n');
      const tail = original.slice(original.indexOf('<!-- end inputs -->'));
      const duplicated = `${original}${tail}`;

      const output = annotations(() => verify(duplicated, ACTION, undefined, '.', original));

      expect(output).not.toContain('byte-identical');
      expect(output).toContain('outside the section markers');
    });

    // The generator writes a CRLF README's spans as CRLF. The content checks
    // read lines, so they must see through the ending; the outside walk must
    // not, or a changed ending outside the markers would pass.
    it('checks a CRLF README by content and its outside text by bytes', () => {
      const crlf = (text: string): string => text.replaceAll('\n', '\r\n');
      const original = crlf(withProse(README));

      expect(verify(original, ACTION, undefined, '.', original)).toContain(
        'All contract checks passed',
      );
      expect(
        annotations(() =>
          verify(
            original.replace('* a bullet\r\n', '* a bullet\n'),
            ACTION,
            undefined,
            '.',
            original,
          ),
        ),
      ).toContain('rewrote content outside the section markers');
    });

    it.each([
      ['a bullet marker', '* a bullet', '- a bullet'],
      ['bold emphasis', '__bold__', '**bold**'],
      ['blank lines', '\n\n\n__bold__', '\n\n__bold__'],
      ['trailing whitespace', '__bold__   ', '__bold__'],
    ])('rejects a generation that rewrote %s outside the markers', (_label, from, to) => {
      const original = withProse(README);
      const rewritten = original.replace(from, to);

      expect(() => verify(rewritten, ACTION, undefined, '.', original)).toThrow();
      expect(annotations(() => verify(rewritten, ACTION, undefined, '.', original))).toContain(
        'rewrote content outside the section markers',
      );
    });
  });

  it('uses the generator plugin set and leaves unsupported fenced JavaScript unchanged', () => {
    const action = ACTION.replace(
      'description: __bold__',
      'description: |-\n  Intro\n  ```javascript\n  const x={a:1}\n  ```',
    );
    const readme = README.replace('**bold**', 'Intro\n\n```javascript\nconst x={a:1}\n```');
    expect(verify(readme, action)).toContain('All contract checks passed');
  });
});
