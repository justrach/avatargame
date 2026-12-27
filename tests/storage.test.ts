import { afterEach, expect, test, vi } from 'vitest';
import { readLocal, writeLocal } from '../client/src/storage.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

test('storage restrictions do not prevent play or revive an old guest after removal', () => {
  const blocked = () => { throw new Error('Storage is blocked'); };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  expect(readLocal('ww.quality')).toBeNull();
  expect(writeLocal('ww.quality', 'hd')).toBe(false);
  expect(readLocal('ww.quality')).toBe('hd');
  expect(writeLocal('ww.save.test', null)).toBe(false);
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => 'old', setItem });
  expect(readLocal('ww.save.test')).toBeNull();
  expect(writeLocal('ww.save.test', 'new')).toBe(true);
  expect(setItem).toHaveBeenCalledWith('ww.save.test', 'new');
});
