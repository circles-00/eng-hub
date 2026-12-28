import type { TimeEntry } from '@eng/contracts';
import { StatusMark } from '@eng/ui';

/** Whether Jira has a time entry. */
export function SyncMark({ entry: { endedAt, syncStatus } }: { entry: TimeEntry }) {
  if (endedAt === null) return <StatusMark kind="progress">Running</StatusMark>;
  if (syncStatus === 'synced') return <StatusMark kind="success">Sent to Jira</StatusMark>;
  if (syncStatus === 'modified') return <StatusMark kind="attention">Edited since sent</StatusMark>;
  if (syncStatus === 'unconfirmed') {
    return <StatusMark kind="attention">Not confirmed by Jira</StatusMark>;
  }
  return <StatusMark kind="idle">Not sent</StatusMark>;
}
