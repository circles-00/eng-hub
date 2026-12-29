import type { ConnectionService } from '@eng/contracts';

export const serviceNames: Record<ConnectionService, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
  redmine: 'Redmine',
};
