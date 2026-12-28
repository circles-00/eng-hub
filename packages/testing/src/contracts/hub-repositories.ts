import { describe, expect, test } from 'bun:test';
import type {
  PasskeyRepository,
  PasswordRepository,
  RunningTimerRepository,
  SessionRepository,
  StoredPasskey,
  StoredSession,
  StoredWorkspace,
  WorkspaceRepository,
} from '@eng/core';

export function testWorkspaceRepository(create: () => WorkspaceRepository) {
  describe('WorkspaceRepository', () => {
    const acme: StoredWorkspace = { id: 'b', name: 'Acme', colour: 'teal', archived: false };
    const side: StoredWorkspace = {
      id: 'a',
      name: 'Side project',
      colour: 'cobalt',
      archived: false,
    };

    test('keeps workspaces in the order they were created', () => {
      const workspaces = create();
      expect(workspaces.list()).toEqual([]);
      workspaces.add(acme);
      workspaces.add(side);
      expect(workspaces.list()).toEqual([acme, side]);
      expect(workspaces.find('a')).toEqual(side);
      expect(workspaces.find('c')).toBeUndefined();
    });

    test('an update changes one workspace and not the order', () => {
      const workspaces = create();
      workspaces.add(acme);
      workspaces.add(side);
      const changed: StoredWorkspace = {
        id: 'b',
        name: 'Acme Corp',
        colour: 'plum',
        archived: true,
      };
      workspaces.update(changed);
      expect(workspaces.list()).toEqual([changed, side]);
    });
  });
}

export function testPasswordRepository(create: () => PasswordRepository) {
  test('PasswordRepository keeps the first password until it is replaced', () => {
    const passwords = create();
    expect(passwords.read()).toBeUndefined();
    expect(passwords.saveFirst('first')).toBe(true);
    expect(passwords.saveFirst('second')).toBe(false);
    expect(passwords.read()).toBe('first');
    passwords.replace('third');
    expect(passwords.read()).toBe('third');
  });
}

export function testSessionRepository(create: () => SessionRepository) {
  describe('SessionRepository', () => {
    const phone: StoredSession = {
      id: 'phone',
      tokenHash: 'hash-phone',
      device: 'Chrome on Android',
      signedInAt: '2026-01-05T09:00:00.000Z',
      lastSeenAt: '2026-01-05T09:00:00.000Z',
      expiresAt: '2026-02-04T09:00:00.000Z',
    };
    const laptop: StoredSession = {
      ...phone,
      id: 'laptop',
      tokenHash: 'hash-laptop',
      device: 'Firefox on Linux',
      lastSeenAt: '2026-01-05T10:00:00.000Z',
      expiresAt: '2026-02-05T09:00:00.000Z',
    };

    test('lists the most recently seen first', () => {
      const sessions = create();
      sessions.add(phone);
      sessions.add(laptop);
      expect(sessions.list()).toEqual([laptop, phone]);
      sessions.markSeen('phone', '2026-01-05T11:00:00.000Z');
      expect(sessions.list().map(({ id }) => id)).toEqual(['phone', 'laptop']);
    });

    test('finds a session by its token hash until it is removed', () => {
      const sessions = create();
      sessions.add(phone);
      expect(sessions.findByTokenHash('hash-phone')).toEqual(phone);
      expect(sessions.findByTokenHash('hash-laptop')).toBeUndefined();
      expect(sessions.remove('phone')).toBe(true);
      expect(sessions.remove('phone')).toBe(false);
      expect(sessions.findByTokenHash('hash-phone')).toBeUndefined();
    });

    test('removes only expired sessions', () => {
      const sessions = create();
      sessions.add(phone);
      sessions.add(laptop);
      sessions.removeExpired(phone.expiresAt);
      expect(sessions.list()).toEqual([laptop]);
    });
  });
}

export function testPasskeyRepository(create: () => PasskeyRepository) {
  test('PasskeyRepository keeps passkeys and their use', () => {
    const passkeys = create();
    const passkey: StoredPasskey = {
      id: 'credential-id',
      name: 'Safari on iPhone',
      host: 'hub.example.ts.net',
      publicKey: new Uint8Array([1, 2, 255]),
      counter: 0,
      createdAt: '2026-01-05T09:00:00.000Z',
      lastUsedAt: null,
    };
    passkeys.add(passkey);
    passkeys.add({ ...passkey, id: 'another' });
    expect(passkeys.find('credential-id')).toEqual(passkey);
    expect(passkeys.find('unknown')).toBeUndefined();

    const at = '2026-01-06T09:00:00.000Z';
    passkeys.markUsed('credential-id', { counter: 7, at });
    expect(passkeys.list()).toEqual([
      { ...passkey, counter: 7, lastUsedAt: at },
      { ...passkey, id: 'another' },
    ]);

    expect(passkeys.remove('credential-id')).toBe(true);
    expect(passkeys.remove('credential-id')).toBe(false);
    expect(passkeys.list().map(({ id }) => id)).toEqual(['another']);
  });
}

export function testRunningTimerRepository(create: () => RunningTimerRepository) {
  test('RunningTimerRepository keeps a single pointer until cleared or replaced', () => {
    const timer = create();
    expect(timer.read()).toBeUndefined();
    timer.set({ workspaceId: 'acme', entryId: 'e1' });
    expect(timer.read()).toEqual({ workspaceId: 'acme', entryId: 'e1' });
    timer.set({ workspaceId: 'side', entryId: 'e2' });
    expect(timer.read()).toEqual({ workspaceId: 'side', entryId: 'e2' });
    timer.clear();
    expect(timer.read()).toBeUndefined();
    timer.clear();
    expect(timer.read()).toBeUndefined();
  });

  test('RunningTimerRepository keeps the stops it owes', () => {
    const { owedStops } = create();
    const stop = { id: 'e1', workspaceId: 'acme', endedAt: '2026-01-05T09:00:00.000Z' };
    owedStops.save(stop);
    expect(owedStops.list()).toEqual([stop]);
    owedStops.remove('e1');
    expect(owedStops.list()).toEqual([]);
  });
}
