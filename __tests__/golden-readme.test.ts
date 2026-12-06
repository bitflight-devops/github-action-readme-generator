/**
 * Golden-file test: the complete README generated from a fixed fixture must
 * equal a stored, hand-reviewed document, byte for byte.
 *
 * Complements the semantic checks in integration-readme-contract.test.ts. The
 * fixture covers all eight generated sections plus author text around them.
 *
 * Deterministic by construction: no git repository, so no tag lookup, and the
 * version comes from `versioning:override` rather than from tags or
 * package.json. Owner and repo are explicit, `GITHUB_*` variables are cleared,
 * and prettier is pinned on.
 *
 * Updating the expected file is a deliberate act. Regenerate with
 * `UPDATE_GOLDEN=1 npm run test -- golden-readme`, then review the diff of
 * `README.expected.md` by eye; it is not meant to be accepted unread.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import Inputs from '../src/inputs.js';
import LogTask from '../src/logtask/index.js';
import { ReadmeGenerator } from '../src/readme-generator.js';

const FIXTURE_DIR = path.resolve('__tests__/fixtures/golden');
const EXPECTED_PATH = path.join(FIXTURE_DIR, 'README.expected.md');

describe('golden README', () => {
  let originalCwd: string;
  let tempDir: string;

  const generate = async (): Promise<string> => {
    const actionPath = path.join(tempDir, 'action.yml');
    const readmePath = path.join(tempDir, 'README.md');
    for (const name of [
      'GITHUB_REPOSITORY',
      'GITHUB_EVENT_PATH',
      'GITHUB_REF_NAME',
      'GITHUB_SHA',
      'npm_package_version',
    ]) {
      vi.stubEnv(name, '');
    }
    vi.stubEnv('INPUT_ACTION', actionPath);
    vi.stubEnv('INPUT_README', readmePath);

    fs.writeFileSync(
      path.join(tempDir, '.ghadocs.json'),
      JSON.stringify({
        owner: 'golden-owner',
        repo: 'golden-repo',
        paths: { action: actionPath, readme: readmePath },
        sections: [
          'title',
          'branding',
          'description',
          'usage',
          'inputs',
          'outputs',
          'contents',
          'badges',
        ],
        title_prefix: 'GitHub Action: ',
        branding_svg_path: '.github/ghadocs/branding.svg',
        branding_as_title_prefix: true,
        prettier: true,
        versioning: {
          enabled: true,
          source: 'explicit',
          override: '1.2.3',
          prefix: 'v',
          badge: true,
        },
      }),
    );

    const log = new LogTask('golden');
    const inputs = new Inputs({ configPath: path.join(tempDir, '.ghadocs.json') }, log);
    await new ReadmeGenerator(inputs, log).generate();
    return fs.readFileSync(readmePath, 'utf8');
  };

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gha-golden-'));
    process.chdir(tempDir);
    fs.copyFileSync(path.join(FIXTURE_DIR, 'action.yml'), path.join(tempDir, 'action.yml'));
    fs.copyFileSync(path.join(FIXTURE_DIR, 'README.input.md'), path.join(tempDir, 'README.md'));
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  /** Replaces every start/end marker pair and what lies between them with a token. */
  const stripSpans = (readme: string): string =>
    readme.replaceAll(/<!-- start (\w+) -->[\s\S]*?<!-- end \1 -->/g, '[span $1]');

  it('matches the stored expected README exactly', async () => {
    const generated = await generate();

    if (process.env.UPDATE_GOLDEN === '1') {
      if (process.env.CI) {
        throw new Error(
          'UPDATE_GOLDEN must not be set in CI: the golden file may not rewrite itself.',
        );
      }
      fs.writeFileSync(EXPECTED_PATH, generated);
    }

    expect(generated).toBe(fs.readFileSync(EXPECTED_PATH, 'utf8'));
  });

  it('leaves the author text outside the markers untouched', async () => {
    const generated = await generate();
    const input = fs.readFileSync(path.join(FIXTURE_DIR, 'README.input.md'), 'utf8');

    expect(stripSpans(generated)).toBe(stripSpans(input));
  });

  it('keeps CRLF throughout a CRLF README, with the same content as LF', async () => {
    const input = fs.readFileSync(path.join(FIXTURE_DIR, 'README.input.md'), 'utf8');
    fs.writeFileSync(path.join(tempDir, 'README.md'), input.replaceAll('\n', '\r\n'));

    const generated = await generate();

    expect(generated).toBe(
      fs.readFileSync(EXPECTED_PATH, 'utf8').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n'),
    );
  });

  it('handles an action with no inputs and no outputs', async () => {
    fs.writeFileSync(
      path.join(tempDir, 'action.yml'),
      'name: Bare Action\ndescription: Declares nothing.\nruns:\n  using: node20\n  main: index.js\n',
    );
    const input = fs.readFileSync(path.join(FIXTURE_DIR, 'README.input.md'), 'utf8');

    const generated = await generate();

    expect(stripSpans(generated)).toBe(stripSpans(input));
    expect(generated).toContain('Declares nothing.');
    expect(generated).toContain('golden-owner/golden-repo@v1.2.3');
    expect(generated).not.toMatch(/undefined|ERROR/);
  });
});
