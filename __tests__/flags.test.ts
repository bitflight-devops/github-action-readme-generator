import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import { parseFlag, resetFlagWarnings } from '../src/flags.js';
import LogTask from '../src/logtask/index.js';

describe('parseFlag', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetFlagWarnings();
    warn = vi.spyOn(LogTask.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([undefined, null, false, 'false', 'FALSE', '0', 'no', 'No', 'off', 'OFF', '', '  ', 0])(
    'reads %j as off without a warning',
    (value) => {
      expect(parseFlag(value, '--dry-run')).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each([true, 'true', 'TRUE', 'True', '1', 'yes', 'YES', 'on', 'On', ' true ', 1])(
    'reads %j as on without a warning',
    (value) => {
      expect(parseFlag(value, '--dry-run')).toBe(true);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(['maybe', 'ture', '2', 'disabled', {}])(
    'reads the unrecognised %j as on, and warns',
    (value) => {
      expect(parseFlag(value, '--dry-run')).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('--dry-run');
    },
  );

  it('warns once per value, however often the flag is read', () => {
    parseFlag('maybe', '--dry-run');
    parseFlag('maybe', '--dry-run');
    parseFlag('maybe', '--dry-run');

    expect(warn).toHaveBeenCalledTimes(1);
  });

  describe('raw command line', () => {
    it.each(['--dry-run=yes', '--dry-run=TRUE', '--dry-run=maybe', '--dry-run', '--dry_run=on'])(
      'treats %s as on even when the parser coerced it to false',
      (arg) => {
        expect(parseFlag(false, '--dry-run', ['node', 'cli', arg])).toBe(true);
      },
    );

    it('warns once for an unrecognised command-line value', () => {
      parseFlag(false, '--dry-run', ['node', 'cli', '--dry-run=maybe']);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it.each(['--dry-run=no', '--dry-run=0', '--dry-run=', '--no-dry-run'])(
      'treats %s as off',
      (arg) => {
        expect(parseFlag(true, '--dry-run', ['node', 'cli', arg])).toBe(false);
      },
    );

    it('honours a space-separated true/false value', () => {
      expect(parseFlag(false, '--dry-run', ['--dry-run', 'false'])).toBe(false);
      expect(parseFlag(false, '--dry-run', ['--dry-run', 'TRUE'])).toBe(true);
      expect(parseFlag(false, '--show-diff', ['--show-diff', 'false'])).toBe(false);
      expect(parseFlag(false, '--dry-run', ['--dry-run', 'other-arg'])).toBe(true);
    });

    it('lets the last occurrence win and stops at --', () => {
      expect(parseFlag(false, '--dry-run', ['--dry-run', '--dry-run=no'])).toBe(false);
      expect(parseFlag(false, '--dry-run', ['--', '--dry-run'])).toBe(false);
    });

    it('does not confuse another flag with this one', () => {
      expect(parseFlag(false, '--dry-run', ['--show-diff', '--dry-runner'])).toBe(false);
    });
  });
});
