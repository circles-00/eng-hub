import {
  type NotificationSettings,
  readNotificationSettingsRoute,
  removePushSubscriptionRoute,
  saveNotificationSettingsRoute,
  savePushSubscriptionRoute,
  type Workspace,
} from '@eng/contracts';
import { Button, Notice, Panel, Switch, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { playSound, readySound, soundSetting } from '../notices/sound';
import layout from '../shared/layout.module.css';
import { useSetting } from '../shared/use-setting';

export function NotificationSettingsPanel({ workspace }: { workspace: Workspace }) {
  const query = useQuery(
    hubQuery(readNotificationSettingsRoute, { params: { workspaceId: workspace.id } }),
  );

  return (
    <Panel title="Notifications">
      <Loaded query={query} label="Loading notification settings">
        {({ settings, pushPublicKey }) => (
          <NotificationForm
            workspaceId={workspace.id}
            initial={settings}
            pushPublicKey={pushPublicKey}
          />
        )}
      </Loaded>
    </Panel>
  );
}

function NotificationForm({
  workspaceId,
  initial,
  pushPublicKey,
}: {
  workspaceId: string;
  initial: NotificationSettings;
  pushPublicKey: string | null;
}) {
  const defaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [enabled, setEnabled] = useState(initial.enabled);
  const [quietEnabled, setQuietEnabled] = useState(initial.quietHours.enabled);
  const [start, setStart] = useState(initial.quietHours.start);
  const [end, setEnd] = useState(initial.quietHours.end);
  const [timeZone, setTimeZone] = useState(
    initial.quietHours.timeZone === 'UTC' && !initial.quietHours.enabled
      ? defaultZone
      : initial.quietHours.timeZone,
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string>();
  const [pushError, setPushError] = useState<string>();

  const [sound, setSound] = useSetting(soundSetting);

  const save = useHubMutation(saveNotificationSettingsRoute);

  const pushSupported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    pushPublicKey !== null;

  useEffect(() => {
    if (!pushSupported) return;
    let active = true;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (active) setPushSubscribed(subscription !== null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pushSupported]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate({
      params: { workspaceId },
      body: {
        enabled,
        quietHours: {
          enabled: quietEnabled,
          start,
          end,
          timeZone: timeZone.trim() || defaultZone,
        },
      },
    });
  }

  async function toggleBrowserPush() {
    if (!pushPublicKey) return;
    setPushBusy(true);
    setPushError(undefined);
    setPushMessage(undefined);
    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        await callHub(removePushSubscriptionRoute, { body: { endpoint: existing.endpoint } });
        await existing.unsubscribe();
        setPushSubscribed(false);
        setPushMessage('Browser push turned off on this device.');
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          setPushError('Browser notification permission was not granted.');
          return;
        }
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pushPublicKey),
        });
        const json = subscription.toJSON();
        const p256dh = json.keys?.p256dh;
        const auth = json.keys?.auth;
        if (!json.endpoint || !p256dh || !auth) {
          setPushError('Browser did not return push subscription keys.');
          return;
        }
        await callHub(savePushSubscriptionRoute, {
          body: { subscription: { endpoint: json.endpoint, keys: { p256dh, auth } } },
        });
        setPushSubscribed(true);
        setPushMessage('Browser push enabled on this device.');
      }
    } catch (caught) {
      setPushError(
        caught instanceof Error ? caught.message : 'Could not update browser push subscription.',
      );
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <form className={layout.form} onSubmit={handleSubmit} noValidate>
      <Switch
        label="Enable notifications for this workspace"
        hint="Off by default. Sends alerts when an agent needs you, finishes or fails, or when an AI review finishes."
        checked={enabled}
        onChange={(event) => setEnabled(event.currentTarget.checked)}
      />
      <Switch
        label="Quiet hours"
        hint="Suppress notifications during these hours."
        checked={quietEnabled}
        onChange={(event) => setQuietEnabled(event.currentTarget.checked)}
      />
      {quietEnabled && (
        <>
          <TextField
            label="Quiet hours start"
            type="time"
            value={start}
            onChange={(event) => setStart(event.currentTarget.value)}
          />
          <TextField
            label="Quiet hours end"
            type="time"
            value={end}
            onChange={(event) => setEnd(event.currentTarget.value)}
          />
          <TextField
            label="Time zone"
            value={timeZone}
            onChange={(event) => setTimeZone(event.currentTarget.value)}
          />
        </>
      )}
      <Switch
        label="Play a sound"
        hint="On this device, for all workspaces, while the app is open. It changes at once."
        checked={sound === 'on'}
        onChange={(event) => {
          setSound(event.currentTarget.checked ? 'on' : 'off');
          readySound(playSound);
        }}
      />
      {save.error && <Notice kind="error" title={save.error.message} />}
      {save.isSuccess && <Notice kind="info" title="Notification settings saved" />}
      {pushError && <Notice kind="error" title={pushError} />}
      {pushMessage && <Notice kind="info" title={pushMessage} />}
      <div className={layout.actions}>
        <Button type="submit" pending={save.isPending}>
          Save notification settings
        </Button>
        {pushSupported && (
          <Button
            icon={pushSubscribed ? BellOff : Bell}
            pending={pushBusy}
            onClick={toggleBrowserPush}
          >
            {pushSubscribed ? 'Disable push on this device' : 'Enable push on this device'}
          </Button>
        )}
      </div>
    </form>
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll('-', '+').replaceAll('_', '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}
