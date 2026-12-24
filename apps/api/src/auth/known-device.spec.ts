import { describe, expect, it } from 'vitest';
import { isKnownDevice, knownDeviceValue } from './known-device';

describe('known device mark', () => {
  const now = Date.UTC(2026, 11, 24);
  const value = knownDeviceValue('Ada@example.test', now);

  it('holds for its own account until it expires', () => {
    expect(isKnownDevice(value, 'ada@example.test', now)).toBe(true);
    expect(isKnownDevice(value, 'ada@example.test', now + 181 * 24 * 60 * 60 * 1000)).toBe(false);
  });

  it('is refused for another account, changed or missing', () => {
    expect(isKnownDevice(value, 'bob@example.test', now)).toBe(false);
    expect(isKnownDevice(value.replace(/^\d/, '9'), 'ada@example.test', now)).toBe(false);
    for (const other of [undefined, '', 'x', ['a'], value + '0']) expect(isKnownDevice(other, 'ada@example.test', now)).toBe(false);
  });
});
