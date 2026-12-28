import { describe, expect, test } from 'bun:test';
import { parseQuickAdd } from './parse-quick-add';

// Reference date: Monday 2026-01-05
const monday = '2026-01-05';

describe('parseQuickAdd (deterministic local parser)', () => {
  test('parses waiting on <person> for <text>, <weekday>', () => {
    expect(parseQuickAdd('waiting on Ana for API keys, friday', monday)).toEqual({
      kind: 'waiting_on',
      text: 'API keys',
      ticketKey: null,
      person: 'Ana',
      followUpDate: '2026-01-09',
    });
  });

  test('parses blocker prefix with Jira ticket key', () => {
    expect(parseQuickAdd('blocker: staging down WEB-123', monday)).toEqual({
      kind: 'blocker',
      text: 'staging down',
      ticketKey: 'WEB-123',
      person: null,
      followUpDate: null,
    });
  });

  test('parses risk prefix with tomorrow', () => {
    expect(parseQuickAdd('risk: migration lock tomorrow', monday)).toEqual({
      kind: 'risk',
      text: 'migration lock',
      ticketKey: null,
      person: null,
      followUpDate: '2026-01-06',
    });
  });

  test('parses today, next <weekday>, in N days, and ISO YYYY-MM-DD dates', () => {
    expect(parseQuickAdd('risk: deploy freeze today', monday).followUpDate).toBe('2026-01-05');
    expect(parseQuickAdd('waiting on Sam for review next monday', monday)).toEqual({
      kind: 'waiting_on',
      text: 'review',
      ticketKey: null,
      person: 'Sam',
      followUpDate: '2026-01-12',
    });
    expect(parseQuickAdd('waiting on Priya for design next wed', monday).followUpDate).toBe(
      '2026-01-14',
    );
    expect(parseQuickAdd('blocker: cert renewal in 3 days', monday).followUpDate).toBe(
      '2026-01-08',
    );
    expect(parseQuickAdd('risk: billing cutoff by 2026-02-01', monday)).toEqual({
      kind: 'risk',
      text: 'billing cutoff',
      ticketKey: null,
      person: null,
      followUpDate: '2026-02-01',
    });
  });

  test('parses ticket key, person, and date together without false positives on lowercase hyphens', () => {
    expect(
      parseQuickAdd('waiting on Ana Silva for follow-up on e-mail API_2-42, tuesday', monday),
    ).toEqual({
      kind: 'waiting_on',
      text: 'follow-up on e-mail',
      ticketKey: 'API_2-42',
      person: 'Ana Silva',
      followUpDate: '2026-01-06',
    });
  });

  test('parses @mention and blocked by person', () => {
    expect(parseQuickAdd('blocked by @alex for database migration WEB-9', monday)).toEqual({
      kind: 'blocker',
      text: 'database migration',
      ticketKey: 'WEB-9',
      person: 'alex',
      followUpDate: null,
    });

    expect(parseQuickAdd('risk: schema lock @maya 2026-01-20', monday)).toEqual({
      kind: 'risk',
      text: 'schema lock',
      ticketKey: null,
      person: 'maya',
      followUpDate: '2026-01-20',
    });
  });

  test('rejects invalid calendar dates like 2026-02-30 and handles empty input', () => {
    expect(parseQuickAdd('risk: check 2026-02-30', monday).followUpDate).toBeNull();
    expect(parseQuickAdd('   ', monday)).toEqual({
      kind: 'blocker',
      text: '',
      ticketKey: null,
      person: null,
      followUpDate: null,
    });
  });

  test('weekday matching today resolves to next week (+7 days)', () => {
    expect(parseQuickAdd('waiting on Ana for signoff, monday', monday).followUpDate).toBe(
      '2026-01-12',
    );
  });

  test('prefers trailing delimited date over an earlier weekday mentioned in the text', () => {
    expect(
      parseQuickAdd('risk: Friday deploy freeze overlaps checkout release, friday', monday),
    ).toEqual({
      kind: 'risk',
      text: 'Friday deploy freeze overlaps checkout release',
      ticketKey: null,
      person: null,
      followUpDate: '2026-01-09',
    });
  });
});
