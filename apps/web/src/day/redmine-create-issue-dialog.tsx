import {
  type Connection,
  createRedmineIssueRoute,
  type RedmineTicketLink,
  readRedmineMetaRoute,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';

const formId = 'create-redmine-issue-form';

interface RedmineCreateIssueDialogProps {
  workspaceId: string;
  connection: Connection;
  ticketKey: string;
  ticketSummary: string | null;
  issueType?: string | null | undefined;
  onClose: () => void;
  onCreated?: ((link: RedmineTicketLink) => void) | undefined;
}

export function RedmineCreateIssueDialog({
  workspaceId,
  connection,
  ticketKey,
  ticketSummary,
  issueType,
  onClose,
  onCreated,
}: RedmineCreateIssueDialogProps) {
  const metaQuery = useQuery(
    hubQuery(readRedmineMetaRoute, {
      params: { workspaceId, connectionId: connection.id },
    }),
  );
  const create = useHubMutation(createRedmineIssueRoute, (link) => {
    onCreated?.(link);
    onClose();
  });

  const defaultSubject = ticketSummary?.trim()
    ? `${ticketKey.toUpperCase()} - ${ticketSummary.trim()}`
    : ticketKey.toUpperCase();

  const [subject, setSubject] = useState(defaultSubject);
  const [projectId, setProjectId] = useState('');
  const [trackerId, setTrackerId] = useState('');

  useEffect(() => {
    const meta = metaQuery.data;
    if (!meta) return;
    if (!projectId) {
      const pid = meta.settings.defaultProjectId ?? meta.projects[0]?.id;
      if (pid) setProjectId(String(pid));
    }
    if (!trackerId) {
      const isBug = issueType ? /bug/i.test(issueType) : false;
      const matchedTracker = isBug
        ? meta.trackers.find((t) => /bug/i.test(t.name))
        : (meta.trackers.find((t) => t.id === meta.settings.defaultTrackerId) ??
          meta.trackers.find((t) => /feature/i.test(t.name)));
      const tid = matchedTracker?.id ?? meta.trackers[0]?.id;
      if (tid) setTrackerId(String(tid));
    }
  }, [metaQuery.data, issueType, projectId, trackerId]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const pid = Number(projectId);
    if (!pid || !subject.trim()) return;
    create.mutate({
      params: { workspaceId, connectionId: connection.id },
      body: {
        ticketKey: ticketKey.toUpperCase(),
        subject: subject.trim(),
        projectId: pid,
        ...(trackerId ? { trackerId: Number(trackerId) } : {}),
        assignToMe: true,
      },
    });
  }

  return (
    <Dialog
      title={`Create Redmine ticket for ${ticketKey.toUpperCase()}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="approve"
            icon={Plus}
            type="submit"
            form={formId}
            disabled={!metaQuery.data || !projectId || !subject.trim()}
            pending={create.isPending}
          >
            Create in Redmine
          </Button>
        </>
      }
    >
      <Loaded query={metaQuery} label="Loading Redmine projects and trackers">
        {(meta) => (
          <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
            <p>
              This creates a new issue assigned to you in <strong>{connection.label}</strong>.
            </p>
            <TextField
              label="Subject"
              name="subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
            <Select
              label="Project"
              value={projectId}
              onChange={setProjectId}
              options={meta.projects.map((p) => ({ value: String(p.id), label: p.name }))}
            />
            <Select
              label="Tracker"
              value={trackerId}
              onChange={setTrackerId}
              options={meta.trackers.map((t) => ({ value: String(t.id), label: t.name }))}
            />
            {create.error && <Notice kind="error" title={create.error.message} />}
          </form>
        )}
      </Loaded>
    </Dialog>
  );
}
