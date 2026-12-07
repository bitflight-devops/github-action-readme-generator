import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it } from 'vite-plus/test';

const SCRIPT = path.resolve('scripts/check-readme-spans.mjs');
const temporaryDirectories: string[] = [];

const README = [
  '# Title',
  '',
  'Author text.',
  '',
  '<!-- start usage -->',
  '```yaml',
  '- uses: owner/repo@v1.2.3',
  '```',
  '<!-- end usage -->',
  '',
].join('\n');

/** A stand-in generator: writes `rewrite` into README.md and records its arguments. */
function fakeCli(directory: string, rewrite: string | undefined): string {
  const file = path.join(directory, 'fake-cli.mjs');
  fs.writeFileSync(
    file,
    `import fs from 'node:fs';
fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));
${rewrite === undefined ? '' : `fs.writeFileSync('README.md', ${JSON.stringify(rewrite)});`}
`,
  );
  return file;
}

function repository(readme: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'check-spans-'));
  temporaryDirectories.push(directory);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory });
  git('init', '-q');
  fs.writeFileSync(path.join(directory, 'README.md'), readme);
  git('add', '-A');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=n', 'commit', '-qm', 'init');
  return directory;
}

function run(directory: string, cli: string) {
  return spawnSync(process.execPath, [SCRIPT, '--cli', cli], { cwd: directory, encoding: 'utf8' });
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('check-readme-spans', () => {
  it('passes when generation changes nothing, pinning the version the README shows', () => {
    const directory = repository(README);
    const result = run(directory, fakeCli(directory, undefined));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('README spans are current');
    const args = JSON.parse(fs.readFileSync(path.join(directory, 'args.json'), 'utf8'));
    expect(args).toEqual(['--version_source=explicit', '--version_override=v1.2.3']);
  });

  it('fails and shows the diff when generation rewrites a span', () => {
    const directory = repository(README);
    const result = run(directory, fakeCli(directory, README.replace('Author text.', 'Changed.')));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('::error::Generated README content is stale');
    expect(result.stdout).toContain('-Author text.');
  });

  it('fails when the generator creates an untracked generated file', () => {
    const directory = repository(README);
    const cli = path.join(directory, 'cli.mjs');
    fs.writeFileSync(
      cli,
      "import fs from 'node:fs'; fs.mkdirSync('.github/ghadocs', {recursive: true}); fs.writeFileSync('.github/ghadocs/branding.svg', '<svg/>');",
    );
    expect(run(directory, cli).status).toBe(1);
  });

  it('pins from the usage span, not from prose that shows another uses: example', () => {
    const prose = README.replace('Author text.', 'Example: `uses: other/action@v9.9.9`');
    const directory = repository(prose);
    run(directory, fakeCli(directory, undefined));
    const args = JSON.parse(fs.readFileSync(path.join(directory, 'args.json'), 'utf8'));
    expect(args[1]).toBe('--version_override=v1.2.3');
  });

  it('fails when the README has no usage line to pin the version from', () => {
    const directory = repository('# Title\n');
    const result = run(directory, fakeCli(directory, undefined));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('no `uses: owner/repo@version` line');
  });

  it('fails when the generator itself fails', () => {
    const directory = repository(README);
    const cli = path.join(directory, 'cli.mjs');
    fs.writeFileSync(cli, 'process.exit(3);');
    const result = run(directory, cli);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('status 3');
  });
});
