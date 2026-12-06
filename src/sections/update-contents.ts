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

/**
 * Extracts headers from markdown content, excluding those in code blocks.
 * @param {string} content - The markdown content.
 * @returns {Array<{level: number, text: string}>} Array of header objects.
 */
function extractHeaders(content: string): { level: number; text: string }[] {
  const headers: { level: number; text: string }[] = [];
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

    // Match markdown headers (## Header)
    const headerMatch = /^(#{2,6})\s+(.+)$/.exec(line);
    if (headerMatch) {
      const level = headerMatch[1].length;
      let text = headerMatch[2].trim();

      // Remove inline images and other markdown formatting from header text
      text = text.replaceAll(/<img[^>]*>/g, '').trim();
      // Remove markdown links but keep the text
      text = text.replaceAll(/\[([^\]]+)]\([^)]+\)/g, '$1');

      if (text) {
        headers.push({ level, text });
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

    // Filter out the title (h1) and contents section itself
    const tocHeaders = headers.filter(
      (h) => h.level >= 2 && !h.text.toLowerCase().includes('contents'),
    );

    if (tocHeaders.length === 0) {
      log.info('No headers found for table of contents');
    } else {
      log.info(`Generating table of contents with ${tocHeaders.length} entries`);

      // Find minimum header level for proper indentation
      const minLevel = Math.min(...tocHeaders.map((h) => h.level));

      // Anchors already handed out; GitHub appends -1, -2, ... to a repeated
      // slug until it finds one that is free, including explicit "foo-1" headings.
      const usedAnchors = new Set<string>();
      const nextSuffix = new Map<string, number>();

      // Generate TOC entries
      content.push('## Table of Contents', '');

      for (const header of tocHeaders) {
        const indent = '  '.repeat(header.level - minLevel);
        const baseAnchor = headerToAnchor(header.text);

        let anchor = baseAnchor;
        while (usedAnchors.has(anchor)) {
          const suffix = (nextSuffix.get(baseAnchor) ?? 0) + 1;
          nextSuffix.set(baseAnchor, suffix);
          anchor = `${baseAnchor}-${suffix}`;
        }
        usedAnchors.add(anchor);

        content.push(`${indent}- [${header.text}](#${anchor})`);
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
