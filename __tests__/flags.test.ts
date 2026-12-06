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
});
