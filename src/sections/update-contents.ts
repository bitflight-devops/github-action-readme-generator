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
    .replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-');
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
};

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
 * Reduces heading source to the text GitHub renders, which is what its anchor
 * is computed from: images dropped, links and reference links reduced to their
 * text, code spans and emphasis delimiters removed, inline HTML tags removed,
 * simple entities and backslash escapes decoded.
 * @param {string} source - Heading text as written, without the leading #s.
 * @returns {string} The rendered text.
 */
function renderHeadingText(source: string): string {
  return stripHtmlTags(source)
    .replaceAll(/!\[[^\]]*]\([^)]*\)/g, '') // ![alt](src)
    .replaceAll(/!\[[^\]]*]\[[^\]]*]/g, '') // ![alt][ref]
    .replaceAll(/\[([^\]]+)]\([^)]*\)/g, '$1') // [x](url)
    .replaceAll(/\[([^\]]+)]\[[^\]]*]/g, '$1') // [x][ref]
    .replaceAll(/(`+)(.+?)\1/g, '$2') // `code`
    .replaceAll(/(\*\*|__)(.+?)\1/g, '$2') // strong
    .replaceAll(/\*(.+?)\*/g, '$1') // emphasis
    .replaceAll(/(?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}])/gu, '$1') // _emphasis_
    .replaceAll(/\\([!-/:-@[-`{-~])/g, '$1') // backslash escapes
    .replaceAll(/&(?:#(\d+)|#[xX]([\da-fA-F]+)|([A-Za-z]+));/g, (m, dec, hex, name) => {
      if (name) return NAMED_ENTITIES[name] ?? m;
      const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : m;
    })
    .trim();
}

/**
 * Extracts every ATX heading (levels 1-6, indented up to 3 spaces, optional
 * closing #s) outside fenced code, in document order. Setext headings and
 * indented-code headings are not recognised.
 * @param {string} content - The markdown content.
 * @returns {Array<{level: number, text: string}>} Array of header objects.
 */
function extractHeaders(content: string): { level: number; text: string; slugText: string }[] {
  const headers: { level: number; text: string; slugText: string }[] = [];
  const lines = content.split('\n');
  let codeFence: string | undefined;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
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
      continue;
    }

    const headerMatch = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line);
    if (headerMatch) {
      const source = headerMatch[2].replace(/\s+#+\s*$/, '');
      // Display text keeps the author's inline code and emphasis; only images
      // and link syntax are reduced. The anchor comes from the fully rendered text.
      const text = source
        .replaceAll(/<img[^>]*>/g, '')
        .replaceAll(/!\[[^\]]*]\([^)]*\)/g, '')
        .replaceAll(/\[([^\]]+)]\([^)]*\)/g, '$1')
        .trim();
      const slugText = renderHeadingText(source);
      if (text && slugText) {
        headers.push({ level: headerMatch[1].length, text, slugText });
      }
    }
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
      (h) => h.level >= 2 && !h.text.toLowerCase().includes('contents'),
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
