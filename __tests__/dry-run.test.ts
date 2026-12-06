/**
 * `--dry-run` and `--show-diff` are opt-in. Everything here runs the real
 * pipeline against a temp directory, because the promise is about bytes on
 * disk: a dry run writes none, a diff run prints what a normal run would
 * write, and a run with neither flag behaves as it did before they existed.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import Inputs from '../src/inputs.js';
import LogTask from '../src/logtask/index.js';
import { ReadmeGenerator } from '../src/readme-generator.js';
import save from '../src/save.js';

const ACTION_YML = `name: Dry Run Action
description: An action used to check dry runs
branding:
  icon: book-open
  color: yellow
inputs:
  plain_input:
    description: A plain input
    required: false
    default: 'plain-default'
outputs:
  first_output:
    description: The first output
runs:
  using: node20
  main: index.js
`;

// Author text outside the markers is deliberately unformatted and ends with no
// newline, so any rewrite of it shows up as a byte difference.
const OUTSIDE_HEAD =
  '#   Hand   written   title  \r\n\r\nSome  *prose*   the author keeps.\r\n\r\n';
const OUTSIDE_TAIL = '\r\n\r\nTrailing   text   without newline';
const README = `${OUTSIDE_HEAD}<!-- start title -->\r\n<!-- end title -->\r\n<!-- start branding -->\r\n<!-- end branding -->\r\n<!-- start inputs -->\r\nstale\r\n<!-- end inputs -->${OUTSIDE_TAIL}`;

describe('--dry-run and --show-diff', () => {
  let originalCwd: string;
  let tempDir: string;
  let readmePath: string;
  let configPath: string;
  let svgPath: string;
  let stdout: string[];

  /** What was printed, less the tool's own `[LEVEL]` log lines and `::` commands. */
  const printedDiff = (): string =>
    stdout
      .join('')
      .split('\n')
      .filter((line) => !/^(\[|::)/.test(line))
      .join('\n')
      .trim();

  const run = async (flags: Record<string, string> = {}): Promise<Inputs> => {
    vi.stubEnv('GITHUB_REPOSITORY', '');
    vi.stubEnv('GITHUB_EVENT_PATH', '');
    vi.stubEnv('INPUT_OWNER', 'dry-owner');
    vi.stubEnv('INPUT_REPO', 'dry-repo');
    vi.stubEnv('INPUT_ACTION', path.join(tempDir, 'action.yml'));
    vi.stubEnv('INPUT_README', readmePath);
    vi.stubEnv('INPUT_BRANDING_SVG_PATH', svgPath);
    vi.stubEnv('INPUT_SAVE', 'true');
    for (const [key, value] of Object.entries(flags)) {
      vi.stubEnv(`INPUT_${key.toUpperCase()}`, value);
    }
    const log = new LogTask('dry-run');
    const inputs = new Inputs({ configPath }, log);
    await new ReadmeGenerator(inputs, log).generate();
    await save(inputs, log);
    return inputs;
  };

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gha-dry-run-'));
    process.chdir(tempDir);
    readmePath = path.join(tempDir, 'README.md');
    configPath = path.join(tempDir, '.ghadocs.json');
    svgPath = path.join(tempDir, '.github', 'ghadocs', 'branding.svg');
    fs.writeFileSync(path.join(tempDir, 'action.yml'), ACTION_YML);
    fs.writeFileSync(readmePath, README);
    fs.mkdirSync(path.join(tempDir, '.git'));
    fs.writeFileSync(
      path.join(tempDir, '.git', 'config'),
      '[remote "origin"]\n\turl = https://github.com/dry-owner/dry-repo.git\n',
    );
    fs.writeFileSync(path.join(tempDir, 'package.json'), '{"name":"x","version":"1.2.3"}');
    stdout = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('default behaviour is unchanged', () => {
    it('writes the README, the branding svg and the config, and prints no diff', async () => {
      await run();

      const written = fs.readFileSync(readmePath, 'utf8');
      expect(written).not.toBe(README);
      expect(written).toContain('plain_input');
      expect(fs.existsSync(svgPath)).toBe(true);
      expect(fs.existsSync(configPath)).toBe(true);
      expect(printedDiff()).toBe('');
    });

    it('keeps the original log lines', async () => {
      await run();

      const output = stdout.join('');
      expect(output).toContain('branding svg successfully created');
      expect(output).not.toContain('would be created');
    });

    it('keeps every byte outside the markers, including CRLF endings', async () => {
      await run();

      const written = fs.readFileSync(readmePath, 'utf8');
      expect(written.startsWith(OUTSIDE_HEAD)).toBe(true);
      expect(written.endsWith(OUTSIDE_TAIL)).toBe(true);
    });
  });

  describe('--dry-run', () => {
    it('leaves the README byte-identical', async () => {
      await run({ dry_run: 'true' });

      expect(fs.readFileSync(readmePath, 'utf8')).toBe(README);
    });

    it('writes no branding svg, no svg directory and no .ghadocs.json', async () => {
      await run({ dry_run: 'true' });

      expect(fs.existsSync(svgPath)).toBe(false);
      expect(fs.existsSync(path.join(tempDir, '.github'))).toBe(false);
      expect(fs.existsSync(configPath)).toBe(false);
    });

    it('creates no files anywhere in the working tree', async () => {
      const before = fs
        .readdirSync(tempDir, { encoding: 'utf8', recursive: true })
        .toSorted((a, b) => a.localeCompare(b));

      await run({ dry_run: 'true' });

      expect(
        fs
          .readdirSync(tempDir, { encoding: 'utf8', recursive: true })
          .toSorted((a, b) => a.localeCompare(b)),
      ).toEqual(before);
    });

    it('does not touch an existing .ghadocs.json', async () => {
      fs.writeFileSync(configPath, '{"owner":"keep"}');

      await run({ dry_run: 'true' });

      expect(fs.readFileSync(configPath, 'utf8')).toBe('{"owner":"keep"}');
    });

    it('prints no diff unless --show-diff is also given', async () => {
      await run({ dry_run: 'true' });

      expect(printedDiff()).toBe('');
    });

    it.each(['YES', 'On', '1', 'True'])('accepts %s as on, case-insensitively', async (value) => {
      await run({ dry_run: value });

      expect(fs.readFileSync(readmePath, 'utf8')).toBe(README);
      expect(fs.existsSync(configPath)).toBe(false);
    });

    it('does not fail open on an unrecognised value: it warns and writes nothing', async () => {
      await run({ dry_run: 'maybe' });

      expect(fs.readFileSync(readmePath, 'utf8')).toBe(README);
      expect(fs.existsSync(svgPath)).toBe(false);
      expect(fs.existsSync(configPath)).toBe(false);
      expect(stdout.join('')).toContain('Unrecognised value for --dry-run: "maybe"');
    });

    it.each(['no', 'OFF', '0', 'False'])('accepts %s as off', async (value) => {
      await run({ dry_run: value });

      expect(fs.readFileSync(readmePath, 'utf8')).not.toBe(README);
    });

    it('logs what it would create, not what it created', async () => {
      await run({ dry_run: 'true' });

      const output = stdout.join('');
      expect(output).toContain('branding svg would be created');
      expect(output).not.toContain('successfully created');
      expect(output).not.toContain('Generating action.yml branding image');
    });

    it('accepts the string "false" as off', async () => {
      await run({ dry_run: 'false' });

      expect(fs.readFileSync(readmePath, 'utf8')).not.toBe(README);
    });
  });

  describe('--show-diff', () => {
    it('with --dry-run prints a unified diff of what would change and writes nothing', async () => {
      await run({ dry_run: 'true', show_diff: 'true' });

      const output = printedDiff();
      expect(output).toContain('--- ');
      expect(output).toContain('+++ ');
      expect(output).toMatch(/^@@ /m);
      expect(output).toContain('plain_input');
      expect(fs.readFileSync(readmePath, 'utf8')).toBe(README);
      expect(fs.existsSync(configPath)).toBe(false);
    });

    it('prints the same diff a normal run then writes', async () => {
      await run({ dry_run: 'true', show_diff: 'true' });
      const previewed = printedDiff();
      expect(previewed).toMatch(/^@@ /m);
      stdout.length = 0;

      await run({ show_diff: 'true' });

      expect(printedDiff()).toBe(previewed);
    });

    it('prints nothing when the README is already current', async () => {
      await run();
      stdout.length = 0;
      const current = fs.readFileSync(readmePath, 'utf8');

      await run({ dry_run: 'true', show_diff: 'true' });

      expect(printedDiff()).toBe('');
      expect(fs.readFileSync(readmePath, 'utf8')).toBe(current);
    });

    it('without --dry-run prints the diff and still writes', async () => {
      await run({ show_diff: 'true' });

      expect(printedDiff()).toMatch(/^@@ /m);
      expect(fs.readFileSync(readmePath, 'utf8')).not.toBe(README);
      expect(fs.existsSync(configPath)).toBe(true);
    });
  });

  describe('action outputs', () => {
    let outputFile: string;

    beforeEach(() => {
      outputFile = path.join(tempDir, 'github-output.txt');
      vi.stubEnv('GITHUB_ACTIONS', 'true');
      vi.stubEnv('GITHUB_OUTPUT', outputFile);
      fs.writeFileSync(outputFile, '');
    });

    const outputs = (): string =>
      fs.existsSync(outputFile) ? fs.readFileSync(outputFile, 'utf8') : '';

    it('are set by a normal run', async () => {
      await run();

      for (const name of ['readme', 'readme_before', 'readme_after', 'sections']) {
        expect(outputs()).toContain(`${name}<<`);
      }
    });

    it('are all left unset by a dry run', async () => {
      await run({ dry_run: 'true', show_diff: 'true' });

      expect(outputs()).toBe('');
    });
  });
});
