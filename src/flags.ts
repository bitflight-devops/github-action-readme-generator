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
 * Reads the flag's value straight from the command line. The argv parser
 * coerces a boolean option before this module sees it, so `--dry-run=yes` or a
 * typo would arrive as false and fail open; the raw argument is authoritative.
 * @param {string} name - The flag as written, such as `--dry-run`.
 * @param {readonly string[]} argv - Command-line arguments.
 * @returns {unknown} The raw value (`true` for a bare flag), or undefined when
 *   the flag is absent.
 */
function rawArgvValue(name: string, argv: readonly string[]): unknown {
  const base = name.replace(/^--/, '');
  const forms = new Set([base, base.replaceAll('-', '_')]);
  let found: unknown;
  for (const [index, arg] of argv.entries()) {
    if (arg === '--') break;
    const match = /^--(no-)?([^=]+)(?:=(.*))?$/s.exec(arg);
    if (match && forms.has(match[2])) {
      // A boolean option also consumes a following literal true/false.
      const next = argv[index + 1];
      const spaced =
        match[3] === undefined && next && /^(?:true|false)$/i.test(next) ? next : undefined;
      found = match[1] ? false : (match[3] ?? spaced ?? true);
    }
  }
  return found;
}

/**
 * Reads a boolean flag from the command line, or else from whatever nconf
 * handed back.
 * @param {unknown} value - The configured value: a boolean, a string, or unset.
 * @param {string} name - The flag name, used in the warning.
 * @param {readonly string[]} [argv] - Command-line arguments; the process's by default.
 * @returns {boolean} True for an on value or an unrecognised one; false for
 *   unset and the recognised off values.
 */
export function parseFlag(
  value: unknown,
  name: string,
  argv: readonly string[] = process.argv,
): boolean {
  value = rawArgvValue(name, argv) ?? value;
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
