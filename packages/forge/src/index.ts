import type { OpenForge } from '@eng/core';
import { createGithub } from './github/github';
import { createGitlab } from './gitlab/gitlab';

export const openForge: OpenForge = ({ service, address, token }) =>
  service === 'github' ? createGithub({ token }) : createGitlab({ token, address });
