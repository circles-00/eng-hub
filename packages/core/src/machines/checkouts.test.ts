import { expect, test } from 'bun:test';
import { readRemote } from './checkouts';

test.each([
  ['git@github.com:acme/web.git', 'github.com', 'acme/web'],
  ['github.com:acme/web', 'github.com', 'acme/web'],
  ['ssh://git@gitlab.example.com:2222/group/sub/web.git', 'gitlab.example.com', 'group/sub/web'],
  ['https://GitHub.com/acme/web/', 'github.com', 'acme/web'],
  ['https://sam:password@gitlab.com/acme/web.git', 'gitlab.com', 'acme/web'],
])('%s is on %s as %s', (remote, host, repository) => {
  expect(readRemote(remote)).toEqual({ host, repository });
});

test.each(['/srv/git/web.git', '../web', 'file:///srv/web.git', 'https://github.com', ''])(
  'nothing is claimed about %j',
  (remote) => {
    expect(readRemote(remote)).toBeUndefined();
  },
);
