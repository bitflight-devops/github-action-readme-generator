# The tool's contract

What this generator promises and what it does not. Written for contributors and
AI agents: read this before changing generation behaviour or writing a test that
asserts what the output "should" look like.

**Durable design only.** Where a live defect changes how you must write code
today, state the rule and link its issue, never the bug — the "Working
discipline" rule in `AGENTS.md`. Convergence, below, is the one instance.

## Mission, in one paragraph

A one-way projector: it reads `action.yml` plus a config cascade, renders a
fixed set of views of that metadata, and splices each into the matching
`<!-- start X -->…<!-- end X -->` pair of a target README. Nothing flows back
the other way. It runs both as a CLI and as a GitHub Action, against its own
repository and against arbitrary third-party ones.

## Content outside the markers is the user's, not ours

Everything the tool does rests on this. A change that rewrites text outside a
marker pair is a breaking change even if every test passes.

Treat marker boundaries as ownership boundaries for what the _generator_
writes: every span it composes goes between a pair, and no new behaviour may
depend on whole-document formatting. Prettier is held to the same boundary.
`readme-editor.ts` extracts each span it replaced, formats that text on its
own, and splices the result back, so the bytes outside a pair come through
untouched at either `pretty` setting. `pretty` decides whether the generated
spans are formatted, nothing wider.

Two consequences for the formatter. Each span is formatted with no knowledge of
the rest of the document, so nothing it produces may depend on surrounding
content — a table's column padding is computed from that table alone. And a
README this tool has never touched stays as its author left it, however
unformatted: a first run's diff covers the spans and no other line.

Only a span written with its blank-line padding is formatted. A span written
without it (`updateSection`'s `addNewlines: false`) sits inline, where
Markdown's block rules would rewrite it, so it is written exactly as composed at
either `pretty` setting.

Generated spans take the document's line ending. A README that is CRLF
throughout is edited as LF in memory and written back as CRLF, which round-trips
every byte outside the markers exactly. A README that mixes the two keeps its
bytes, and its spans are written as LF, because no single ending reproduces it.

Which bytes are a span is a separate question, decided by `src/markers.ts`
rather than by the formatter. A marker straight after a backtick or a backslash
is quoted, and is never a marker. A marker inside closed code — inline code, an
indented code block, or a fenced code block that its closing fence ends — is an
example and does not count. A marker inside a fence that nothing closes does
count: that fence runs to the end of the document, and text generated from an
action's metadata can hold one, so treating it as code would hide every marker
after it. A section is filled only when the markers that count are one start
marker and one end marker after it. Any other shape leaves the section
unchanged, with a warning naming the marker lines, because any guess at the
intended pair would replace text outside it.

The line break and indentation before an end marker that starts its line belong
to the marker, not the span. A padded span always puts its end marker on its
own line.

## What is guaranteed, and what is prettier's

The generator's own output is deliberately plain; nearly everything that makes
the committed README _look_ tidy comes from prettier afterwards.

| Property                                                                           | Source                                              |
| ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| Marker text preserved; only the span between a pair is replaced                    | this tool (`readme-editor.ts`)                      |
| Inputs/outputs rows in `action.yml` declaration order                              | this tool                                           |
| Cell escaping: `\|`→`\\\|`, newline→`<br />`, backticks→`<code>`, `><!--`→`>\<!--` | this tool (`markdowner/index.ts`)                   |
| First column rendered `<b><code>name</code></b>`                                   | this tool                                           |
| Usage values emitted as `key: ''` (single quotes)                                  | this tool (`update-usage.ts`)                       |
| Optional inputs marked `__false__`                                                 | this tool (`update-inputs.ts`)                      |
| **Table column padding and alignment**                                             | **prettier** — the generator emits `\|---\|---\|`   |
| **`__false__` rendered as `**false**`**                                            | **prettier**                                        |
| **`key: ''` rendered as `key: ""`**                                                | **prettier**, and only when the fence is valid YAML |
| **Trailing whitespace trimmed**                                                    | **prettier**                                        |
| **Formatting of the generated spans, and of nothing outside them**                 | **prettier**, and only with `pretty` on             |

Practical consequence for tests: asserting padded table delimiters, `**false**`,
or double-quoted YAML values is asserting _prettier's_ behaviour. Against a
third-party README those assertions prove nothing, because that repository may
already run prettier itself. `scripts/verify-readme-contract.mjs` deliberately
asserts none of them; `__tests__/integration-readme-contract.test.ts` does
assert padding, and can only do so because its fixture starts as bare markers.

What the verifier does assert about the formatter is its scope, and it asks
only the original where the boundaries are. It cuts the original into the
chunks outside its section spans, each carrying the markers that bound it, then
walks the generated README: those chunks, in order, one generated span between
each neighbouring pair, nothing left over. Asking the generated document where
its own markers are is what would measure a run against a boundary that run had
moved — a swallowed paragraph or a duplicated tail would then sit inside the
span and go unseen. In the walk they have nowhere to go.

A marker the generation writes into a span is reported separately, because it
competes to be that section's boundary on the next run. It fails the check when
that section has a pair to steal, and is a warning when it has none.

## Dry run and diff are opt-in

`--dry-run` and `--show-diff` default to off, and with both unset the run takes
the original path: nothing about output or exit status differs. A dry run
renders the README through the same `renderContent` that `dumpToFile` writes, so
a preview cannot differ from a write. It skips every file the tool creates:
the README, the branding SVG (and its directory), and `.ghadocs.json`. It also
sets none of the Action outputs: `readme`, `readme_before`, `readme_after` and
`sections`. Log lines say "would" for what was not written. Any new write path
or output must check `isDryRunEnabled`.

The flags must not fail open. `parseFlag` (`src/flags.ts`) accepts
`true`/`1`/`yes`/`on` and `false`/`0`/`no`/`off`/empty, case-insensitively, and
treats any other value as on, with a warning. `action.yml` declares both as
inputs defaulting to `'false'`.

The diff is written to stdout, the same stream as the log lines, which are not
moved. A changed region of more than a few thousand lines is shown as one
replacement under a `# note:` line rather than minimised.

## One pass converges

A single generation reaches the fixed point. Run three consecutive generations
without external changes: passes 1, 2 and 3 must be byte-identical. Pass 1
against pass 2 is the convergence check; pass 3 against pass 2 confirms
idempotence.

Every section is generated from the same inputs, and `contents` indexes the
README only after every other section has been written, so it sees this run's
headings rather than the previous run's. A new section that reads the README
must also run after the sections it reads.

## Version resolution

Every git command runs in `path.dirname(action.yml)`, not the working
directory. `versioning:source` (default `git-tag`) selects the strategy:

- `git-tag` — `git describe --tags --abbrev=0`, then `package.json`, then
  `npm_package_version`, then `0.0.0`. **This is the only source with a
  fallback chain.**
- `package-json`, `git-branch`, `git-sha` — no fallback; straight to `0.0.0`.
- `explicit` — `versioning:override`, else `0.0.0`.

A non-empty `versioning:override` overrides whatever was detected, for every
source. The `versioning:prefix` (default `v`) is applied except for
`git-branch` and `git-sha`.

Run `git fetch --tags` before generating, and read the version the run reports
(grep the run's output for `Version string:` — the log's bracketed fields are
padded to a shared width). `actions/checkout` produces a shallow,
tagless clone by default, and an incomplete tag set resolves to a real but older
tag while a fully tagless one walks the chain to `0.0.0` — neither says so
(#667).

## This repository's own README spans

The spans in this repository's README are refreshed when a release is cut, so
`main` can lawfully carry stale spans between a change and its release. A gate
over the whole branch would therefore fail unrelated pull requests. Instead
`.github/workflows/readme-spans.yml` runs on pull requests that touch what the
generator reads (`action.yml`, `src/`, the dependencies) and fails when they
leave the spans stale. `scripts/check-readme-spans.mjs` pins the version to the
one the usage span already shows, so the result does not depend on which tags
the checkout can see, and it looks only at the files the generator owns.

## Running against third-party repositories

This is the case the tool exists for and the case least covered by unit tests;
`.github/workflows/integration-test.yml` is what exercises it.

- `GITHUB_REPOSITORY` names the **workflow's** repo, not the one being
  documented. Never resolve owner/repo from it, or from `process.cwd()`.
- `actions/checkout` produces a shallow clone with no tags, and writes remote
  URLs without a `.git` suffix.
- Zero-input and zero-output actions are ordinary third-party shapes, not edge
  cases.

## Published pre-commit hook

The pre-commit manifest is an adapter to the released CLI, not a second installation of this development repository. `.pre-commit-hooks.yaml` uses `unsupported_script`; `scripts/pre-commit-hook.sh` requires the consumer's Node.js runtime and executes `dist/bin/index.js` from the selected repository revision directly. It does not invoke npm/npx or install the development repository.

Consumer `args` are forwarded to the CLI. Staged filenames are not: `pass_filenames: false` keeps arbitrary staged paths from becoming CLI arguments. Action and README paths may therefore be supplied through the generator's normal CLI/config inputs, while configuration itself remains the consumer repository's `.ghadocs.json`.

A published pre-commit `rev` must be an immutable release tag containing the built `dist/bin/index.js` bundle. Do not document a moving major tag such as `v2`: pre-commit caches hook repositories by repository and revision string, so moving the same ref does not reliably refresh an existing consumer. Use exact release tags and let `pre-commit autoupdate` select newer ones.

## Published bundles are self-contained

A GitHub Actions runner gives this action no `node_modules` of its own. Every
runtime dependency must be present in the published bundle; `npm run build`
passing and the local test suite passing do not prove that contract.

**Before changing anything about bundling: run the built binary from a
directory with no `node_modules`.** `__tests__/integration-bundled-binary.test.ts`
is the guard for this.
