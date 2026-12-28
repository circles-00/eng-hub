import { expect, test } from 'bun:test';
import { testPasswordHasher } from '@eng/testing';
import { argon2Hasher } from './argon2-hasher';

testPasswordHasher(argon2Hasher);

test('uses argon2id with 64 MiB and 3 rounds', async () => {
  expect(await argon2Hasher.hash('password')).toStartWith('$argon2id$v=19$m=65536,t=3,p=1$');
});
