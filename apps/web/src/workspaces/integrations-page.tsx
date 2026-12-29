import {
  addCalendarRoute,
  type CalendarConnection,
  type CalendarProvider,
  type CalendarRefreshMinutes,
  calendarProviderNames,
  calendarProviderSchema,
  listCalendarsRoute,
  listConnectionsRoute,
  removeCalendarRoute,
  syncCalendarsRoute,
  updateCalendarRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  ConfirmDialog,
  Dialog,
  EmptyState,
  List,
  ListRow,
  Notice,
  Panel,
  Select,
  StatusMark,
  Switch,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Calendar, Check, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import layout from '../shared/layout.module.css';
import { useWorkspace } from '../shell/workspace';
import styles from './integrations-page.module.css';
import { SettingsLayout } from './settings-layout';

const refreshOptions: readonly { value: `${CalendarRefreshMinutes}`; label: string }[] = [
  { value: '15', label: 'Every 15 minutes' },
  { value: '30', label: 'Every 30 minutes' },
  { value: '60', label: 'Every hour' },
];

export function IntegrationsSettingsPage() {
  const workspace = useWorkspace();
  const params = { workspaceId: workspace.id };
  const calendarsQuery = useQuery(hubQuery(listCalendarsRoute, { params }));
  const connectionsQuery = useQuery(hubQuery(listConnectionsRoute, { params }));
  const sync = useHubMutation(syncCalendarsRoute);
  const update = useHubMutation(updateCalendarRoute);
  /** The one that is being changed, or null while a new one is added. */
  const [editing, setEditing] = useState<CalendarConnection | null>();
  const [removing, setRemoving] = useState<CalendarConnection>();
  const remove = useHubMutation(removeCalendarRoute, () => setRemoving(undefined));

  const calendars = calendarsQuery.data?.calendars ?? [];

  return (
    <SettingsLayout
      title="Integrations"
      section="integrations"
      action={
        !workspace.archived && (
          <Button variant="main" icon={Plus} onClick={() => setEditing(null)}>
            Connect calendar
          </Button>
        )
      }
    >
      {sync.error && <Notice kind="error" title={sync.error.message} />}
      {update.error && <Notice kind="error" title={update.error.message} />}

      <Panel
        title="Calendars"
        flush
        action={
          !workspace.archived &&
          calendars.length > 0 && (
            <Button
              icon={RefreshCw}
              pending={sync.isPending}
              onClick={() => sync.mutate({ params, body: {} })}
            >
              Sync calendars
            </Button>
          )
        }
      >
        <Loaded query={calendarsQuery} label="Loading calendars">
          {({ calendars: list }) =>
            list.length === 0 ? (
              <EmptyState
                title="No calendars connected"
                action={
                  !workspace.archived && (
                    <Button icon={Calendar} onClick={() => setEditing(null)}>
                      Connect Outlook or another calendar
                    </Button>
                  )
                }
              >
                Outlook, Google, Apple and most other calendars give an iCalendar (.ics) address.
                With it, meetings and their join links show on Today.
              </EmptyState>
            ) : (
              <List label="Connected calendars">
                {list.map((cal) => (
                  <ListRow
                    key={cal.id}
                    flows
                    title={cal.label}
                    mark={<CalendarStatus cal={cal} />}
                    detail={
                      <>
                        {calendarProviderNames[cal.provider]} · <code>{cal.host}</code>
                        {cal.lastSync
                          ? ` · ${cal.lastSync.eventCount} upcoming event${cal.lastSync.eventCount === 1 ? '' : 's'} · ${cal.lastSync.problem ? 'Tried' : 'Synced'} ${formatAgo(cal.lastSync.at)}`
                          : ' · Not synced yet'}
                      </>
                    }
                    action={
                      !workspace.archived && (
                        <div className={styles.rowActions}>
                          <Switch
                            label="On Today"
                            checked={cal.enabled}
                            onChange={() =>
                              update.mutate({
                                params: { workspaceId: workspace.id, calendarId: cal.id },
                                body: { enabled: !cal.enabled },
                              })
                            }
                          />
                          <Button
                            icon={Pencil}
                            aria-label={`Edit ${cal.label}`}
                            onClick={() => setEditing(cal)}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="danger"
                            icon={Trash2}
                            aria-label={`Remove ${cal.label}`}
                            onClick={() => {
                              remove.reset();
                              setRemoving(cal);
                            }}
                          >
                            Remove
                          </Button>
                        </div>
                      )
                    }
                  >
                    {cal.lastSync?.problem ? (
                      <p className={styles.problemText}>{cal.lastSync.problem}</p>
                    ) : (
                      cal.lastSync?.notice && <p>{cal.lastSync.notice}</p>
                    )}
                  </ListRow>
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>

      <Panel
        title="Code forges and issue trackers"
        flush
        action={
          <ButtonLink link={<Link to="/w/$workspaceId/connections" params={params} />}>
            Manage connections
          </ButtonLink>
        }
      >
        <Loaded query={connectionsQuery} label="Loading connections">
          {({ connections }) =>
            connections.length === 0 ? (
              <EmptyState title="No GitHub, GitLab or Jira connections yet">
                Add your GitHub, GitLab and Jira tokens in Connections to power Reviews, Tickets and
                Today.
              </EmptyState>
            ) : (
              <List label="Forge and Jira connections">
                {connections.map((conn) => (
                  <ListRow
                    key={conn.id}
                    opener={<Link to="/w/$workspaceId/connections" params={params} />}
                    title={conn.label}
                    detail={
                      conn.service === 'github'
                        ? 'GitHub'
                        : conn.service === 'gitlab'
                          ? `GitLab${conn.address ? ` (${conn.address})` : ''}`
                          : `Jira Cloud${conn.address ? ` (${conn.address})` : ''}`
                    }
                    mark={
                      conn.lastCheck ? (
                        <StatusMark kind="success">{`Checked (${conn.lastCheck.account})`}</StatusMark>
                      ) : (
                        <StatusMark kind="idle">Saved</StatusMark>
                      )
                    }
                  />
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>

      {editing !== undefined && (
        <CalendarDialog
          workspaceId={workspace.id}
          calendar={editing}
          onClose={() => setEditing(undefined)}
        />
      )}

      <ConfirmDialog
        title={removing ? `Remove ${removing.label}?` : 'Remove calendar?'}
        open={removing !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
        confirm={{ label: 'Remove calendar', icon: Trash2, danger: true }}
        pending={remove.isPending}
        problem={remove.error?.message}
        onConfirm={() => {
          if (!removing) return;
          remove.mutate({ params: { workspaceId: workspace.id, calendarId: removing.id } });
        }}
      >
        <p>
          Removes <strong>{removing?.label}</strong> and its cached events from this workspace. Its
          encrypted feed URL is deleted from the hub.
        </p>
      </ConfirmDialog>
    </SettingsLayout>
  );
}

function CalendarStatus({ cal }: { cal: CalendarConnection }) {
  if (!cal.enabled) return <StatusMark kind="off">Off</StatusMark>;
  if (cal.lastSync?.problem) return <StatusMark kind="failure">Sync failed</StatusMark>;
  if (cal.lastSync) return <StatusMark kind="success">Synced</StatusMark>;
  return <StatusMark kind="idle">Pending</StatusMark>;
}

interface CalendarDialogProps {
  workspaceId: string;
  /** Null for a new one. */
  calendar: CalendarConnection | null;
  onClose: () => void;
}

/** The hub never gives the address back, so it is only filled in to replace it. */
function CalendarDialog({ workspaceId, calendar, onClose }: CalendarDialogProps) {
  const add = useHubMutation(addCalendarRoute, onClose);
  const change = useHubMutation(updateCalendarRoute, onClose);
  const save = calendar ? change : add;
  const [provider, setProvider] = useState<CalendarProvider>(calendar?.provider ?? 'outlook');
  const [label, setLabel] = useState(calendar?.label ?? 'Work Outlook');
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [refreshMinutes, setRefreshMinutes] = useState<`${CalendarRefreshMinutes}`>(
    `${calendar?.refreshMinutes ?? 30}`,
  );

  function handleProviderChange(next: CalendarProvider) {
    setProvider(next);
    if (!label || label === calendarProviderNames[provider] || label === 'Work Outlook') {
      setLabel(next === 'outlook' ? 'Work Outlook' : calendarProviderNames[next]);
    }
  }

  const canSave = label.trim() !== '' && (calendar !== null || url.trim() !== '');

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    const every = Number(refreshMinutes) as CalendarRefreshMinutes;
    const login = provider === 'caldav' && {
      ...(username.trim() && { username: username.trim() }),
      ...(password && { password }),
    };
    if (calendar) {
      change.mutate({
        params: { workspaceId, calendarId: calendar.id },
        body: { label, refreshMinutes: every, ...(url.trim() && { url }), ...login },
      });
      return;
    }
    add.mutate({
      params: { workspaceId },
      body: { provider, label, url, refreshMinutes: every, ...login },
    });
  }

  return (
    <Dialog
      title={calendar ? `Edit ${calendar.label}` : 'Connect a calendar'}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            icon={calendar ? Check : Calendar}
            disabled={!canSave}
            pending={save.isPending}
            onClick={onSubmit}
          >
            {calendar ? 'Save calendar' : 'Connect calendar'}
          </Button>
        </>
      }
    >
      <form className={layout.form} onSubmit={onSubmit} noValidate>
        {!calendar && (
          <Select
            label="Calendar service"
            value={provider}
            onChange={handleProviderChange}
            options={calendarProviderSchema.options.map((item) => ({
              value: item,
              label: calendarProviderNames[item],
            }))}
          />
        )}

        <div className={styles.guide}>
          {provider === 'outlook' && (
            <>
              <strong>How to get your Outlook ICS link</strong>
              <span>
                In Outlook on the web: Settings → Calendar → Shared calendars → Publish a calendar →
                select your calendar and &ldquo;Can view all details&rdquo; → Publish → copy the{' '}
                <strong>ICS</strong> link (not HTML). No admin OAuth consent needed.
              </span>
            </>
          )}
          {provider === 'google' && (
            <>
              <strong>How to get your Google Calendar ICS link</strong>
              <span>
                In Google Calendar: Settings → select your calendar → Integrate calendar → copy{' '}
                <strong>Secret address in iCal format</strong>.
              </span>
            </>
          )}
          {provider === 'apple' && (
            <>
              <strong>How to get your iCloud Calendar link</strong>
              <span>
                Share the calendar as a webcal:// link and paste it below. The hub converts
                webcal:// to HTTPS automatically.
              </span>
            </>
          )}
          {(provider === 'caldav' || provider === 'ics') && (
            <>
              <strong>Encrypted read-only feed</strong>
              <span>
                The full feed URL and any password are encrypted in the workspace secret store and
                never written to logs or exports.
              </span>
            </>
          )}
        </div>

        <TextField
          label="Label"
          value={label}
          placeholder="Work Outlook"
          onChange={(event) => setLabel(event.target.value)}
        />

        <TextField
          label={calendar ? 'New calendar ICS or feed URL (optional)' : 'Calendar ICS or feed URL'}
          type="password"
          hint={
            calendar
              ? 'Leave it empty to keep the saved one, which is never shown again.'
              : 'Stored encrypted. Supports https:// and webcal:// addresses.'
          }
          value={url}
          placeholder="https://outlook.office365.com/owa/calendar/.../reachcalendar.ics"
          onChange={(event) => setUrl(event.target.value)}
        />

        {provider === 'caldav' && (
          <>
            <TextField
              label={calendar ? 'New username (optional)' : 'Username (optional)'}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <TextField
              label={calendar ? 'New app password (optional)' : 'App password (optional)'}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </>
        )}

        <Select
          label="Refresh interval"
          value={refreshMinutes}
          onChange={setRefreshMinutes}
          options={refreshOptions}
        />

        {save.error && <Notice kind="error" title={save.error.message} />}
      </form>
    </Dialog>
  );
}
