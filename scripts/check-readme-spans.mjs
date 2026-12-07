/**
 * Fails when this repository's own README spans are stale against `action.yml`.
 *
 * Runs the built generator over the working tree with the version pinned to the
 * one the README already shows, so the result does not depend on which git tags
 * the checkout can see (#667), then reports any difference in the files the
 * generator owns. Text outside the marker pairs is never touched by the
 * generator, so a difference here is always a stale generated span.
 *
 * Usage: node scripts/check-readme-spans.mjs [--cli <path to built CLI>]
 *
 * Run from the repository root of a git checkout whose `origin` points at the
 * repository, as `actions/checkout` leaves it. Exits non-zero on drift.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Only the usage span counts: prose elsewhere in a README may show other `uses:` examples.
const USAGE_SPAN = /<!-- start usage -->([\s\S]*?)<!-- end usage -->/;
const USES_LINE = /uses:\s*[\w.-]+\/[\w.-]+@([^\s`]+)/;
const GENERATED_PATHS = ['README.md', '.github/ghadocs', '.ghadocs.json'];

const argv = process.argv.slice(2);
const cliFlag = argv.indexOf('--cli');
const cli = cliFlag === -1 ? 'dist/bin/index.js' : argv[cliFlag + 1];

const usageSpan = USAGE_SPAN.exec(readFileSync('README.md', 'utf8'))?.[1] ?? '';
const version = USES_LINE.exec(usageSpan)?.[1];
if (!version) {
  console.log(
    '::error::README.md has no `uses: owner/repo@version` line inside its usage span to pin the version from',
  );
  process.exit(1);
}
console.log(`Generating with the version pinned to ${version}`);

const generation = spawnSync(
  process.execPath,
  [cli, '--version_source=explicit', `--version_override=${version}`],
  { stdio: 'inherit' },
);
if (generation.status !== 0) {
  console.log(`::error::The generator exited with status ${generation.status}`);
  process.exit(1);
}

const status = spawnSync('git', ['status', '--porcelain', '--', ...GENERATED_PATHS], {
  encoding: 'utf8',
});
if (status.stdout.trim() !== '') {
  const diff = spawnSync('git', ['diff', '--', ...GENERATED_PATHS], { encoding: 'utf8' });
  console.log(
    '::error::Generated README content is stale. Run `npm run build && npm run generate-docs`, ' +
      'keep the refreshed spans, and revert only the usage version line if it moved.',
  );
  console.log(status.stdout);
  console.log(diff.stdout);
  process.exit(1);
}
console.log('README spans are current');
