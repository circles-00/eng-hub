import { expect, test } from 'bun:test';
import { githubFineGrained, gitlabTokens } from './token-pages';

test('GitHub gets each permission by its own name', () => {
  expect(Object.fromEntries(new URL(githubFineGrained).searchParams)).toEqual({
    name: 'Engineering dashboard',
    pull_requests: 'write',
    contents: 'read',
    statuses: 'read',
    members: 'read',
  });
});

test('GitLab opens on gitlab.com, or on the address of your own', () => {
  const path = '/-/user_settings/personal_access_tokens?name=Engineering+dashboard&scopes=api';
  expect(gitlabTokens('')).toBe(`https://gitlab.com${path}`);
  expect(gitlabTokens(' https://git.example.com/tools/ ')).toBe(
    `https://git.example.com/tools${path}`,
  );
});

test('an unfinished or unsafe GitLab address gives no page', () => {
  for (const address of ['git.exam', 'http://git.example.com', 'javascript:alert(1)']) {
    expect(gitlabTokens(address)).toBeNull();
  }
});
