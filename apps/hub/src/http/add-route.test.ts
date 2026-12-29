import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { healthRoute } from '@eng/contracts';
import { done } from '@eng/core';
import { Hono } from 'hono';
import { messageFrom } from '../test-hub';
import { addRoute } from './add-route';
import type { HubEnv } from './hub-env';

const fullDatabase = () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE notes (text)');
  db.run('PRAGMA max_page_count = 2');
  db.run('INSERT INTO notes VALUES (?)', ['x'.repeat(20_000)]);
};
const fullDisk = () => {
  throw Object.assign(new Error('write failed'), { code: 'ENOSPC' });
};

test.each([
  ['database', fullDatabase],
  ['disk', fullDisk],
])('a full %s is named, and that nothing was saved', async (_, save) => {
  const app = new Hono<HubEnv>();
  addRoute(app, healthRoute, () => {
    save();
    return done({ status: 'ok' as const });
  });
  const response = await app.request(healthRoute.path);
  expect(response.status).toBe(502);
  expect(await messageFrom(response)).toMatch(/disk .* is full, so nothing was saved/);
});
