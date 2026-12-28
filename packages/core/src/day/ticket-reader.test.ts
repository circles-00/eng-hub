import { expect, test } from 'bun:test';
import { addWorldTicket, setUpDay } from '@eng/testing';
import { createTicketReader } from './ticket-reader';

test('a review reads its ticket from the Jira site that has it, and never guesses', async () => {
  const { makeWorkspace, connect, openIssueTracker } = setUpDay();
  const { context, world } = makeWorkspace('Acme', 'https://acme.atlassian.net');
  const side = connect(context, 'https://side.atlassian.net').world;
  const other = makeWorkspace('Other', 'https://other.atlassian.net');
  const reader = createTicketReader(openIssueTracker);
  const comment = { id: '1', author: 'Ana', body: 'Also on phones', createdAt: '', updatedAt: '' };
  addWorldTicket(side, { key: 'WEB-1', summary: 'Sum', description: 'Add', comments: [comment] });
  addWorldTicket(other.world, { key: 'OPS-1', summary: 'Not for Acme' });

  const ticket = {
    key: 'WEB-1',
    title: 'Sum',
    description: 'Add',
    comments: [{ author: 'Ana', body: 'Also on phones' }],
  };
  expect(await reader.read(context, 'WEB-1')).toEqual(ticket);
  expect(await reader.read(context, 'OPS-1')).toBeNull();

  // The site that doesn't answer may have one with the same key.
  world.outage = 'down';
  expect(await reader.read(context, 'WEB-1')).toBeNull();
  world.outage = undefined;
  addWorldTicket(world, { key: 'WEB-1', summary: 'Another ticket' });
  expect(await reader.read(context, 'WEB-1')).toBeNull();
});
