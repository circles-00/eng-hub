import page from '../page.module.css';
import styles from './hub-status-page.module.css';
import { checkIntervalMs, useHubHealth } from './use-hub-health';

type HubHealth = ReturnType<typeof useHubHealth>['data'];

const checkedAtFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });

export function HubStatusPage() {
  const { data: health, dataUpdatedAt, refetch } = useHubHealth();
  const { title, detail } = describe(health);

  return (
    <main className={page.page}>
      <div role="status">
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
      {health && (
        <p className={styles.checked}>Last checked at {checkedAtFormat.format(dataUpdatedAt)}</p>
      )}
      {health && !health.ok && (
        <button type="button" className={styles.button} onClick={() => refetch()}>
          Check now
        </button>
      )}
    </main>
  );
}

function describe(health: HubHealth): { title: string; detail?: string } {
  if (!health) return { title: 'Checking the hub' };
  if (health.ok) return { title: 'The hub is running' };
  if (health.reason === 'unreachable') {
    return {
      title: "Can't reach the hub",
      detail: `Check that it is running and that this device is on the same network. This page tries again every ${checkIntervalMs / 1000} seconds.`,
    };
  }
  return {
    title: 'The hub has a problem',
    detail: 'It answered, but not with its status. Reload this page, then look at the hub log.',
  };
}
