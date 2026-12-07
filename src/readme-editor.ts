/**
 * This TypeScript code imports the necessary modules and defines a class named `ReadmeEditor`.
 * The class represents an editor for modifying a README file.
 * It has methods to update specific sections within the file and dump the modified content back to the file.
 */

import * as fs from 'node:fs';

import * as core from '@actions/core';

import LogTask from './logtask/index.js';
import { locateSection } from './markers.js';
import { formatMarkdown } from './prettier.js';

/**
 * Lays out section content the way it sits between its markers.
 * @param {string} content - The trimmed section content.
 * @param {boolean} addNewlines - Whether to pad the content with newlines.
 * @returns {string} - The text that goes between the markers.
 */
function layoutSpan(content: string, addNewlines: boolean): string {
  return addNewlines ? `\n\n${content}\n` : content;
}

/**
 * True when every line break in `text` is CRLF, and there is at least one.
 *
 * Only a document that is CRLF throughout is edited as CRLF. Removing the `\r`
 * before each `\n` and adding it back is then an exact round trip, so the
 * bytes outside the markers survive. A document that mixes the two is left as
 * it is, since no single ending would reproduce it.
 * @param {string} text - The document.
 * @returns {boolean} - Whether the document uses CRLF line endings.
 */
function usesCrlf(text: string): boolean {
  return text.includes('\r\n') && !/(^|[^\r])\n/.test(text);
}

export default class ReadmeEditor {
  private log = new LogTask('ReadmeEditor');

  /**
   * The path to the README file.
   */
  private readonly filePath: string;

  /**
   * The document with LF line endings, whatever the file uses. Every edit and
   * every formatter pass works on LF; `dumpToFile` restores the file's own
   * ending on the way out.
   */
  private fileContent: string;

  /**
   * The file as read, before any edit. Only `--show-diff` reads it.
   */
  private originalContent: string = '';

  /**
   * Whether the file on disk is CRLF throughout — see `usesCrlf`.
   */
  private readonly crlf: boolean = false;

  /**
   * The padded sections this editor has replaced, each against the content it
   * wrote. `dumpToFile` formats these spans and nothing else — see
   * `formatUpdatedSections`.
   */
  private readonly updatedSections = new Map<string, string>();

  /**
   * Creates a new instance of `ReadmeEditor`.
   * @param {string} filePath - The path to the README file.
   * @param {{ dryRun?: boolean }} [options] - A dry run sets no Action outputs.
   */
  constructor(filePath: string, options: { dryRun?: boolean } = {}) {
    this.filePath = filePath;
    try {
      fs.accessSync(filePath);
      const raw = fs.readFileSync(filePath, 'utf8');
      if (process.env.GITHUB_ACTIONS === 'true' && !options.dryRun) {
        core.setOutput('readme_before', raw);
      }
      this.originalContent = raw;
      this.crlf = usesCrlf(raw);
      this.fileContent = this.crlf ? raw.replaceAll('\r\n', '\n') : raw;
    } catch (error) {
      this.log.fail(`Readme at '${filePath}' does not exist.`);
      throw error;
    }
  }

  /**
   * Gets the current README content, with LF line endings.
   * @returns {string} - The README file content.
   */
  getReadmeContent(): string {
    return this.fileContent;
  }

  /**
   * Whether the README has a section this editor can fill — see
   * `locateSection`.
   * @param {string} name - The section name.
   * @returns {boolean} - Whether the section's markers were located.
   */
  hasSection(name: string): boolean {
    return locateSection(this.fileContent, name).found;
  }

  /**
   * Updates a specific section in the README file with the provided content.
   * @param {string} name - The name of the section.
   * @param {string | string[]} providedContent - The content to update the section with.
   * @param {boolean} addNewlines - Whether to add newlines before and after the content.
   */
  updateSection(
    name: string,
    providedContent: string | string[],
    addNewlines: boolean = true,
  ): void {
    const log = new LogTask(name);
    // Content joins and lands as LF; `dumpToFile` gives it the file's ending.
    const content = (
      Array.isArray(providedContent) ? providedContent.join('\n') : (providedContent ?? '')
    )
      .replaceAll('\r\n', '\n')
      .trim();
    log.info(`Looking for the ${name} token in ${this.filePath}`);

    const span = locateSection(this.fileContent, name);
    if (!span.found && span.reason === 'ambiguous') {
      log.warn(
        `The '${name}' section has more than one start or end marker outside code, on lines ${span.lines.join(', ')}. Leaving it unchanged`,
      );
    }
    if (!span.found && span.reason === 'unpaired') {
      log.warn(
        `The '${name}' section's markers on line(s) ${span.lines.join(', ')} are not a start marker followed by an end marker. Leaving it unchanged`,
      );
    }
    if (span.found) {
      const beforeContent = this.fileContent.slice(0, span.start);
      const afterContent = this.fileContent.slice(span.end);
      // A padded span puts the end marker on its own line. When the marker
      // shared a line with the old body, the line break written before it
      // belongs to the marker from now on, so one more is written to keep the
      // span what `layoutSpan` lays out.
      const ownLine = addNewlines && !afterContent.startsWith('\n') ? '\n' : '';

      this.fileContent = `${beforeContent}${layoutSpan(content, addNewlines)}${ownLine}${afterContent}`;
      // An unpadded span sits inline, and formatting it as a Markdown document
      // would apply block rules to inline text, so only padded spans are kept
      // for the formatter.
      if (addNewlines) {
        this.updatedSections.set(name, content);
      }
    }
  }

  /**
   * Formats the span of one section in isolation and splices it back.
   *
   * The content is formatted on its own and reassembled with the same
   * surrounding newlines `updateSection` wrote, so the markers and every byte
   * outside them survive untouched.
   *
   * The span is formatted only while its markers still bound exactly the text
   * `updateSection` wrote. The section is located again here, after every
   * section has been written, and a marker another section wrote into its own
   * span can make this section's markers ambiguous.
   * @param {string} name - The name of the section.
   * @param {string} content - The content `updateSection` wrote, padded.
   */
  private async formatSection(name: string, content: string): Promise<void> {
    const span = locateSection(this.fileContent, name);
    if (!span.found || this.fileContent.slice(span.start, span.end) !== layoutSpan(content, true)) {
      this.log.warn(
        `The '${name}' markers no longer bound the text written to them. Leaving the section unformatted`,
      );
      return;
    }

    // Front matter is only recognised at the very start of a document. The
    // span sits mid-document, where GitHub renders a leading `---` block as a
    // thematic break, so a leading newline keeps prettier from reading it as
    // YAML front matter.
    const formatted = content === '' ? '' : (await formatMarkdown(`\n${content}`)).trim();
    const replacement = formatted === '' ? '\n' : layoutSpan(formatted, true);

    this.fileContent = `${this.fileContent.slice(0, span.start)}${replacement}${this.fileContent.slice(
      span.end,
    )}`;
  }

  /**
   * Formats every span this editor replaced, one span at a time.
   *
   * Each span is located again before it is formatted, because formatting the
   * previous one moves the indexes of the spans after it. A formatted span no
   * longer holds the text `updateSection` wrote, so it is forgotten once
   * formatted.
   * @returns {Promise<void>}
   */
  private async formatUpdatedSections(): Promise<void> {
    for (const [name, content] of this.updatedSections) {
      await this.formatSection(name, content);
    }
    this.updatedSections.clear();
  }

  /**
   * The README exactly as it was read from disk, line endings included.
   * @returns {string} - The original file content.
   */
  getOriginalContent(): string {
    return this.originalContent;
  }

  /**
   * Produces the bytes `dumpToFile` would write, without writing them. This is
   * the one place the final content is decided, so a preview and a write
   * cannot disagree. Like `dumpToFile`, it formats the replaced spans, so call
   * it once per editor.
   * @param {boolean} [prettier=true] - Run the replaced spans through prettier.
   * @returns {Promise<string>} - The content, with the file's own line ending.
   */
  async renderContent(prettier: boolean = true): Promise<string> {
    if (prettier) {
      await this.formatUpdatedSections();
    }
    return this.crlf ? this.fileContent.replaceAll('\n', '\r\n') : this.fileContent;
  }

  /**
   * Dumps the modified content back to the README file.
   * @param {boolean} [prettier=true] - Run the replaced spans through prettier
   *   before writing. Callers pass the resolved `pretty` input; it defaults to
   *   true so constructing a ReadmeEditor directly keeps the formatting
   *   behaviour. Text outside the markers is never formatted, whatever this
   *   flag says — see `docs/tool-contract.md`.
   * @returns {Promise<void>}
   */
  async dumpToFile(prettier: boolean = true): Promise<void> {
    const content = await this.renderContent(prettier);
    if (process.env.GITHUB_ACTIONS === 'true') {
      core.setOutput('readme_after', content);
    }
    return fs.promises.writeFile(this.filePath, content, 'utf8');
  }
}
