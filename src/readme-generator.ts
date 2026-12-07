/**
 * This TypeScript code imports various modules and defines a function named 'generateDocs'.
 * The function is responsible for generating documentation for the README.md file based on the provided inputs.
 * It iterates through each section defined in the 'inputs.sections' array and calls the 'updateSection' function to update the corresponding section in the README.md file.
 * If an error occurs during the update of a section, it logs the error message and stops the process.
 * Finally, it saves the updated README.md file and calls the 'save' function.
 */

import path from 'node:path';

import * as core from '@actions/core';

import { ConfigKeys, README_SECTIONS, type ReadmeSection } from './constants.js';
import { unifiedDiff } from './diff.js';
import { isDryRunEnabled, isPrettierEnabled, isShowDiffEnabled } from './helpers.js';
import type Inputs from './inputs.js';
import type LogTask from './logtask/index.js';
import { diagnoseMarkers } from './markers.js';
import updateSection from './sections/index.js';

export type SectionKV = Record<string, string>;
/**
 * Class for managing README generation.
 */
export class ReadmeGenerator {
  /**
   * The Inputs instance.
   */
  private inputs: Inputs;

  /**
   * The Logger instance.
   */
  private log: LogTask;

  /**
   * Initializes the ReadmeGenerator.
   *
   * @param inputs - The Inputs instance
   * @param log - The Logger instance
   */
  constructor(inputs: Inputs, log: LogTask) {
    this.inputs = inputs;
    this.log = log;
  }

  /**
   * Updates the README sections.
   *
   * @param sections - The sections array
   * @returns Promise array of section KV objects
   */
  updateSections(sections: ReadmeSection[]): Promise<SectionKV>[] {
    const promises: Promise<SectionKV>[] = [];
    const others: Promise<SectionKV>[] = [];
    let hasContents = false;

    for (const section of sections) {
      if (section === 'contents') {
        hasContents = true;
        continue;
      }
      const promise = updateSection(section, this.inputs);
      others.push(promise);
      promises.push(promise);
    }

    // `contents` indexes the headings the README holds once every other section
    // has been written, so it starts only after they settle. Dispatching it
    // alongside them lets it read the previous run's text (#649).
    if (hasContents) {
      promises.push(Promise.all(others).then(async () => updateSection('contents', this.inputs)));
    }

    return promises;
  }

  /**
   * Resolves the section update promises.
   *
   * @param promises - The promise array
   * @returns Promise resolving to combined sections KV
   */
  async resolveUpdates(promises: Promise<SectionKV>[]): Promise<SectionKV> {
    this.log.debug('Resolving updates');
    const results = await Promise.all(promises);
    const sections: SectionKV = {};

    for (const result of results) {
      Object.assign(sections, result);
    }

    return sections;
  }

  /**
   * Outputs the sections KV to GitHub output.
   *
   * @param sections - The sections KV
   */
  outputSections(sections: SectionKV): void {
    if (process.env.GITHUB_ACTIONS === 'true') {
      this.log.debug('Outputting sections');
      core.setOutput('sections', JSON.stringify(sections, null, 2));
    } else {
      this.log.debug('Not outputting sections');
    }
  }

  /**
   * Generates the README documentation.
   *
   * @returns Promise resolving when done
   */
  async generate(providedSections: ReadmeSection[] = this.inputs.sections): Promise<void> {
    for (const warning of diagnoseMarkers(
      this.inputs.readmeEditor.getReadmeContent(),
      README_SECTIONS,
      providedSections,
    )) {
      this.log.warn(warning);
    }
    const sectionPromises = this.updateSections(providedSections);
    const sections = await this.resolveUpdates(sectionPromises);

    const prettier = isPrettierEnabled(this.inputs);
    const dryRun = isDryRunEnabled(this.inputs);
    const showDiff = isShowDiffEnabled(this.inputs);
    const editor = this.inputs.readmeEditor;

    // Neither flag set is the original path, untouched.
    if (!dryRun && !showDiff) {
      this.outputSections(sections);
      return editor.dumpToFile(prettier);
    }

    // `renderContent` decides the final bytes once; `dumpToFile` then writes
    // those same bytes, because rendering leaves nothing further to format.
    const rendered = await editor.renderContent(prettier);
    if (showDiff) {
      const readmePath = String(this.inputs.config.get(ConfigKeys.pathsReadme) ?? 'README.md');
      const name = path.basename(readmePath);
      process.stdout.write(
        unifiedDiff(editor.getOriginalContent(), rendered, `a/${name}`, `b/${name}`),
      );
    }
    if (dryRun) {
      this.log.info('Dry run: no files were written');
      return;
    }
    this.outputSections(sections);
    return editor.dumpToFile(prettier);
  }
}
