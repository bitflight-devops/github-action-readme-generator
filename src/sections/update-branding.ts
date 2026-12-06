import { existsSync } from 'node:fs';

import type { FeatherIconNames } from 'feather-icons';

import {
  type BrandColors,
  GITHUB_ACTIONS_BRANDING_COLORS,
  GITHUB_ACTIONS_OMITTED_ICONS,
  isValidColor,
  isValidIcon,
  type ReadmeSection,
} from '../constants.js';
import { isDryRunEnabled } from '../helpers.js';
import type Inputs from '../inputs.js';
import LogTask from '../logtask/index.js';
import SVGEditor from '../svg-editor.mjs';

/**
 * Wiith thanks to
 * https://github.com/haya14busa/github-action-brandings/blob/master/main.js
 * for the urls to the branding images.
 */

type Maybe<T> = T | undefined;

export interface IBranding {
  alt: string;
  img: string;
  url?: string;
}

/**
 * Generates a svg branding image.
 * example:
 * ```ts
 * generateSvgImage('/path/to/file.svg', 'home', 'red')
 * ```
 *
 * @param svgPath - The path to where the svg file will be saved
 * @param icon - The icon name from the feather-icons list
 * @param bgcolor - The background color of the circle behind the icon
 */
export function generateSvgImage(svgPath: string, icon: string, bgcolor: string): void {
  const svgEditor = new SVGEditor();
  svgEditor.generateSvgImage(svgPath, icon, bgcolor);
}

/**
 * This function returns a valid icon name based on the provided branding.
 * If the branding is undefined or not a valid icon name, an error is thrown.
 * It checks if the branding icon is present in the GITHUB_ACTIONS_BRANDING_ICONS set,
 * and if so, returns the corresponding feather icon key array.
 * If the branding icon is present in the GITHUB_ACTIONS_OMITTED_ICONS set,
 * an error is thrown specifying that the icon is part of the omitted icons list.
 * If the branding icon is not a valid icon from the feather-icons list, an error is thrown.
 * @param brand - The branding object
 * @returns The corresponding feather icon key array
 * @throws Error if the branding icon is undefined, not a valid icon name, or part of the omitted icons list
 */
export function getValidIconName(icon?: string): FeatherIconNames {
  if (!icon) {
    throw new Error(`No valid branding icon name found: action.yml branding is undefined`);
  }

  if (isValidIcon(icon)) {
    return icon;
  }

  if (GITHUB_ACTIONS_OMITTED_ICONS.has(icon)) {
    throw new Error(
      `No valid branding icon name found: ${icon} is part of the list of omitted icons. `,
    );
  }

  throw new Error(
    `No valid branding icon name found: ${icon} is not a valid icon from the feather-icons list`,
  );
}

/**
 * This function returns a valid branding color based on the provided value.
 * If the color is undefined or not one of the supported branding colors, an error is thrown.
 * @param color - The branding color from action.yml
 * @returns The corresponding validated brand color
 * @throws Error if the color is undefined or not a valid branding color
 */
export function getValidBrandColor(color?: string): BrandColors {
  if (!color) {
    throw new Error(`No valid branding color found: action.yml branding is undefined`);
  }

  if (isValidColor(color)) {
    return color;
  }

  throw new Error(
    `No valid branding color found: ${color} is not one of: ${GITHUB_ACTIONS_BRANDING_COLORS.join(', ')}`,
  );
}

/**
 * This function generates an HTML image markup with branding information.
 * It takes inputs and an optional width parameter.
 * If the branding_svg_path is provided, it generates an action.yml branding image for the specified icon and color.
 * Otherwise, it returns an error message.
 *
 * @param inputs - The inputs instance with data for the function.
 * @param width - The width of the image (default is '15%').
 * @param writeImage - Whether to write the image file. A caller whose section
 *   is not in the README passes false, so no file is written for markup that
 *   is never shown.
 * @returns The HTML image markup with branding information or an error message.
 */
export function generateImgMarkup(
  inputs: Inputs,
  width: string = '15%',
  writeImage: boolean = true,
): string {
  // Create a log task for debugging
  const log = new LogTask('generateImgMarkup');
  if (!inputs.action.branding) {
    log.info('No branding section');
    return '';
  }
  // Get the branding information from the inputs
  const { icon, color } = inputs.action.branding;
  const iconName = getValidIconName(icon);
  const brandColor = getValidBrandColor(color);
  const svgPath = inputs.config.get('branding_svg_path') as Maybe<string>;
  const result = `<img src="${svgPath}" width="${width}" align="center" alt="branding<icon:${iconName} color:${brandColor}>" />`;

  if (svgPath) {
    if (!writeImage) {
      return result;
    }
    // A dry run composes the same markup but writes no image file.
    if (isDryRunEnabled(inputs)) {
      log.info(`Dry run: would generate action.yml branding image for ${iconName}`);
      return result;
    }
    log.info(`Generating action.yml branding image for ${iconName}`);
    const svg = inputs.config.get('image_generated') as Maybe<string>;
    const hash = `${iconName}${brandColor}`;
    if (!svg || hash.localeCompare(svg) !== 0 || !existsSync(svgPath)) {
      generateSvgImage(svgPath, iconName, brandColor);
      inputs.config.set('image_generated', hash);
    }
    return result;
  }
  log.error(`No branding_svg_path provided or it is empty string, can't create the file!`);
  return `<!-- ERROR: no branding path found = ${result} -->`;
}

/**
 * This is a TypeScript function named "updateBranding" that takes in a sectionToken string and an object of inputs.
 * It exports the function as the default export.
 * The function logs the brand details from the inputs, starts a log task, generates image markup,
 * updates a section in the readme editor using the sectionToken and content, and logs success or failure messages.
 *
 * @param sectionToken - The sectionToken string that is used to identify the section in the readme editor.
 * @param inputs - The inputs object that contains data for the function.
 */
export default function updateBranding(
  sectionToken: ReadmeSection,
  inputs: Inputs,
): Record<string, string> {
  const log = new LogTask(sectionToken);

  log.info(`Brand details: ${JSON.stringify(inputs.action.branding)}`);

  log.start();
  try {
    /** create <img  /> markup with an image width of 15% */
    const imageWidth = '15%';
    const content = generateImgMarkup(
      inputs,
      imageWidth,
      inputs.readmeEditor.hasSection(sectionToken),
    );
    inputs.readmeEditor.updateSection(sectionToken, content);
    if (content && content !== '') {
      log.success(
        isDryRunEnabled(inputs)
          ? 'branding svg would be created'
          : 'branding svg successfully created',
      );
    } else {
      log.fail('branding svg failed to be created');
    }

    const ret: Record<string, string> = {};
    ret[sectionToken] = content;
    return ret;
  } finally {
    log.end();
  }
}
