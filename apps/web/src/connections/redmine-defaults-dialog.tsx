import { type Connection, readRedmineMetaRoute, saveRedmineSettingsRoute } from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';

const formId = 'redmine-defaults-form';
const noneValue = '__none__';

interface RedmineDefaultsDialogProps {
  workspaceId: string;
  connection: Connection;
  onClose: () => void;
}

export function RedmineDefaultsDialog({
  workspaceId,
  connection,
  onClose,
}: RedmineDefaultsDialogProps) {
  const query = useQuery(
    hubQuery(readRedmineMetaRoute, {
      params: { workspaceId, connectionId: connection.id },
    }),
  );
  const save = useHubMutation(saveRedmineSettingsRoute, onClose);

  const [projectId, setProjectId] = useState(noneValue);
  const [trackerId, setTrackerId] = useState(noneValue);
  const [activityId, setActivityId] = useState(noneValue);
  const [meetingsIssueId, setMeetingsIssueId] = useState('');
  const [meetingsActivityId, setMeetingsActivityId] = useState(noneValue);
  const [dailyTargetHours, setDailyTargetHours] = useState('4');

  useEffect(() => {
    const s = query.data?.settings;
    if (!s) return;
    setProjectId(s.defaultProjectId ? String(s.defaultProjectId) : noneValue);
    setTrackerId(s.defaultTrackerId ? String(s.defaultTrackerId) : noneValue);
    setActivityId(s.defaultActivityId ? String(s.defaultActivityId) : noneValue);
    setMeetingsIssueId(s.meetingsIssueId ? String(s.meetingsIssueId) : '');
    setMeetingsActivityId(s.meetingsActivityId ? String(s.meetingsActivityId) : noneValue);
    setDailyTargetHours(s.dailyTargetHours ? String(s.dailyTargetHours) : '4');
  }, [query.data]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsedMeetings = meetingsIssueId.trim() ? Number(meetingsIssueId.trim()) : null;
    const parsedTarget = dailyTargetHours.trim() ? Number(dailyTargetHours.trim()) : null;
    save.mutate({
      params: { workspaceId, connectionId: connection.id },
      body: {
        defaultProjectId: projectId === noneValue ? null : Number(projectId),
        defaultTrackerId: trackerId === noneValue ? null : Number(trackerId),
        defaultActivityId: activityId === noneValue ? null : Number(activityId),
        meetingsIssueId:
          parsedMeetings && Number.isInteger(parsedMeetings) && parsedMeetings > 0
            ? parsedMeetings
            : null,
        meetingsActivityId: meetingsActivityId === noneValue ? null : Number(meetingsActivityId),
        dailyTargetHours:
          parsedTarget &&
          Number.isFinite(parsedTarget) &&
          parsedTarget >= 0.25 &&
          parsedTarget <= 24
            ? parsedTarget
            : 4,
      },
    });
  }

  return (
    <Dialog
      title={`Redmine defaults for ${connection.label}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            type="submit"
            form={formId}
            disabled={!query.data}
            pending={save.isPending}
          >
            Save defaults
          </Button>
        </>
      }
    >
      <Loaded query={query} label="Loading Redmine projects and activities">
        {(meta) => (
          <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
            <Select
              label="Default project"
              value={projectId}
              onChange={setProjectId}
              options={[
                { value: noneValue, label: 'None' },
                ...meta.projects.map((p) => ({ value: String(p.id), label: p.name })),
              ]}
            />
            <Select
              label="Default tracker"
              value={trackerId}
              onChange={setTrackerId}
              options={[
                { value: noneValue, label: 'Auto (Bug for bugs, Feature otherwise)' },
                ...meta.trackers.map((t) => ({ value: String(t.id), label: t.name })),
              ]}
            />
            <Select
              label="Default activity"
              value={activityId}
              onChange={setActivityId}
              options={[
                { value: noneValue, label: 'None' },
                ...meta.activities.map((a) => ({ value: String(a.id), label: a.name })),
              ]}
            />
            <TextField
              label="Meetings issue ID (optional)"
              name="meetingsIssueId"
              type="number"
              placeholder="271"
              hint="Existing Redmine issue number used for daily/weekly meetings."
              value={meetingsIssueId}
              onChange={(event) => setMeetingsIssueId(event.target.value)}
            />
            <Select
              label="Meetings activity"
              value={meetingsActivityId}
              onChange={setMeetingsActivityId}
              options={[
                { value: noneValue, label: 'Auto (Meeting)' },
                ...meta.activities.map((a) => ({ value: String(a.id), label: a.name })),
              ]}
            />
            <TextField
              label="Daily target hours (for auto-draft)"
              name="dailyTargetHours"
              type="number"
              step="0.25"
              min="0.25"
              max="24"
              value={dailyTargetHours}
              onChange={(event) => setDailyTargetHours(event.target.value)}
            />
            {save.error && <Notice kind="error" title={save.error.message} />}
          </form>
        )}
      </Loaded>
    </Dialog>
  );
}
