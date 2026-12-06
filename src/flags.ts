/**
 * Parsing for the opt-in safety flags (`--dry-run`, `--show-diff`).
 *
 * A flag that promises "write nothing" must not fail open: a value this tool
 * does not recognise is reported and treated as on, never silently as off.
 */
import LogTask from './logtask/index.js';

const ON_VALUES: ReadonlySet<string> = new Set(['true', '1', 'yes', 'on']);
const OFF_VALUES: ReadonlySet<string> = new Set(['false', '0', 'no', 'off', '']);

/** Values already reported, so a flag read on several code paths warns once. */
const warned = new Set<string>();

/**
 * Reads a boolean flag from whatever nconf handed back.
 * @param {unknown} value - The configured value: a boolean, a string, or unset.
 * @param {string} name - The flag name, used in the warning.
 * @returns {boolean} True for an on value or an unrecognised one; false for
 *   unset and the recognised off values.
 */
export function parseFlag(value: unknown, name: string): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value;
  const text =
    typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value);
  const normalized = text.trim().toLowerCase();
  if (ON_VALUES.has(normalized)) return true;
  if (OFF_VALUES.has(normalized)) return false;
  const key = `${name}=${text}`;
  if (!warned.has(key)) {
    warned.add(key);
    new LogTask('flags').warn(
      `Unrecognised value for ${name}: ${JSON.stringify(text)}. Expected true/false, 1/0, yes/no or on/off; treating it as on.`,
    );
  }
  return true;
}

/** Clears the warn-once memory. Tests only. */
export function resetFlagWarnings(): void {
  warned.clear();
}
