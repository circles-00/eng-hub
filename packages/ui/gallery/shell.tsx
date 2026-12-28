import { Link, Outlet, useMatchRoute, useNavigate } from '@tanstack/react-router';
import {
  Bot,
  GitPullRequest,
  LayoutGrid,
  ListTodo,
  Moon,
  Sun,
  Ticket,
  Timer as TimerIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppShell, applyTheme, applyWorkspaceColour } from '../src';
import { type WorkspaceId, workspaces } from './data';
import styles from './gallery.module.css';
import { useSample } from './state';
import { useWorkspace } from './use-workspace';

const options = Object.entries(workspaces).map(([value, { label }]) => ({
  value: value as WorkspaceId,
  label,
}));

export function Shell() {
  const { id, toReview, agents, colour } = useWorkspace();
  const { agents: changed } = useSample();
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const params = { workspace: id };
  const waiting = agents.filter(
    (agent) => agent.state === 'needs you' && !changed[agent.id],
  ).length;
  const reviews = toReview.filter((change) => change.state && change.state !== 'Waiting on author');

  useEffect(() => applyWorkspaceColour(colour), [colour]);

  function switchTheme() {
    applyTheme(dark ? 'light' : 'dark');
    setDark(!dark);
  }

  return (
    <AppShell
      workspaces={options}
      workspace={id}
      onWorkspaceChange={(workspace) =>
        navigate({ to: '/$workspace/today', params: { workspace } })
      }
      compact={Boolean(matchRoute({ to: '/$workspace/reviews/$change', fuzzy: true }))}
      status={<RunningTimer />}
      sections={[
        {
          items: [
            {
              label: 'Today',
              icon: ListTodo,
              count: waiting + reviews.length || undefined,
              link: <Link to="/$workspace/today" params={params} />,
            },
            {
              label: 'Reviews',
              icon: GitPullRequest,
              count: reviews.length || undefined,
              link: <Link to="/$workspace/reviews" params={params} />,
            },
            {
              label: 'Agents',
              icon: Bot,
              count: waiting || undefined,
              link: <Link to="/$workspace/agents" params={params} />,
            },
          ],
        },
        {
          label: 'Planning',
          items: [
            {
              label: 'Tickets',
              icon: Ticket,
              link: <Link to="/$workspace/tickets" params={params} />,
            },
          ],
        },
      ]}
      rest={[
        {
          label: 'Components',
          icon: LayoutGrid,
          link: <Link to="/$workspace/components" params={params} />,
        },
        {
          label: dark ? 'Light theme' : 'Dark theme',
          icon: dark ? Sun : Moon,
          link: <button type="button" onClick={switchTheme} />,
        },
      ]}
    >
      <Outlet />
    </AppShell>
  );
}

function RunningTimer() {
  const { timer } = useSample();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const ticking = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(ticking);
  }, []);

  if (!timer) return null;
  const seconds = Math.max(0, Math.floor((now - timer.startedAt) / 1000));
  const time = [seconds / 3600, (seconds / 60) % 60, seconds % 60].map((part) =>
    String(Math.floor(part)).padStart(2, '0'),
  );
  const workspace = timer.ticket.startsWith('BOX') ? 'side' : 'northwind';
  return (
    <Link
      to="/$workspace/tickets/$ticket"
      params={{ workspace, ticket: timer.ticket }}
      className={styles.timer}
    >
      <TimerIcon size={16} aria-hidden />
      {timer.ticket} {time.join(':')}
    </Link>
  );
}
