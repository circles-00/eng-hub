import { expect, test } from 'bun:test';
import { plainLine, plainText } from './plain-text';

test('what turns text around or controls a screen is gone, and the rest stays', () => {
  const marks = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200e\u200f\u061c';
  expect(plainText(`a${marks}b\u0000\u0007\u001b[31m\u0085c`)).toBe('ab[31mc');
  expect(plainText(' Zażółć 👩‍💻\r\n\tשלום\u2028next ')).toBe('Zażółć 👩‍💻\n\tשלום\nnext');
  expect(plainLine('Keep\u202e it\n  now')).toBe('Keep it now');
});
