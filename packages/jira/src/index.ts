import type { OpenIssueTracker } from '@eng/core';
import { createJira } from './jira';

export { adfToText, normalizeJiraTimestamp } from './adf';
export { type CreateJiraOptions, createJira } from './jira';

export const openIssueTracker: OpenIssueTracker = ({ address, email, token }) =>
  createJira({ address, email, token });
