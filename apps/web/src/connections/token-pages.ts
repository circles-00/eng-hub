import { connectionAddressSchema } from '@eng/contracts';

const name = 'Engineering dashboard';

/** GitHub fills in the name and permissions from the address. The user still chooses repositories. */
export const githubFineGrained = page('https://github.com/settings/personal-access-tokens/new', {
  name,
  pull_requests: 'write',
  contents: 'read',
  statuses: 'read',
  members: 'read',
});

export const githubClassic = page('https://github.com/settings/tokens/new', {
  description: name,
  scopes: 'repo,read:org',
});

export const atlassianTokens = 'https://id.atlassian.com/manage-profile/security/api-tokens';

/** Null while a self-hosted address is not one yet, so nobody is sent to the wrong GitLab. */
export function gitlabTokens(address: string): string | null {
  const site = connectionAddressSchema.safeParse(address.trim() || 'https://gitlab.com');
  if (!site.success) return null;
  return page(`${site.data}/-/user_settings/personal_access_tokens`, { name, scopes: 'api' });
}

function page(address: string, details: Record<string, string>): string {
  return `${address}?${new URLSearchParams(details)}`;
}
