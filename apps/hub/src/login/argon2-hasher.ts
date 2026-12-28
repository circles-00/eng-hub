import type { PasswordHasher } from '@eng/core';

const settings = { algorithm: 'argon2id', memoryCost: 64 * 1024, timeCost: 3 } as const;

export const argon2Hasher: PasswordHasher = {
  hash: (password) => Bun.password.hash(password, settings),
  verify: (password, hash) => Bun.password.verify(password, hash),
};
