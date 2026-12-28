import { describe, expect, test } from 'bun:test';
import type { Project } from '@eng/contracts';
import {
  type Clock,
  type StoredConnection,
  type WorkspaceContexts,
  WorkspaceDamaged,
} from '@eng/core';
import { createFakeClock } from '../fakes/clock';

export function testWorkspaceContexts(create: (clock: Clock) => WorkspaceContexts) {
  const github: StoredConnection = {
    id: 'b',
    service: 'github',
    label: 'Work account',
    address: null,
    email: null,
    lastCheck: null,
  };
  const jira: StoredConnection = {
    id: 'a',
    service: 'jira',
    label: 'Acme Jira',
    address: 'https://acme.atlassian.net',
    email: 'sam@acme.com',
    lastCheck: null,
  };
  const project: Project = {
    id: 'p1',
    connectionId: 'b',
    service: 'github',
    repository: 'acme/web',
    url: 'https://github.com/acme/web',
    baseBranch: 'main',
    jiraKeys: ['WEB'],
    checkouts: { m1: '/home/sam/web' },
  };
  const viewed = (id: string, changeId: string, fingerprint = 'x') => ({
    id,
    changeId,
    fingerprint,
  });

  function openOne(clock: Clock = createFakeClock()) {
    return create(clock).create('acme');
  }

  describe('ConnectionRepository', () => {
    test('keeps connections in the order they were added', () => {
      const { connections } = openOne();
      expect(connections.list()).toEqual([]);
      connections.add(github);
      connections.add(jira);
      expect(connections.list()).toEqual([github, jira]);
      expect(connections.find('a')).toEqual(jira);
      connections.remove('b');
      expect(connections.find('b')).toBeUndefined();
      expect(connections.list()).toEqual([jira]);
    });

    test('keeps the last check of each connection', () => {
      const { connections } = openOne();
      connections.add(github);
      connections.add(jira);
      const lastCheck = { at: '2026-01-05T09:00:00.000Z', account: 'sam' };
      connections.saveCheck('b', lastCheck);
      expect(connections.list()).toEqual([{ ...github, lastCheck }, jira]);
      connections.saveCheck('b', null);
      expect(connections.find('b')).toEqual(github);
    });
  });

  describe('Records', () => {
    test('keep the order they were first saved in, also when replaced', () => {
      const { projects } = openOne();
      expect(projects.list()).toEqual([]);
      projects.save(project);
      projects.save({ ...project, id: 'p0', repository: 'acme/api' });
      projects.save({ ...project, baseBranch: 'develop' });
      expect(projects.list().map(({ id, baseBranch }) => [id, baseBranch])).toEqual([
        ['p1', 'develop'],
        ['p0', 'main'],
      ]);
      expect(projects.find('p0')?.repository).toBe('acme/api');
      projects.remove('p1');
      expect(projects.find('p1')).toBeUndefined();
      expect(projects.list()).toHaveLength(1);
    });

    test('of one change are found together', () => {
      const { viewedFiles } = openOne();
      viewedFiles.save(viewed('1', 'one'));
      viewedFiles.save(viewed('2', 'two'));
      viewedFiles.save(viewed('3', 'one'));
      viewedFiles.save(viewed('1', 'one', 'y'));
      expect(viewedFiles.listFor('one')).toEqual([viewed('1', 'one', 'y'), viewed('3', 'one')]);
      expect(viewedFiles.listFor('none')).toEqual([]);
    });
  });

  describe('SecretStore', () => {
    test('gives back what was saved last, until it is removed', () => {
      const { secrets } = openOne();
      expect(secrets.read('a')).toEqual({ ok: false, reason: 'missing' });
      secrets.save('a', 'first');
      secrets.save('a', 'zweites Gehéimnis');
      expect(secrets.read('a')).toEqual({ ok: true, secret: 'zweites Gehéimnis' });
      secrets.remove('a');
      expect(secrets.read('a')).toEqual({ ok: false, reason: 'missing' });
    });
  });

  describe('AuditLog', () => {
    test('is empty at first', () => {
      expect(openOne().audit.page({ size: 10 })).toEqual({ entries: [], older: null });
    });

    test('pages from the newest entry to the oldest', () => {
      const clock = createFakeClock();
      const { audit } = openOne(clock);
      for (const name of ['one', 'two', 'three']) {
        audit.record('connection_saved', name);
        clock.advance(1_000);
      }
      const first = audit.page({ size: 2 });
      expect(first.entries).toMatchObject([
        { subject: 'three', action: 'connection_saved', at: '2026-01-05T09:00:02.000Z' },
        { subject: 'two' },
      ]);
      expect(first.older).toBe(first.entries[1]?.id ?? '');

      const second = audit.page({ size: 2, before: first.older ?? '' });
      expect(second.entries.map(({ subject }) => subject)).toEqual(['one']);
      expect(second.older).toBeNull();
    });
  });

  describe('WorkspaceContext', () => {
    test('undoes everything when part of a change fails', () => {
      const { connections, secrets, audit, projects, atomically } = openOne();
      connections.add(github);
      projects.save(project);
      const change = () =>
        atomically(() => {
          connections.add(jira);
          connections.remove('b');
          secrets.save('a', 'token');
          projects.save({ ...project, baseBranch: 'develop' });
          audit.record('connection_saved', 'Acme Jira');
          throw new Error('disk full');
        });
      expect(change).toThrow('disk full');
      expect(connections.list()).toEqual([github]);
      expect(projects.list()).toEqual([project]);
      expect(secrets.read('a').ok).toBe(false);
      expect(audit.page({ size: 10 }).entries).toEqual([]);
    });

    test('keeps a change that works, and returns its value', () => {
      const { connections, atomically } = openOne();
      const answer = atomically(() => {
        connections.add(jira);
        return 42;
      });
      expect(answer).toBe(42);
      expect(connections.list()).toEqual([jira]);
    });

    test('keeps the last check of each connection', () => {
      const { connections } = openOne();
      connections.add(github);
      connections.add(jira);
      const lastCheck = { at: '2026-01-05T09:00:00.000Z', account: 'sam' };
      connections.saveCheck('b', lastCheck);
      expect(connections.list()).toEqual([{ ...github, lastCheck }, jira]);
      connections.saveCheck('b', null);
      expect(connections.find('b')).toEqual(github);
    });
  });

  describe('WorkspaceContexts', () => {
    test('opening never makes storage, and making it never replaces any', () => {
      const contexts = create(createFakeClock());
      expect(() => contexts.open('acme')).toThrow(WorkspaceDamaged);
      expect(() => contexts.open('acme')).toThrow(WorkspaceDamaged);
      contexts.create('acme');
      expect(() => contexts.create('acme')).toThrow();
    });

    test('opens the same workspace again, and keeps workspaces apart', () => {
      const contexts = create(createFakeClock());
      const acme = contexts.create('acme');
      acme.connections.add(github);
      acme.secrets.save('b', 'token');
      acme.audit.record('connection_saved', 'Work account');

      expect(contexts.open('acme').connections.list()).toEqual([github]);
      const side = contexts.create('side');
      expect(side.connections.list()).toEqual([]);
      expect(side.secrets.read('b')).toEqual({ ok: false, reason: 'missing' });
      expect(side.audit.page({ size: 10 }).entries).toEqual([]);
    });
  });
}
