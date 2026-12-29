import { expect, test } from 'bun:test';
import type { Remark } from '@eng/contracts';
import { withLatestFix } from './use-remarks';

const remark = (decision: Remark['decision'], at?: string, state = 'to_check') =>
  ({ id: 'r', decision, fix: at ? { state, by: 'Laptop', at, note: '' } : null }) as Remark;
const [early, late] = ['2026-12-29T07:00:00.000Z', '2026-12-29T07:00:01.000Z'];

test('an answer to the user does not undo what an agent said meanwhile', () => {
  const merged = withLatestFix(remark('accepted'), remark('undecided', late));
  expect(merged).toEqual(remark('accepted', late));
  expect(withLatestFix(remark('accepted', early), remark('accepted', late)).fix?.at).toBe(late);
});

test('the answer counts for the same fix, and for a newer one', () => {
  const answered = remark('fixed', early, 'accepted');
  expect(withLatestFix(answered, remark('undecided', early))).toEqual(answered);
  expect(withLatestFix(remark('undecided', late), remark('undecided', early)).fix?.at).toBe(late);
});
