import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Badge, EmptyState, List, ListRow, PageHeader, Panel, StatusMark, Tabs } from '../../src';
import type { Change } from '../data';
import styles from '../gallery.module.css';
import { useWorkspace } from '../use-workspace';

const checks = {
  passed: <StatusMark kind="success">Checks passed</StatusMark>,
  failed: <StatusMark kind="failure">Checks failed</StatusMark>,
  running: <StatusMark kind="progress">Checks running</StatusMark>,
};

export function ReviewsPage() {
  const { toReview, mine, others } = useWorkspace();
  const [tab, setTab] = useState<'review' | 'mine' | 'all'>('review');
  const all = [...toReview, ...mine, ...others];

  return (
    <>
      <PageHeader title="Reviews" />
      <Panel flush>
        <Tabs
          label="Changes"
          value={tab}
          onChange={setTab}
          tabs={[
            {
              value: 'review',
              label: 'To review',
              count: toReview.length,
              content: <Projects changes={toReview} empty="Nothing is waiting for your review" />,
            },
            {
              value: 'mine',
              label: 'Mine',
              count: mine.length,
              content: <Projects changes={mine} empty="You have no open changes" />,
            },
            {
              value: 'all',
              label: 'All open',
              count: all.length,
              content: <Projects changes={all} empty="No project has open changes" />,
            },
          ]}
        />
      </Panel>
    </>
  );
}

function Projects({ changes, empty }: { changes: Change[]; empty: string }) {
  const { id } = useWorkspace();
  if (changes.length === 0) {
    return <EmptyState title={empty}>New ones appear here by themselves.</EmptyState>;
  }

  return Object.entries(Object.groupBy(changes, (change) => change.project)).map(
    ([project, group = []]) => (
      <section key={project} className={styles.group}>
        <h2>
          {project} <span>{group.length}</span>
        </h2>
        <List label={project}>
          {group.map((change) => (
            <ListRow
              key={change.id}
              opener={
                <Link
                  to="/$workspace/reviews/$change"
                  params={{ workspace: id, change: change.id }}
                />
              }
              mark={checks[change.checks]}
              title={change.title}
              detail={`${change.author}, ${change.age} ago. Asked: ${change.asked}`}
              meta={
                <span className={styles.size}>
                  {change.state && <Badge>{change.state}</Badge>}
                  {change.size}
                </span>
              }
            />
          ))}
        </List>
      </section>
    ),
  );
}
