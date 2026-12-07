/**
 * Asserts a generated README carries what this tool promises, against a real
 * repository rather than a fixture.
 *
 * `.github/workflows/integration-test.yml` runs the action over third-party
 * repositories. These checks validate the exact generated projection against
 * the target's own `action.yml`:
 *
 *   1. every declared input reaches the usage block, inside a fenced yaml
 *      `with:` mapping (omitted when the action declares none), under a resolved `uses: owner/repo@version` line;
 *   2. every input that declares a default has that default carried into the
 *      usage block as a `# Default:` comment;
 *   3. the inputs table carries a row per input whose description, default and
 *      required flag match `action.yml`;
 *   4. the outputs table carries a row per output whose description matches;
 *   5. the title, description and branding sections are non-empty.
 *
 * Deliberately NOT asserted:
 *
 * - **Table formatting / column padding.** Padding comes from prettier, not
 *   from this tool's own logic, and a third-party README may already be
 *   prettier-formatted by its own tooling. Asserting padding here would
 *   conflate "our formatter ran" with "their file was already formatted", so it
 *   tests nothing about this tool. The `pretty` toggle is covered instead in
 *   `__tests__/integration-readme-contract.test.ts`, against a fixture whose
 *   starting content is known.
 * - **That the README changed at all.** A target whose README is already
 *   up to date should come out byte-identical; a difference is not a success
 *   signal. The workflow asserts idempotency instead — a second run changes
 *   nothing.
 *
 * A section whose markers were absent before generation is skipped: third-party
 * repositories choose which sections they opt into. Every original marker pair
 * must remain present after generation.
 *
 * Usage: node scripts/verify-readme-contract.mjs <action.yml> <README.md> [original-README.md] [expected-repository]
 *
 * Exits non-zero when any check fails, printing each failure as a workflow
 * error annotation.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import GithubSlugger from 'github-slugger';
import * as markdown from 'prettier/plugins/markdown';
import * as yamlPlugin from 'prettier/plugins/yaml';
import { format } from 'prettier/standalone';
import YAML from 'yaml';

const [actionPath, readmePath, originalReadmePath, expectedRepository] = process.argv.slice(2);

if (!actionPath || !readmePath) {
  console.log(
    'usage: node scripts/verify-readme-contract.mjs <action.yml> <README.md> [original-README.md] [expected-repository]',
  );
  process.exit(2);
}

const action = YAML.parse(fs.readFileSync(actionPath, 'utf8')) ?? {};
const readme = fs.readFileSync(readmePath, 'utf8');
const originalReadme = originalReadmePath ? fs.readFileSync(originalReadmePath, 'utf8') : null;
const configPath = path.resolve('.ghadocs.json');
const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : {};
const prettierEnabled =
  config.prettier === undefined || config.prettier === true || config.prettier === 'true';

const versionTagPattern = /^v?\d+(?:\.\d+)*$/;
const mostSpecificTag = (tags) => {
  const versionTags = tags.filter((tag) => versionTagPattern.test(tag));
  const candidates = versionTags.length > 0 ? versionTags : tags;
  const specificity = (tag) => tag.replace(/^v/, '').split('.').length;
  return [...candidates].sort((a, b) => specificity(b) - specificity(a) || b.length - a.length)[0];
};

/** Resolves the default generated version independently of README content. */
const expectedVersion = () => {
  const actionDirectory = path.dirname(path.resolve(actionPath));
  const git = (arguments_) =>
    execFileSync('git', arguments_, {
      cwd: actionDirectory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  let detected;
  try {
    let nearestTag;
    try {
      nearestTag = git(['describe', '--tags', '--abbrev=0']);
    } catch {
      nearestTag = git(['tag', '-l', 'v*', '--sort=-v:refname']).split('\n').filter(Boolean)[0];
    }
    if (nearestTag) {
      const tags = git(['tag', '--points-at', nearestTag]).split('\n').filter(Boolean);
      detected = mostSpecificTag(tags.length > 0 ? tags : [nearestTag]).replace(/^v/, '');
    }
  } catch {
    // A package version is the production fallback when git metadata is absent.
  }
  if (!detected) {
    try {
      detected = JSON.parse(
        fs.readFileSync(path.join(actionDirectory, 'package.json'), 'utf8'),
      ).version;
    } catch {}
  }
  detected ||= process.env.npm_package_version;
  const version = String(detected || '0.0.0');
  return version.startsWith('v') ? version : `v${version}`;
};

const failures = [];
const ok = (message) => console.log(`✓ ${message}`);
const skip = (message) => console.log(`::notice::${message}`);
const fail = (message) => {
  failures.push(message);
  console.log(`::error::${message}`);
};

/**
 * The half-open ranges whose markers are examples, from prettier's parser:
 * inline code, indented code, and fenced code that its closing fence ends. A
 * fence that nothing closes runs to the end of the document and is not one.
 */
const exampleRanges = (source) => {
  const shift = source.startsWith('﻿') ? 1 : 0;
  const ranges = [];
  // Only a fenced block can be unclosed. Its node starts at its fence; an
  // indented block's node starts at its indentation, and inline code is its
  // own node kind.
  const closedFence = (text) => {
    const lines = text.split('\n');
    const opener = /^(`{3,}|~{3,})/.exec(lines[0])?.[1];
    if (!opener) return true;
    const closer = lines
      .at(-1)
      .replace(/^[\t >]*/, '')
      .trimEnd();
    return (
      lines.length > 1 &&
      closer.length >= opener.length &&
      /^(`+|~+)$/.test(closer) &&
      closer[0] === opener[0]
    );
  };
  const walk = (node) => {
    if ((node.type === 'code' || node.type === 'inlineCode') && node.position) {
      const from = node.position.start.offset + shift;
      const to = node.position.end.offset + shift;
      if (node.type === 'inlineCode' || closedFence(source.slice(from, to)))
        ranges.push([from, to]);
    }
    (node.children ?? []).forEach(walk);
  };
  walk(markdown.parsers.markdown.parse(source.slice(shift), {}));
  return ranges;
};

/**
 * The start and end markers that count for a section, as the offsets where
 * each `<!--` begins.
 *
 * Written apart from `src/markers.ts` on purpose, so each implementation
 * checks the other rather than agreeing by construction. The rules are the
 * same: a marker straight after a backtick or backslash is quoted, the name is
 * matched literally, and a marker inside closed code is an example.
 */
const markersOf = (source, name) => {
  const literal = name.replaceAll(/[$()*+.?[\\\]^{|}]/g, '\\$&');
  const find = (kind) =>
    [...source.matchAll(new RegExp(`(?<![\`\\\\])<!--\\s+${kind}\\s+${literal}\\s+-->`, 'g'))].map(
      (match) => ({ at: match.index, after: match.index + match[0].length }),
    );
  const starts = find('start');
  const ends = find('end');
  if (starts.length === 0 && ends.length === 0) return { starts, ends };
  const examples = exampleRanges(source);
  const counts = ({ at }) => !examples.some(([from, to]) => at >= from && at < to);
  return { starts: starts.filter(counts), ends: ends.filter(counts) };
};

/**
 * Half-open [start, end) of a section's body, or null when it has none.
 *
 * A body needs exactly one start marker and one end marker after it; the tool
 * leaves any other shape alone. The line break and indentation before an end
 * marker that starts its line belong to the marker's line, not to the body.
 */
const ownedBounds = (source, name) => {
  const { starts, ends } = markersOf(source, name);
  if (starts.length !== 1 || ends.length !== 1) return null;
  const from = starts[0].after;
  const end = ends[0].at;
  if (end < from) return null;
  const indent = /\n[\t ]*$/.exec(source.slice(from, end));
  return [from, indent ? end - indent[0].length : end];
};

/**
 * Content between a section's start and end markers, or null when absent.
 *
 * Returned with LF line endings: the generator writes a CRLF README's spans as
 * CRLF, and every content check below reads lines. The outside-content walk
 * compares the raw bytes instead, so a line ending changed outside the markers
 * still fails.
 */
const sectionFrom = (source, name, trim = true) => {
  const bounds = ownedBounds(source, name);
  if (bounds === null) return null;
  const body = source.slice(bounds[0], bounds[1]).replaceAll('\r\n', '\n');
  return trim ? body.trim() : body;
};

const section = (name) => sectionFrom(readme, name);

/** Every marker pair this tool knows how to fill. */
const generatedSections = [
  'title',
  'branding',
  'description',
  'usage',
  'inputs',
  'outputs',
  'contents',
  'badges',
];

/**
 * The original's text outside its section spans, in document order.
 *
 * Each chunk carries the markers that bound it, so together the chunks are the
 * whole of what the user owns. The generated README has to be these chunks, in
 * order, with one generated span between each neighbouring pair and nothing
 * left over — which is checkable without ever asking the generated document
 * where its own markers are. Asking it that is what let a run move a boundary
 * and then be measured against the boundary it moved to.
 */
const outsideChunks = (source) => {
  const bounds = generatedSections
    .map((name) => ({ name, at: ownedBounds(source, name) }))
    .filter((entry) => entry.at !== null)
    .sort((a, b) => a.at[0] - b.at[0]);

  const chunks = [];
  const names = [];
  let cursor = 0;
  for (const { name, at } of bounds) {
    // A pair nested inside one already taken would consume the same bytes
    // twice, so leave it to the surrounding span.
    if (at[0] < cursor) continue;
    chunks.push(source.slice(cursor, at[0]));
    names.push(name);
    cursor = at[1];
  }
  chunks.push(source.slice(cursor));
  return { chunks, names };
};

/** The live section markers in the generated README between two offsets. */
const markersIn = (from, to) => {
  const found = [];
  for (const name of generatedSections) {
    const { starts, ends } = markersOf(readme, name);
    for (const [kind, markers] of [
      ['start', starts],
      ['end', ends],
    ]) {
      if (markers.some(({ at }) => at >= from && at < to)) found.push({ kind, name });
    }
  }
  return found;
};

/** The 1-based line number of an offset. */
const lineAt = (source, offset) => source.slice(0, offset).split('\n').length;

if (originalReadme !== null) {
  for (const name of generatedSections) {
    if (sectionFrom(originalReadme, name) !== null && section(name) === null) {
      fail(`the generated README removed the original ${name} section marker pair`);
    }
  }

  // The contract's load-bearing promise: content outside the markers is the
  // user's. Generation replaces marker spans and formats those spans alone, so
  // every other byte — prose, tables, fences, trailing whitespace — must come
  // through untouched, whatever the `pretty` setting. See issue #668.
  //
  // Walked rather than compared: the generated README must be the original's
  // outside chunks, in order, with one span between each neighbouring pair and
  // nothing left over. A run that duplicated the tail or swallowed a paragraph
  // fails the walk, because what it added or dropped has nowhere to go.
  // A repeated marker outside code makes a section's pair ambiguous, and
  // the tool leaves that section alone. Named, so an unchanged section reads
  // as the reason rather than as a miss.
  for (const name of generatedSections) {
    const { starts, ends } = markersOf(originalReadme, name);
    if (starts.length > 1 || ends.length > 1) {
      skip(
        `the original repeats a marker for the ${name} section, so the tool leaves it unchanged`,
      );
    }
  }

  const { chunks, names } = outsideChunks(originalReadme);
  let cursor = 0;
  let intact = true;

  for (const [index, chunk] of chunks.entries()) {
    const at = index === 0 ? (readme.startsWith(chunk) ? 0 : -1) : readme.indexOf(chunk, cursor);
    if (at === -1) {
      fail(
        `the generated README rewrote content outside the section markers, around line ${lineAt(
          originalReadme,
          originalReadme.indexOf(chunk),
        )} of the original`,
      );
      intact = false;
      break;
    }

    // Between two chunks sits one generated span. A live section marker inside
    // it repeats that section's marker, so where the section has a pair, the
    // next run finds it ambiguous and stops updating it. Where it has none,
    // the marker is unpaired until the user adds the pair, which is a warning
    // rather than damage.
    if (index > 0) {
      for (const { kind, name } of markersIn(cursor, at)) {
        const message = `the generated ${names[index - 1]} section contains an unguarded ${kind} ${name} marker`;
        if (ownedBounds(originalReadme, name) === null) {
          skip(`${message}; harmless until this README opens a ${name} section`);
        } else {
          fail(message);
        }
      }
    }
    cursor = at + chunk.length;
  }

  if (intact && cursor !== readme.length) {
    fail(
      `the generated README added content outside the section markers, from line ${lineAt(
        readme,
        cursor,
      )}`,
    );
    intact = false;
  }

  if (intact) {
    ok('content outside the section markers is byte-identical to the original');
  }
}

/**
 * Reduces a table cell and an `action.yml` value to a comparable form.
 *
 * `src/sections/update-inputs.ts` and `src/helpers.ts` rewrite a description on
 * the way into a cell: newlines become `<br />`, backticks become `<code>`,
 * pipes are backslash-escaped, and the key is wrapped in `<b><code>`. Rather
 * than reproduce that pipeline in reverse, both sides are stripped to their
 * text content and their whitespace collapsed.
 */

/**
 * Removes markup tags, repeating until the string stops changing.
 *
 * A single pass is not enough: removing an inner tag can splice its
 * neighbours into a new one, so `<co<b></b>de>` would survive one pass as
 * `<code>`. Iterating to a fixed point is what makes the result independent of
 * how the input was nested. Comment markers are left alone — `<!--` does not
 * match, and descriptions that quote `<!-- start title -->` have to keep it to
 * compare against action.yml.
 * @param {string} input - Text that may contain markup tags.
 * @returns {string} The text with all tags removed.
 */
const stripTags = (input) => {
  let current = input;
  let previous;
  do {
    previous = current;
    current = current.replaceAll(/<\/?[a-z][a-z0-9]*\s*\/?>/gi, '');
  } while (current !== previous);
  return current;
};

const normalise = (value) =>
  stripTags(String(value ?? '').replaceAll(/<br\s*\/?>/gi, ' '))
    // src/markdowner/index.ts escapes `><!--` to `>\<!--` so a marker quoted
    // inside a table cell is not mistaken for a real section marker.
    .replaceAll('\\<', '<')
    .replaceAll('**', '')
    .replaceAll('`', '')
    .replaceAll(/\s+/g, ' ')
    .trim();

/** Decodes the escaping applied by markdownEscapeTableCell. */
const normaliseTableCell = (value) =>
  normalise(value).replaceAll(
    /(\\+)\|/g,
    (_match, slashes) => `${'\\'.repeat(Math.floor(slashes.length / 2))}|`,
  );

/** Applies the same optional Markdown formatting as the generated README. */
const generatedMarkdown = async (value) => {
  const source = String(value ?? '');
  const rendered = prettierEnabled
    ? await format(source, {
        parser: 'markdown',
        embeddedLanguageFormatting: 'auto',
        plugins: [markdown, yamlPlugin],
      })
    : source;
  return rendered.replaceAll('\r\n', '\n').trim();
};

/** Applies the same transforms as markdowner's table-cell projection. */
const generatedTableCell = async (value) =>
  generatedMarkdown(
    String(value ?? '')
      .trim()
      .replaceAll('\n', '<br />')
      .replaceAll(/\\+(?=\|)/g, (slashes) => slashes.repeat(2))
      .replaceAll('|', '\\|')
      .replaceAll(/`([^`]*)`/g, '<code>$1</code>')
      .replaceAll('><!--', '>\\<!--'),
  );

/**
 * `update-inputs.ts` truncates a description at its first blank line, so only
 * the leading paragraph is guaranteed to reach the table. Comparing on that
 * paragraph holds whether or not the YAML style preserved the blank line. The
 * trim-before-split order mirrors both table updaters.
 */
const firstParagraph = (value) =>
  String(value ?? '')
    .trim()
    .split('\n\n')[0];

/** Mirrors `rowHeader` in `src/helpers.ts`. */
const generatedRowHeader = (value) => {
  const source = String(value ?? '');
  if (!source) return '';
  const text = source
    .replaceAll(/\*\*(.*?)\*\*/g, '$1')
    .replaceAll(/\*(.*?)\*/g, '$1')
    .replaceAll(/~~(.*?)~~/g, '$1')
    .trim();
  return `<b><code>${text}</code></b>`;
};

/** Splits a Markdown table row at pipes preceded by an even backslash count. */
const cells = (row) => {
  const source = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const result = [];
  let cell = '';
  let backslashes = 0;
  for (const character of source) {
    if (character === '|' && backslashes % 2 === 0) {
      result.push(cell.trim());
      cell = '';
      backslashes = 0;
      continue;
    }
    cell += character;
    backslashes = character === '\\' ? backslashes + 1 : 0;
  }
  result.push(cell.trim());
  return result;
};

const inputs = action.inputs ?? {};
const outputs = action.outputs ?? {};
const inputKeys = Object.keys(inputs);
const outputKeys = Object.keys(outputs);

const usage = section('usage');
if (usage === null) {
  skip('no usage section markers in this README, skipping usage checks');
} else if (usage === '') {
  fail('the usage section is present but empty');
} else {
  // Everything below is checked against ONE parsed step, not against the
  // section as a whole.
  //
  // Searching the whole section only establishes that a fence, a `with:`, a
  // `uses:` and each input name exist *somewhere* in it. A section holding
  // three unrelated snippets — `uses:` in one, the inputs outside any `with:`
  // in another, a bare `with:` in a third — satisfies every one of those
  // independently while being unusable to anyone who copies it. `update-usage.ts`
  // emits exactly one fence, so requiring one is not a new constraint on the
  // generator; it is what makes these checks mean what they say.
  const fences = [...usage.matchAll(/^```ya?ml\n([\s\S]*?)^```/gm)].map((match) => match[1]);
  const generatedFence = fences.length === 1 ? `\`\`\`yaml\n${fences[0]}\`\`\`` : null;

  if (fences.length === 1) {
    ok('the usage block is a single fenced yaml code block');
  } else if (fences.length === 0) {
    fail('the usage block is not a fenced yaml code block');
  } else {
    fail(`the usage block holds ${fences.length} yaml fences, expected exactly one`);
  }

  const fence = fences.length === 1 ? fences[0] : null;
  if (generatedFence !== null && usage !== generatedFence) {
    fail('the usage section carries content outside the generated yaml fence');
  }

  let step = null;
  if (fence !== null) {
    try {
      const parsed = YAML.parse(fence);
      if (!Array.isArray(parsed) || parsed.length !== 1) {
        fail('the usage block must contain exactly one generated step');
      } else {
        const candidate = parsed[0];
        step =
          candidate !== null && typeof candidate === 'object' && 'uses' in candidate
            ? candidate
            : null;
        if (step !== null) {
          // A zero-input action has no `with:` stanza: a bare one parses as null.
          const expectedStepKeys = inputKeys.length === 0 ? ['uses'] : ['uses', 'with'];
          const stepKeys = Object.keys(step);
          const hasExactStepKeys =
            stepKeys.length === expectedStepKeys.length &&
            expectedStepKeys.every((key) => Object.hasOwn(step, key));
          if (!hasExactStepKeys) {
            fail(
              `the usage step properties do not match the generator — want ${expectedStepKeys.join(', ')}, got ${stepKeys.join(', ') || 'none'}`,
            );
          }
        }
      }
    } catch (error) {
      fail(`the usage block is not parseable yaml: ${error.message}`);
    }
    if (step === null) {
      fail('the usage block carries no step with a `uses:` key');
    }
  }

  // Anchored to the parsed step's own value. Several inputs quote
  // `uses: owner/repo@ref` inside their descriptions, which the generator folds
  // into the usage block as `#` comments — a textual match would accept one of
  // those as proof the version was resolved.
  const uses = step === null ? null : /^(\S+\/\S+)@(\S+)$/.exec(String(step.uses).trim());
  if (uses) {
    ok(`the usage block pins a version: ${uses[1]}@${uses[2]}`);
  } else if (step !== null) {
    fail(`the step's \`uses:\` is not \`owner/repo@version\`: ${JSON.stringify(step.uses)}`);
  }
  if (uses && expectedRepository) {
    const expected = `${expectedRepository}@${expectedVersion()}`;
    const actual = `${uses[1]}@${uses[2]}`;
    if (actual === expected) {
      ok(`the usage block targets the independently resolved action reference: ${expected}`);
    } else {
      fail(`the usage block targets ${actual}, expected ${expected}`);
    }
  }

  const withMapping =
    step !== null &&
    step.with !== null &&
    typeof step.with === 'object' &&
    !Array.isArray(step.with)
      ? step.with
      : null;
  const hasWith = step !== null && Object.hasOwn(step, 'with');

  if (step === null) {
    skip('no parsed step, skipping the `with:` and input checks');
  } else if (inputKeys.length === 0) {
    if (hasWith) {
      fail('the zero-input usage step carries a `with:` property, which the generator omits');
    } else {
      ok('the zero-input usage step carries no `with:` property');
    }
  } else if (!hasWith) {
    fail('the usage step carries no generated `with:` property');
  } else if (withMapping === null && inputKeys.length > 0) {
    fail('the usage step declares inputs but carries no `with:` mapping');
  } else {
    const present = new Set(Object.keys(withMapping ?? {}).map((key) => String(key)));
    const declared = new Set(inputKeys);
    const missing = inputKeys.filter((key) => !present.has(key));
    const stale = [...present].filter((key) => !declared.has(key));
    if (missing.length > 0 || stale.length > 0) {
      fail(
        `the usage step's \`with:\` keys do not match action.yml — missing: ${missing.join(', ') || 'none'}; stale: ${stale.join(', ') || 'none'}`,
      );
    } else {
      ok(`the usage step exactly projects all ${inputKeys.length} action.yml inputs`);
    }

    // Generated usage is a copyable template; every declared input value is
    // exactly the empty string.
    const valued = Object.entries(withMapping ?? {}).filter(([, value]) => value !== '');
    if (valued.length > 0) {
      fail(
        `the usage step carries values the generator does not emit — ${valued.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(', ')}`,
      );
    } else if (inputKeys.length > 0) {
      ok('every usage value is the empty placeholder the generator emits');
    }
  }

  // Compare each input's complete generated comment block in its own step.
  // Section-wide containment lets one description/default satisfy another,
  // while checking defaults only when currently declared admits stale comments
  // after a declaration is removed.
  const usageLines = (fence ?? '').split('\n');
  const commentBlockFor = (key) => {
    const at = usageLines.findIndex((line) => new RegExp(`^\\s*${key}:`).test(line));
    if (at === -1) return '';
    const block = [];
    for (let index = at - 1; index >= 0; index -= 1) {
      if (!/^\s*#/.test(usageLines[index])) break;
      block.unshift(usageLines[index]);
    }
    return block.join('\n');
  };

  const commentBodies = (block) =>
    block
      .split('\n')
      .map((line) => line.replace(/^\s*# ?/, ''))
      .join('\n');

  const generatedUsageComments = async (declaration) => {
    const formatted = await format(`Description: ${declaration?.description ?? ''}`, {
      semi: false,
      parser: 'markdown',
      proseWrap: 'always',
      plugins: [markdown, yamlPlugin],
    });
    const lines = formatted.split('\n');
    if (declaration?.default !== undefined) {
      const label = 'Default: ';
      const [first, ...continuations] = String(declaration.default).split(/\r\n|\n|\r/);
      lines.push(`${label}${first}`.trimEnd());
      for (const line of continuations) {
        lines.push(`${' '.repeat(label.length)}${line}`.trimEnd());
      }
    }
    return lines.join('\n');
  };

  const staleUsageComments = [];
  for (const key of inputKeys) {
    if (commentBodies(commentBlockFor(key)) !== (await generatedUsageComments(inputs[key]))) {
      staleUsageComments.push(key);
    }
  }
  if (staleUsageComments.length > 0) {
    fail(`usage comments do not exactly project action.yml: ${staleUsageComments.join(', ')}`);
  } else {
    ok(`all ${inputKeys.length} input descriptions and defaults reach the usage block`);
  }
}

/**
 * A table section that exists must carry one row per declared key, and each
 * row's cells must match `action.yml` — not merely mention the key.
 * @param {string} name - Section name, `inputs` or `outputs`.
 * @param {object} declared - The `action.yml` mapping for that section.
 * @param {Function} expectedCells - Maps a declaration to the cells to check,
 * as `[{ label, expected }]`. A null `expected` means "not asserted".
 */
const tableSection = async (name, declared, expectedCells) => {
  const body = section(name);
  const keys = Object.keys(declared);
  const expectedHeaders =
    name === 'inputs'
      ? ['**Input**', '**Description**', '**Default**', '**Required**']
      : ['**Output**', '**Description**', '**Value**'];
  if (body === null) {
    skip(`no ${name} section markers in this README, skipping`);
    return;
  }
  const tableRows = body.split('\n').filter((line) => line.trim().startsWith('|'));
  if (keys.length > 0 && tableRows.length !== body.split('\n').length) {
    fail(`the ${name} section carries content outside the generated table`);
    return;
  }
  if (tableRows.length > 0) {
    const header = cells(tableRows[0]);
    const delimiter = tableRows.length > 1 ? cells(tableRows[1]) : [];
    const columnCount = expectedHeaders.length;
    const validHeader =
      header.length === columnCount &&
      header.every((cell, index) => cell === expectedHeaders[index]);
    const validDelimiter =
      delimiter.length === columnCount && delimiter.every((cell) => /^-{3,}$/.test(cell));
    const validRowWidths = tableRows.slice(2).every((row) => cells(row).length === columnCount);
    if (!validHeader || !validDelimiter || !validRowWidths) {
      fail(
        `the ${name} table structure does not match the generated ${columnCount}-column header and delimiter`,
      );
      return;
    }
  }
  if (keys.length === 0) {
    if (body === '') ok(`the ${name} section has no stale content`);
    else fail(`action.yml declares no ${name}, but the ${name} section is not empty`);
    return;
  }
  const rows = tableRows;
  if (rows.length < 3) {
    fail(
      `the ${name} table has ${rows.length} row(s); expected a header, a delimiter and at least one entry`,
    );
    return;
  }

  // Data rows only. A target may declare an input named `Input` or an output
  // named `Output`, and the header's `**Input**` normalises to exactly that —
  // so searching the whole table matches the header first and compares its
  // labels against the declaration, failing a correct README.
  const dataRows = rows.slice(2);
  const rowKeys = dataRows.map((row) => normaliseTableCell(cells(row)[0]));
  const stale = rowKeys.filter((key) => !keys.includes(key));
  const duplicates = rowKeys.filter((key, index) => rowKeys.indexOf(key) !== index);
  const inDeclarationOrder =
    rowKeys.length === keys.length && rowKeys.every((key, index) => key === keys[index]);
  if (stale.length > 0 || duplicates.length > 0 || !inDeclarationOrder) {
    fail(
      `the ${name} table rows do not exactly match action.yml — stale: ${[...new Set(stale)].join(', ') || 'none'}; duplicates: ${[...new Set(duplicates)].join(', ') || 'none'}; order: ${inDeclarationOrder ? 'correct' : `want ${keys.join(', ')}, got ${rowKeys.join(', ')}`}`,
    );
  }

  let matched = 0;
  for (const key of keys) {
    const row = dataRows.find((candidate) => normaliseTableCell(cells(candidate)[0]) === key);
    if (!row) {
      fail(`the ${name} table has no row for the declared ${name.slice(0, -1)} \`${key}\``);
      continue;
    }
    const cellValues = cells(row);
    let rowOk = true;
    // The first column is generator-owned `rowHeader` markup; compare its
    // complete projection.
    const wantHeader = await generatedTableCell(generatedRowHeader(key));
    if ((await generatedMarkdown(cellValues[0])) !== wantHeader) {
      fail(
        `\`${key}\` is not wrapped as the generator writes it in the ${name} table — want ${JSON.stringify(wantHeader)}, got ${JSON.stringify(cellValues[0])}`,
      );
      rowOk = false;
    }
    for (const [index, { label, expected, markdown: isMarkdown, code }] of expectedCells(
      declared[key],
    ).entries()) {
      if (expected === null && !code) continue;
      const actual =
        isMarkdown || code
          ? await generatedMarkdown(cellValues[index + 1])
          : normaliseTableCell(cellValues[index + 1]);
      const want = isMarkdown
        ? await generatedTableCell(expected)
        : code === 'markdown'
          ? await generatedTableCell(expected === null || expected === '' ? '' : `\`${expected}\``)
          : code === 'html'
            ? await generatedTableCell(
                expected === null || expected === '' ? '' : `<code>${expected}</code>`,
              )
            : normalise(expected);
      if (actual !== want) {
        fail(
          `\`${key}\` ${label} in the ${name} table does not match action.yml — want ${JSON.stringify(want)}, got ${JSON.stringify(actual)}`,
        );
        rowOk = false;
      }
    }
    if (rowOk) matched += 1;
  }
  if (matched === keys.length) {
    ok(`all ${keys.length} ${name} rows match action.yml (description, default, required)`);
  }
};

// Columns per src/sections/update-inputs.ts: Input | Description | Default | Required
await tableSection('inputs', inputs, (declaration) => [
  { label: 'description', expected: firstParagraph(declaration?.description), markdown: true },
  {
    label: 'default',
    // Missing and empty-string defaults have empty cells. Every other declared
    // value is rendered as text, including `false`, `0`, and `null`.
    expected:
      declaration?.default === undefined || declaration.default === ''
        ? ''
        : String(declaration.default),
    code: 'html',
  },
  // The generator emits the flag emphasised — `update-inputs.ts` writes
  // `**true**` and `__false__` — so compare against that form through the same
  // formatter the README went through. Comparing the bare word instead means
  // reading it back through `normalise`, which strips `**` but not `__`: with
  // `pretty` on prettier rewrites `__false__` to `**false**` and it matches by
  // luck, and with `pretty` off the marker survives and the gate fails a
  // correctly generated README. Matching the emphasised form also catches a
  // flag that lost its markers, which the bare word could not.
  {
    label: 'required flag',
    expected: declaration?.required ? '**true**' : '__false__',
    markdown: true,
  },
]);

// Columns per src/sections/update-outputs.ts: Output | Description | Value
await tableSection('outputs', outputs, (declaration) => [
  { label: 'description', expected: firstParagraph(declaration?.description), markdown: true },
  { label: 'value', expected: declaration?.value ?? '', code: 'markdown' },
]);

/**
 * `src/constants.ts`. `Action.ts` assigns `this.branding` as an object literal
 * whose members fall back to these, so a target that declares no branding still
 * has branding by the time any updater sees it. Duplicated rather than imported
 * because this script is plain `.mjs` run against a checkout of any target.
 */
const DEFAULT_BRAND_ICON = 'activity';
const DEFAULT_BRAND_COLOR = 'blue';

/**
 * The metadata sections, checked against `action.yml` rather than for mere
 * presence. A target whose README already holds generated sections keeps them
 * verbatim if an updater stops running, so "non-empty" passes on stale content
 * — the failure this gate exists to catch.
 *
 * Each section declares how its body is compared, because the three are
 * templated differently:
 *
 * - `title` is `# {brand}{prefix}{name}` — every configurable part precedes the
 *   name, so the name is what the body must END with. Containment accepted a
 *   stale `# Release Action Legacy` for an action since renamed `Release
 *   Action`, which no templating can produce.
 * - `description` is the whole description, kept as written, so it is compared
 *   entire. Comparing the first paragraph passed a section holding only that
 *   paragraph — for a multi-paragraph description, precisely the stale state
 *   this gate is for. (`firstParagraph` is still
 *   right for the tables, where `update-inputs.ts` really does truncate.)
 * - `branding` is one `<img>` tag with no free parts: `updateBranding` fixes
 *   the width at `15%` and the alignment at `center`, and only the `src` comes
 *   from config. So it is compared whole. Pinning just src, icon and colour
 *   passes a section whose width or alignment has been mangled — the same
 *   stale-projection state the gate exists to catch. Branding is never absent:
 *   an omitted `branding:` block is projected as the defaults above, so there
 *   is nothing to skip.
 */
/** `generateImgMarkup` in src/sections/update-branding.ts, verbatim. */
const brandingImage = (width) =>
  `<img src="${config.branding_svg_path ?? '.github/ghadocs/branding.svg'}" width="${width}" align="center" alt="branding<icon:${action.branding?.icon ?? DEFAULT_BRAND_ICON} color:${action.branding?.color ?? DEFAULT_BRAND_COLOR}>" />`;

const titlePrefix = String(config.title_prefix ?? 'GitHub Action: ');
const titleBranding = config.branding_as_title_prefix ?? true;
// The widths are the two literals their callers pass: `update-title.ts` asks
// for `60px`, `update-branding.ts` for `15%`.
const titleImage = titleBranding ? `${brandingImage('60px')} ` : '';
const expectedBranding = await generatedMarkdown(brandingImage('15%'));
const expectedTitle = action.name ? `# ${titleImage}${titlePrefix}${action.name}` : null;
const normalisedExpectedTitle = expectedTitle ? await generatedMarkdown(expectedTitle) : null;
/**
 * Mirrors `descriptionMarkdown` in `src/sections/update-description.ts`: the
 * description is block Markdown, kept as written.
 */
const descriptionMarkdown = (value) => String(value).trim().replaceAll('\r\n', '\n');
const expectedDescription = action.description
  ? await generatedMarkdown(descriptionMarkdown(action.description))
  : null;

for (const name of ['title', 'description', 'branding']) {
  const body = section(name);
  if (body === null) {
    skip(`no ${name} section markers in this README, skipping`);
    continue;
  }
  // What the tool would project is decided BEFORE the section is judged empty,
  // so a target that declares no `name` or `description` is not failed for a
  // section the generator legitimately leaves alone. `branding` never lands
  // here: its expectations fall back to the defaults, so its list is never
  // empty and an empty branding section is always a failure.
  const hasExpectation =
    name === 'branding' || (name === 'title' ? expectedTitle : expectedDescription);
  if (!hasExpectation) {
    skip(`action.yml declares no ${name} metadata, so nothing is required in that section`);
    continue;
  }
  if (body === '') {
    fail(`the ${name} section is empty, but action.yml declares ${name} metadata to project`);
    continue;
  }
  const actual = await generatedMarkdown(body);
  let matches;
  if (name === 'title') matches = actual === normalisedExpectedTitle;
  else if (name === 'description') matches = actual === expectedDescription;
  else matches = actual === expectedBranding;
  if (matches) {
    ok(`the ${name} section carries the action's ${name} from action.yml`);
  } else {
    fail(
      `the ${name} section does not exactly project action.yml; section reads ${JSON.stringify(actual)}`,
    );
  }
}

/** Mirrors the heading extraction in `src/sections/update-contents.ts`. */
/**
 * Named entities decoded in headings. Any other named entity is left as
 * written (a documented limit); numeric entities are always decoded.
 */
const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hearts: '♥',
  times: '×',
  middot: '·',
  larr: '←',
  rarr: '→',
};

/**
 * Removes HTML comments, repeating until none remain so removal cannot
 * assemble a new comment opener from the surrounding text.
 * @param text - Heading source.
 * @returns {string} The text without comments.
 */
function stripHtmlComments(text) {
  let previous;
  let current = text;
  do {
    previous = current;
    current = current.replaceAll(/<!--[\s\S]*?-->/g, '');
  } while (current !== previous);
  return current;
}

/**
 * Removes inline HTML tags, repeating until nothing changes so that nested
 * input such as `<scr<b>ipt>` cannot leave a tag behind.
 * @param text - Text that may contain tags.
 * @returns {string} The text without tags.
 */
function stripHtmlTags(text) {
  let previous;
  let current = text;
  do {
    previous = current;
    current = current.replaceAll(/<\/?[A-Za-z][^>]*>/g, '');
  } while (current !== previous);
  return current;
}

/**
 * Removes images, then links left empty by that (a badge wrapped in a link).
 * @param text - Heading source.
 * @returns {string} The text without images and empty links.
 */
function removeImages(text, refs) {
  return text
    .replaceAll(/!\[[^\]]*]\([^)]*\)/g, '') // ![alt](src)
    .replaceAll(/\[\s*]\([^)]*\)/g, '') // [](url) left by a linked image
    .replaceAll(/!\[([^\]]*)]\[([^\]]*)]/g, (m, label, ref) =>
      refs.has(normalizeLabel(ref || label)) ? '' : m,
    ); // ![alt][ref], only when the reference is defined
}

/**
 * Normalises a link reference label the way Markdown matches them.
 * @param label - The label as written.
 * @returns The case-folded, whitespace-collapsed label.
 */
function normalizeLabel(label) {
  return label.trim().replaceAll(/\s+/g, ' ').toLowerCase();
}

const CODE_OPEN = '';
const CODE_CLOSE = '';
// Backslash-escaped punctuation is lifted out first so no later pass can treat it as
// markup (`\<tag>`, `\![x](y)`, `\&amp;`), then put back as the literal character.
const ESC_OPEN = '\uE002';
const ESC_CLOSE = '\uE003';

/**
 * Reduces heading source to the text GitHub renders, which is what its anchor
 * is computed from. Code spans are lifted out first so their content is never
 * touched by the later passes; then comments and tags are removed (autolinks
 * keep their URL), images and links are reduced, emphasis delimiters, backslash
 * escapes and entities are resolved. Whitespace is not trimmed after removals,
 * because GitHub keeps the space a removed image or tag leaves behind.
 * @param source - Heading text as written, without the leading #s.
 * @returns {string} The rendered text.
 */
function renderHeadingText(source, refs) {
  const codeSpans = [];
  const rendered = removeImages(
    stripHtmlTags(
      stripHtmlComments(
        source
          .trim()
          .replaceAll(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_m, _ticks, code) => {
            // CommonMark: one space of padding on each side is not part of the code.
            codeSpans.push(/^ .*[^ ].* $/s.test(code) ? code.slice(1, -1) : code);
            return `${CODE_OPEN}${codeSpans.length - 1}${CODE_CLOSE}`;
          })
          .replaceAll(
            /\\([!-/:-@[-`{-~])/g,
            (_m, ch) => `${ESC_OPEN}${ch.codePointAt(0)}${ESC_CLOSE}`,
          ),
      )
        .replaceAll(/<([A-Za-z][A-Za-z\d+.-]*:[^\s<>]*)>/g, '$1') // autolinks
        .replaceAll(/<([\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z\d](?:[A-Za-z\d.-]*[A-Za-z\d])?)>/g, '$1'), // email autolinks
    ),
    refs,
  )
    .replaceAll(/\[((?:[^[\]]|\[[^\]]*])+)]\([^)]*\)/g, '$1') // [x](url)
    .replaceAll(/\[([^\]]+)]\[([^\]]*)]/g, (m, label, ref) =>
      refs.has(normalizeLabel(ref || label)) ? label : m,
    ) // [x][ref], only when the reference is defined
    .replaceAll(/\*\*(.+?)\*\*/g, '$1') // strong
    .replaceAll(/(?<![\p{L}\p{N}])__(.+?)__(?![\p{L}\p{N}])/gu, '$1') // __strong__, not intraword
    .replaceAll(/\*(.+?)\*/g, '$1') // emphasis
    .replaceAll(/(?<![\p{L}\p{N}_])_(.+?)_(?![\p{L}\p{N}_])/gu, '$1') // _emphasis_
    .replaceAll(/&(?:#(\d+)|#[xX]([\da-fA-F]+)|([A-Za-z]+));/g, (m, dec, hex, name) => {
      if (name) return NAMED_ENTITIES[name] ?? m;
      const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : m;
    });
  return rendered
    .replaceAll(new RegExp(`${ESC_OPEN}(\\d+)${ESC_CLOSE}`, 'g'), (_m, code) =>
      String.fromCodePoint(Number(code)),
    )
    .replaceAll(
      new RegExp(`${CODE_OPEN}(\\d+)${CODE_CLOSE}`, 'g'),
      (_m, index) => codeSpans[Number(index)],
    );
}

const REFERENCE_DEFINITION = /^ {0,3}\[([^\]]+)]:\s*\S/;

/**
 * Labels of the link reference definitions that render, i.e. those outside
 * fenced code and HTML comments.
 * @param lines - The document, one entry per line.
 * @returns {Set<string>} Normalised labels.
 */
function referenceLabels(lines) {
  const labels = new Set();
  let fence;
  let inComment = false;
  for (const line of lines) {
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    const fenceMatch = /^\s*(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
    if (fence) {
      if (new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = undefined;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const label = REFERENCE_DEFINITION.exec(line)?.[1];
    if (label !== undefined) labels.add(normalizeLabel(label));
    if (/<!--(?![\s\S]*-->)/.test(line)) inComment = true;
  }
  return labels;
}

/**
 * Extracts every heading outside fenced code and HTML comment blocks, in
 * document order: ATX headings (levels 1-6, indented up to 3 spaces, optional
 * closing #s) and setext headings (one or more paragraph lines underlined by
 * `===` or `---`). Setext headings are counted for slug numbering so later
 * duplicates get the right suffix, but they are not listed in the TOC.
 *
 * Known limits: headings nested in blockquotes or list items, and indented
 * code blocks, are not recognised; named entities outside NAMED_ENTITIES are
 * left undecoded.
 * @param content - The markdown content.
 * @returns {Header[]} Array of header objects.
 */
function extractHeaders(content) {
  const headers = [];
  const lines = content.split('\n');
  const refs = referenceLabels(lines);
  let codeFence;
  let inComment = false;
  let paragraph = [];
  let index = 0;

  // Front matter is not rendered as Markdown.
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) index = end + 1;
  }

  for (; index < lines.length; index++) {
    const line = lines[index];
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    // A backtick fence's info string cannot contain a backtick.
    const fenceMatch = /^\s*(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
    if (codeFence) {
      const fenceCharacter = codeFence[0];
      const closingFence = new RegExp(`^\\s*${fenceCharacter}{${codeFence.length},}\\s*$`);
      if (closingFence.test(line)) {
        codeFence = undefined;
      }
      continue;
    }
    if (fenceMatch) {
      codeFence = fenceMatch[1];
      paragraph = [];
      continue;
    }

    const headerMatch = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line);
    if (headerMatch) {
      paragraph = [];
      const source = headerMatch[2].replace(/\s+#+\s*$/, '').trim();
      // Display text keeps the author's inline code and emphasis; only images,
      // empty links and link syntax are reduced.
      const text = removeImages(source.replaceAll(/<img[^>]*>/g, ''), refs)
        .replaceAll(/\[((?:[^[\]]|\[[^\]]*])+)]\([^)]*\)/g, '$1')
        .trim();
      const slugText = renderHeadingText(source, refs);
      if (text && slugText) {
        headers.push({ level: headerMatch[1].length, text, slugText });
      }
      continue;
    }

    const setextMatch = /^ {0,3}(=+|-+)[ \t]*$/.exec(line);
    if (setextMatch && paragraph.length > 0) {
      const source = paragraph.map((l) => l.trim()).join('\n');
      const slugText = renderHeadingText(source, refs);
      if (slugText) {
        headers.push({
          level: setextMatch[1][0] === '=' ? 1 : 2,
          text: source,
          slugText,
          setext: true,
        });
      }
      paragraph = [];
      continue;
    }

    if (
      /^\s*$/.test(line) ||
      REFERENCE_DEFINITION.test(line) ||
      /^\s*(?:>|[-*+]\s|\d+[.)]\s|\||<)/.test(line)
    ) {
      paragraph = [];
    } else {
      paragraph.push(line);
    }
    // An HTML comment left open on this line hides the lines that follow.
    const bare = line
      .replaceAll(/(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)/g, '') // inline code
      .replaceAll('\\<', ''); // escaped opener
    if (/<!--(?![\s\S]*-->)/.test(bare)) inComment = true;
  }

  return headers;
}

/** Mirrors the contents projection in `src/sections/update-contents.ts`. */
const expectedContents = async () => {
  const headers = extractHeaders(readme.replaceAll('\r\n', '\n'));
  // Slugs come from github-slugger, the independent oracle, over every
  // heading in document order; only then is the TOC subset taken.
  const slugger = new GithubSlugger();
  const slugged = headers.map((h) => ({ ...h, anchor: slugger.slug(h.slugText) }));
  const tocHeaders = slugged.filter(
    ({ level, text, setext }) => level >= 2 && !setext && !text.toLowerCase().includes('contents'),
  );
  if (tocHeaders.length === 0) return '';

  const minimumLevel = Math.min(...tocHeaders.map(({ level }) => level));
  const lines = ['## Table of Contents', ''];
  for (const { level, text, anchor } of tocHeaders) {
    lines.push(`${'  '.repeat(level - minimumLevel)}- [${text}](#${anchor})`);
  }
  return generatedMarkdown(lines.join('\n'));
};

const contents = section('contents');
if (contents === null) {
  skip('no contents section markers in this README, skipping');
} else {
  const actual = await generatedMarkdown(contents);
  const expected = await expectedContents();
  if (actual === expected) {
    ok('the contents section exactly indexes the generated README headings');
  } else {
    fail(
      `the contents section does not exactly project the generated README headings — want ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

/** Mirrors HTML attribute escaping and badge composition in `update-badges.ts`. */
const escapeAttribute = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

const expectedBadges = async (owner, repo) => {
  const repositoryUrl = `https://github.com/${owner}/${repo}`;
  const badges = [
    {
      img: `https://img.shields.io/github/v/release/${owner}/${repo}?display_name=tag&sort=semver&logo=github&style=flat-square`,
      alt: 'Release by tag',
      url: `${repositoryUrl}/releases/latest`,
    },
    {
      img: `https://img.shields.io/github/release-date/${owner}/${repo}?display_name=tag&sort=semver&logo=github&style=flat-square`,
      alt: 'Release by date',
      url: `${repositoryUrl}/releases/latest`,
    },
    {
      img: `https://img.shields.io/github/last-commit/${owner}/${repo}?logo=github&style=flat-square`,
      alt: 'Commit',
    },
    {
      img: `https://img.shields.io/github/issues/${owner}/${repo}?logo=github&style=flat-square`,
      alt: 'Open Issues',
      url: `${repositoryUrl}/issues`,
    },
    {
      img: `https://img.shields.io/github/downloads/${owner}/${repo}/total?logo=github&style=flat-square`,
      alt: 'Downloads',
    },
  ];
  const markup = badges
    .map((badge) => {
      const image = `<img src="${escapeAttribute(badge.img)}" alt="${escapeAttribute(badge.alt)}" />`;
      return badge.url ? `<a href="${escapeAttribute(badge.url)}">${image}</a>` : image;
    })
    .join('');
  return generatedMarkdown(markup);
};

const badges = section('badges');
if (badges === null) {
  skip('no badges section markers in this README, skipping');
} else {
  const badgeSetting = config.versioning?.badge ?? true;
  if (!badgeSetting) {
    const originalBadges =
      originalReadme === null ? null : sectionFrom(originalReadme, 'badges', prettierEnabled);
    const generatedBadges = sectionFrom(readme, 'badges', prettierEnabled);
    if (originalBadges === null) {
      skip('badges are disabled and no original badges projection is available');
    } else if (
      generatedBadges !== null &&
      (prettierEnabled
        ? (await generatedMarkdown(generatedBadges)) === (await generatedMarkdown(originalBadges))
        : generatedBadges === originalBadges)
    ) {
      ok('the disabled badges section preserves its original content');
    } else {
      fail('the disabled badges section does not preserve its original content');
    }
  } else {
    const [repositoryOwner, repositoryName] = String(expectedRepository ?? '').split('/');
    const owner = config.owner ?? repositoryOwner;
    const repo = config.repo ?? repositoryName;
    if (!owner || !repo) {
      fail('the badges projection cannot resolve the generated repository owner and name');
    } else {
      const actual = await generatedMarkdown(badges);
      const expected = await expectedBadges(owner, repo);
      if (actual === expected) {
        ok('the badges section exactly projects the generated repository badges');
      } else {
        fail(
          `the badges section does not exactly project the generated repository badges — want ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
        );
      }
    }
  }
}

if (failures.length > 0) {
  console.log(`\n${failures.length} contract check(s) failed`);
  process.exit(1);
}
console.log('\nAll contract checks passed');
