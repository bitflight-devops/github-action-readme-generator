/**
 * This TypeScript code exports a function named 'updateContents' which generates
 * a table of contents from the README.md headers.
 * @param {ReadmeSection} sectionToken - The sectionToken representing the section of the README to update.
 * @param {Inputs} inputs - The Inputs class instance.
 */
import type { ReadmeSection } from '../constants.js';
import type Inputs from '../inputs.js';
import LogTask from '../logtask/index.js';

/**
 * Converts a header text to the anchor GitHub renders for it (github-slugger):
 * lowercase, drop everything except letters, marks, numbers, connector
 * punctuation, hyphens and spaces, then turn each space into a hyphen. Hyphens
 * are neither collapsed nor trimmed, so "Setup & Config!" is "setup--config".
 * @param {string} text - The header text to convert.
 * @returns {string} The anchor link.
 */
function headerToAnchor(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-');
}

/**
 * Named entities decoded in headings. Any other named entity is left as
 * written (a documented limit); numeric entities are always decoded.
 */
const NAMED_ENTITIES: Record<string, string> = {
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
function stripHtmlComments(text: string): string {
  let previous: string;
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
 * @param {string} text - Text that may contain tags.
 * @returns {string} The text without tags.
 */
function stripHtmlTags(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replaceAll(/<\/?[A-Za-z][^>]*>/g, '');
  } while (current !== previous);
  return current;
}

/**
 * Removes images, then links left empty by that (a badge wrapped in a link).
 * @param {string} text - Heading source.
 * @returns {string} The text without images and empty links.
 */
function removeImages(text: string, refs: ReadonlySet<string>): string {
  return text
    .replaceAll(/!\[[^\]]*]\([^)]*\)/g, '') // ![alt](src)
    .replaceAll(/\[\s*]\([^)]*\)/g, '') // [](url) left by a linked image
    .replaceAll(/!\[([^\]]*)]\[([^\]]*)]/g, (m: string, label: string, ref: string) =>
      refs.has(normalizeLabel(ref || label)) ? '' : m,
    ); // ![alt][ref], only when the reference is defined
}

/**
 * Normalises a link reference label the way Markdown matches them.
 * @param label - The label as written.
 * @returns The case-folded, whitespace-collapsed label.
 */
function normalizeLabel(label: string): string {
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
 * @param {string} source - Heading text as written, without the leading #s.
 * @returns {string} The rendered text.
 */
function renderHeadingText(source: string, refs: ReadonlySet<string>): string {
  const codeSpans: string[] = [];
  const rendered = removeImages(
    stripHtmlTags(
      stripHtmlComments(
        source
          .trim()
          .replaceAll(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_m, _ticks, code: string) => {
            // CommonMark: one space of padding on each side is not part of the code.
            codeSpans.push(/^ .*[^ ].* $/s.test(code) ? code.slice(1, -1) : code);
            return `${CODE_OPEN}${codeSpans.length - 1}${CODE_CLOSE}`;
          })
          .replaceAll(
            /\\([!-/:-@[-`{-~])/g,
            (_m, ch: string) => `${ESC_OPEN}${ch.codePointAt(0)}${ESC_CLOSE}`,
          ),
      )
        .replaceAll(/<([A-Za-z][A-Za-z\d+.-]*:[^\s<>]*)>/g, '$1') // autolinks
        .replaceAll(/<([\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z\d](?:[A-Za-z\d.-]*[A-Za-z\d])?)>/g, '$1'), // email autolinks
    ),
    refs,
  )
    .replaceAll(/\[((?:[^[\]]|\[[^\]]*])+)]\([^)]*\)/g, '$1') // [x](url)
    .replaceAll(/\[([^\]]+)]\[([^\]]*)]/g, (m: string, label: string, ref: string) =>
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
    .replaceAll(new RegExp(`${ESC_OPEN}(\\d+)${ESC_CLOSE}`, 'g'), (_m, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replaceAll(
      new RegExp(`${CODE_OPEN}(\\d+)${CODE_CLOSE}`, 'g'),
      (_m, index: string) => codeSpans[Number(index)],
    );
}

interface Header {
  level: number;
  /** Text shown in the TOC link. */
  text: string;
  /** Rendered text the anchor is computed from. */
  slugText: string;
  /** Setext headings take part in slug numbering but are not listed in the TOC. */
  setext?: boolean;
}

const REFERENCE_DEFINITION = /^ {0,3}\[([^\]]+)]:\s*\S/;

/**
 * Labels of the link reference definitions that render, i.e. those outside
 * fenced code and HTML comments.
 * @param lines - The document, one entry per line.
 * @returns {Set<string>} Normalised labels.
 */
function referenceLabels(lines: string[]): Set<string> {
  const labels = new Set<string>();
  let fence: string | undefined;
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
 * @param {string} content - The markdown content.
 * @returns {Header[]} Array of header objects.
 */
function extractHeaders(content: string): Header[] {
  const headers: Header[] = [];
  const lines = content.split('\n');
  const refs = referenceLabels(lines);
  let codeFence: string | undefined;
  let inComment = false;
  let paragraph: string[] = [];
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

export default function updateContents(
  sectionToken: ReadmeSection,
  inputs: Inputs,
): Record<string, string> {
  const log = new LogTask(sectionToken);
  log.start();
  try {
    const content: string[] = [];
    const readmeContent = inputs.readmeEditor.getReadmeContent();

    // Extract headers from README
    const headers = extractHeaders(readmeContent);

    // GitHub assigns slugs, and duplicate suffixes, over every heading in the
    // document, including the ones the TOC leaves out; only then render the subset.
    const used = new Set<string>();
    const nextSuffix = new Map<string, number>();
    const slugged = headers.map((h) => {
      const base = headerToAnchor(h.slugText);
      let anchor = base;
      while (used.has(anchor)) {
        const suffix = (nextSuffix.get(base) ?? 0) + 1;
        nextSuffix.set(base, suffix);
        anchor = `${base}-${suffix}`;
      }
      used.add(anchor);
      return { ...h, anchor };
    });

    // Filter out the title (h1) and contents section itself
    const tocHeaders = slugged.filter(
      (h) => h.level >= 2 && !h.setext && !h.text.toLowerCase().includes('contents'),
    );

    if (tocHeaders.length === 0) {
      log.info('No headers found for table of contents');
    } else {
      log.info(`Generating table of contents with ${tocHeaders.length} entries`);

      // Find minimum header level for proper indentation
      const minLevel = Math.min(...tocHeaders.map((h) => h.level));

      // Generate TOC entries
      content.push('## Table of Contents', '');

      for (const header of tocHeaders) {
        const indent = '  '.repeat(header.level - minLevel);
        content.push(`${indent}- [${header.text}](#${header.anchor})`);
      }
    }

    inputs.readmeEditor.updateSection(sectionToken, content);
    log.success();

    const ret: Record<string, string> = {};
    ret[sectionToken] = content.join('\n');
    return ret;
  } finally {
    log.end();
  }
}
