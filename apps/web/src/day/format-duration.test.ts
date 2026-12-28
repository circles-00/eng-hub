import { expect, test } from 'bun:test';
import { formatDay } from './format-duration';

test('a day of another year shows its year', () => {
  expect(formatDay('2026-01-05', '2026-12-28')).not.toContain('2026');
  expect(formatDay('2025-12-31', '2026-01-01')).toContain('2025');
  expect(formatDay('2027-01-01', '2026-12-28')).toContain('2027');
});
