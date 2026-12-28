import { expect, test } from 'bun:test';
import type { PasswordHasher } from '@eng/core';

export function testPasswordHasher(hasher: PasswordHasher) {
  test('PasswordHasher recognises only the password it hashed', async () => {
    const hash = await hasher.hash('correct horse battery');
    expect(hash).not.toBe('correct horse battery');
    expect(await hasher.verify('correct horse battery', hash)).toBe(true);
    expect(await hasher.verify('correct horse batter', hash)).toBe(false);
  });
}
