import {
  addProjectRoute,
  type ChangeListName,
  type ChangeLists,
  hideChangesRoute,
  listChangesRoute,
  listMachinesRoute,
  listProjectsRoute,
  startBatchAiReviewsRoute,
  unhideChangesRoute,
} from '@eng/contracts';
import {
  ActionBar,
  Button,
  ButtonLink,
  EmptyState,
  IconButton,
  Notice,
  PageHeader,
  Panel,
  Select,
  Switch,
  Tabs,
} from '@eng/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Eye, EyeOff, Play, RefreshCw, SquareCheck, Undo2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, slowMs, useHubMutation } from '../hub/queries';
import { StartAiReviewDialog } from '../review/start-ai-review-dialog';
import { formatAgo } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
import {
  type Arrangement,
  arrange,
  authorOptions,
  hasUnresolved,
  orders,
  readArrangement,
  rememberArrangement,
} from './arrange';
import { ChangeList } from './change-list';
import { allChanges, useChangeLists } from './change-lists';
import styles from './reviews-page.module.css';
import { olderThan, select, selectGroup } from './selection';

const tabs = [
  { value: 'to_review', label: 'To review' },
  { value: 'mine', label: 'Mine' },
  { value: 'open', label: 'All open' },
  { value: 'hidden', label: 'Hidden' },
] as const;

const ages = [
  { value: '', label: 'Older than' },
  { value: '7', label: '1 week' },
  { value: '14', label: '2 weeks' },
  { value: '30', label: '1 month' },
  { value: '90', label: '3 months' },
] as const;

const countOf = (count: number) => (count === 1 ? '1 change' : `${count} changes`);

export function ReviewsPage() {
  const workspace = useWorkspacePage('Reviews');
  const { list = 'to_review' } = useSearch({ from: '/w/$workspaceId/data/reviews' });
  const navigate = useNavigate();
  const { data } = useChangeLists(workspace.id, 'to_review');

  return (
    <>
      <PageHeader title="Reviews" />
      <Panel flush>
        <Tabs
          label="Changes"
          value={list}
          onChange={(value) =>
            navigate({
              to: '/w/$workspaceId/reviews',
              params: { workspaceId: workspace.id },
              search: { list: value },
              replace: true,
            })
          }
          tabs={tabs.map((tab) => ({
            ...tab,
            ...(data && { count: data.counts[tab.value] }),
            content: tab.value === list && <Changes key={list} list={list} />,
          }))}
        />
      </Panel>
    </>
  );
}

function Changes({ list }: { list: ChangeListName }) {
  const { id: workspaceId, archived } = useWorkspacePage('Reviews');
  const params = { workspaceId };
  const query = useChangeLists(workspaceId, list);
  const refresh = useRefresh(workspaceId, list);
  const [arrangement, setArrangement] = useState(() => readArrangement(workspaceId, list));
  const [selected, setSelected] = useState<ReadonlySet<string>>();
  const lastPressed = useRef<string>(undefined);
  const [moved, setMoved] = useState<{ ids: string[]; to: 'hidden' | 'shown' }>();
  const [batchReviewing, setBatchReviewing] = useState(false);
  const [batchResult, setBatchResult] = useState<{ started: number; skipped: number }>();
  const finish = () => {
    setSelected(undefined);
    setBatchReviewing(false);
    lastPressed.current = undefined;
  };
  const hide = useHubMutation(hideChangesRoute);
  const unhide = useHubMutation(unhideChangesRoute);
  const addProject = useHubMutation(addProjectRoute, undefined, slowMs);

  function rearrange(change: Partial<Arrangement>) {
    const next = { ...arrangement, ...change };
    rememberArrangement(workspaceId, list, next);
    setArrangement(next);
  }

  function move(ids: string[], to: 'hidden' | 'shown') {
    const action = to === 'hidden' ? hide : unhide;
    (to === 'hidden' ? unhide : hide).reset();
    action.mutate(
      { params, body: { changeIds: ids } },
      {
        onSuccess: () => {
          setMoved({ ids, to });
          finish();
        },
      },
    );
  }

  return (
    <Loaded query={query} label="Loading changes">
      {({ groups: all, sources, counts }) => {
        const groups = arrange(all, arrangement);
        const changes = allChanges(groups);
        const ids = changes.map(({ id }) => id);
        // A change can leave the list while it is selected.
        const chosen = selected && ids.filter((id) => selected.has(id));
        const drafts = allChanges(all).filter(({ draft }) => draft).length;
        const unresolved = allChanges(all).filter(hasUnresolved).length;
        const isOnlyUnresolved = arrangement.onlyUnresolved === 'yes';
        const problem = hide.error ?? unhide.error ?? addProject.error;
        const target = list === 'hidden' ? 'shown' : 'hidden';

        return (
          <>
            {(sources.some((source) => source.problem) || problem) && (
              <Problems sources={sources} message={problem?.message} />
            )}
            {all.length > 0 && (
              <div className={styles.tools}>
                <div className={styles.filters}>
                  <Select
                    label="Author"
                    hideLabel
                    options={authorOptions(all, arrangement.author)}
                    value={arrangement.author}
                    onChange={(author) => rearrange({ author })}
                  />
                  <Select
                    label="Order"
                    hideLabel
                    options={orders}
                    value={arrangement.order}
                    onChange={(order) => rearrange({ order })}
                  />
                </div>
                {drafts > 0 && (
                  <Switch
                    label={`Show drafts (${drafts})`}
                    checked={arrangement.drafts === 'yes'}
                    onChange={(event) => rearrange({ drafts: event.target.checked ? 'yes' : 'no' })}
                  />
                )}
                {list === 'mine' && (unresolved > 0 || isOnlyUnresolved) && (
                  <Switch
                    label={`Only with unresolved comments (${unresolved})`}
                    checked={isOnlyUnresolved}
                    onChange={(event) =>
                      rearrange({ onlyUnresolved: event.target.checked ? 'yes' : 'no' })
                    }
                  />
                )}
                <div className={styles.controls}>
                  <Updated sources={sources} />
                  <IconButton
                    label="Refresh"
                    icon={RefreshCw}
                    disabled={refresh.isPending}
                    onClick={refresh.run}
                  />
                  {!archived && !selected && changes.length > 0 && (
                    <Button
                      icon={SquareCheck}
                      onClick={() => {
                        setMoved(undefined);
                        setBatchResult(undefined);
                        setSelected(new Set());
                      }}
                    >
                      Select
                    </Button>
                  )}
                </div>
              </div>
            )}
            {changes.length === 0 && all.length > 0 && isOnlyUnresolved ? (
              <EmptyState
                title="No unresolved comments"
                action={
                  <Button onClick={() => rearrange({ onlyUnresolved: 'no' })}>
                    Show all your changes
                  </Button>
                }
              />
            ) : changes.length === 0 ? (
              <NothingHere
                list={list}
                connected={sources.length > 0}
                onlyDrafts={drafts > 0}
                author={all.length > 0 ? arrangement.author : ''}
                onShowAll={() => rearrange({ author: '' })}
                hidden={counts.hidden}
              />
            ) : (
              <ChangeList
                groups={groups}
                list={list}
                selection={
                  selected && {
                    selected,
                    onSelect: (id, range) => {
                      const from = range ? lastPressed.current : undefined;
                      setSelected(select(selected, ids, id, from));
                      lastPressed.current = id;
                    },
                    onSelectGroup: (group) => setSelected(selectGroup(selected, group)),
                  }
                }
                onAddProject={
                  archived
                    ? undefined
                    : ({ connectionId, repository }) =>
                        addProject.mutate({ params, body: { connectionId, repository } })
                }
                adding={addProject.isPending ? addProject.variables.body.repository : undefined}
              />
            )}
            {chosen && (
              <ActionBar
                label="Selected changes"
                status={chosen.length === 0 ? 'Nothing selected' : `${chosen.length} selected`}
              >
                <Select
                  label="Select those older than"
                  hideLabel
                  options={ages}
                  value=""
                  onChange={(days) =>
                    setSelected(new Set([...chosen, ...olderThan(changes, Number(days))]))
                  }
                />
                <Button icon={X} onClick={finish}>
                  Cancel
                </Button>
                {list !== 'hidden' && (
                  <Button
                    icon={Play}
                    disabled={chosen.length === 0}
                    onClick={() => setBatchReviewing(true)}
                  >
                    Start AI review
                  </Button>
                )}
                <Button
                  variant="main"
                  icon={target === 'hidden' ? EyeOff : Eye}
                  disabled={chosen.length === 0}
                  pending={hide.isPending || unhide.isPending}
                  onClick={() => move(chosen, target)}
                >
                  {target === 'hidden' ? 'Hide' : 'Bring back'}
                </Button>
              </ActionBar>
            )}
            {chosen && batchReviewing && (
              <BatchAiReviewDialog
                workspaceId={workspaceId}
                changeIds={chosen}
                groups={groups}
                onClose={() => setBatchReviewing(false)}
                onStarted={(started, skipped) => {
                  setBatchResult({ started, skipped });
                  finish();
                }}
              />
            )}
            {!chosen && batchResult && (
              <ActionBar
                label="AI review started"
                status={
                  batchResult.started === 0
                    ? `Could not start AI review (${batchResult.skipped} skipped)`
                    : batchResult.skipped > 0
                      ? `Started AI review for ${countOf(batchResult.started)}, skipped ${batchResult.skipped}`
                      : `Started AI review for ${countOf(batchResult.started)}`
                }
              >
                <Button variant="quiet" onClick={() => setBatchResult(undefined)}>
                  Close
                </Button>
              </ActionBar>
            )}
            {!chosen && moved && (
              <ActionBar
                label="What was done"
                status={
                  moved.to === 'hidden'
                    ? `${countOf(moved.ids.length)} hidden, only here`
                    : `${countOf(moved.ids.length)} brought back`
                }
              >
                <Button
                  icon={Undo2}
                  pending={hide.isPending || unhide.isPending}
                  onClick={() => {
                    const { ids: back, to } = moved;
                    move(back, to === 'hidden' ? 'shown' : 'hidden');
                  }}
                >
                  Undo
                </Button>
                <Button variant="quiet" onClick={() => setMoved(undefined)}>
                  Close
                </Button>
              </ActionBar>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

/** Asks GitHub and GitLab for what is new. */
function useRefresh(workspaceId: string, list: ChangeListName) {
  const queryClient = useQueryClient();
  const [isPending, setPending] = useState(false);

  async function run() {
    setPending(true);
    try {
      const query = hubQuery(
        listChangesRoute,
        { params: { workspaceId }, query: { list, refresh: 'now' } },
        slowMs,
      );
      await queryClient.fetchQuery(query);
    } catch {
      // Reading the list again shows what is wrong.
    }
    await queryClient.invalidateQueries({ queryKey: [listChangesRoute.path] });
    setPending(false);
  }

  return { isPending, run };
}

function Updated({ sources }: Pick<ChangeLists, 'sources'>) {
  const times = sources.flatMap(({ updatedAt }) => updatedAt ?? []).sort();
  const [oldest] = times;
  return oldest && <span className={styles.updated}>Updated {formatAgo(oldest)}</span>;
}

function Problems({
  sources,
  message,
}: Pick<ChangeLists, 'sources'> & { message: string | undefined }) {
  return (
    <div className={styles.problems}>
      {message && <Notice kind="error" title={message} />}
      {sources.map(
        ({ connectionId, label, problem, updatedAt }) =>
          problem && (
            <Notice key={connectionId} kind="warning" title={`${label} could not be read`}>
              {problem}{' '}
              {updatedAt
                ? `The list shows what was there ${formatAgo(updatedAt)}.`
                : 'Its changes are missing here.'}
            </Notice>
          ),
      )}
    </div>
  );
}

interface NothingHereProps {
  list: ChangeListName;
  connected: boolean;
  onlyDrafts: boolean;
  /** Whose changes are the only ones wanted. */
  author: string;
  onShowAll: () => void;
  hidden: number;
}

function NothingHere({ list, connected, onlyDrafts, author, onShowAll, hidden }: NothingHereProps) {
  const { id: workspaceId } = useWorkspacePage('Reviews');
  const params = { workspaceId };
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  if (!connected) {
    return (
      <EmptyState
        title="Connect GitHub or GitLab to see reviews"
        action={
          <ButtonLink
            variant="main"
            link={<Link to="/w/$workspaceId/connections" params={params} />}
          >
            Go to Connections
          </ButtonLink>
        }
      >
        Changes that ask for your review then appear here by themselves.
      </EmptyState>
    );
  }
  if (author) {
    return (
      <EmptyState
        title={`Nothing to show by ${author}`}
        action={<Button onClick={onShowAll}>Show all authors</Button>}
      >
        Other people have changes in this list.
      </EmptyState>
    );
  }
  if (onlyDrafts) return <EmptyState title="Only drafts, which you don't show" />;
  if (projects.data?.projects.length === 0 && list !== 'hidden') {
    return (
      <EmptyState
        title={list === 'mine' ? 'You have no open changes' : 'No projects here yet'}
        action={
          <ButtonLink variant="main" link={<Link to="/w/$workspaceId/projects" params={params} />}>
            Go to Projects
          </ButtonLink>
        }
      >
        {list === 'to_review' && 'Nothing is waiting for your review. '}
        Add your repositories as projects to see everything that is open in them.
      </EmptyState>
    );
  }
  switch (list) {
    case 'to_review':
      return (
        <EmptyState title="Nothing is waiting for your review">
          New requests appear here by themselves.
          {hidden > 0 && ` You have hidden ${hidden === 1 ? '1 change' : `${hidden} changes`}.`}
        </EmptyState>
      );
    case 'mine':
      return <EmptyState title="You have no open changes" />;
    case 'open':
      return (
        <EmptyState
          title="No open changes in your projects"
          action={
            <ButtonLink link={<Link to="/w/$workspaceId/projects" params={params} />}>
              Go to Projects
            </ButtonLink>
          }
        >
          This lists every open change of the repositories you added as projects.
        </EmptyState>
      );
    case 'hidden':
      return (
        <EmptyState title="Nothing is hidden">
          Press Select in another list to hide changes there. Nobody else can see that.
        </EmptyState>
      );
  }
}

interface BatchAiReviewDialogProps {
  workspaceId: string;
  changeIds: string[];
  groups: ChangeLists['groups'];
  onClose: () => void;
  onStarted: (started: number, skipped: number) => void;
}

function BatchAiReviewDialog({
  workspaceId,
  changeIds,
  groups,
  onClose,
  onStarted,
}: BatchAiReviewDialogProps) {
  const params = { workspaceId };
  const machinesQuery = useQuery(hubQuery(listMachinesRoute, { params }));
  const projectsQuery = useQuery(hubQuery(listProjectsRoute, { params }));
  const startBatch = useHubMutation(startBatchAiReviewsRoute, undefined, slowMs);
  const machines = machinesQuery.data?.machines ?? [];
  const projects = projectsQuery.data?.projects ?? [];

  const projectByChange = new Map<string, string | null>();
  for (const group of groups) {
    for (const change of group.changes) projectByChange.set(change.id, group.projectId);
  }

  function readyCountFor(machineId: string | undefined): number {
    if (!machineId) return 0;
    return changeIds.filter((id) => {
      const projectId = projectByChange.get(id);
      const project = projectId ? projects.find((item) => item.id === projectId) : undefined;
      return project !== undefined && machineId in project.checkouts;
    }).length;
  }

  return (
    <StartAiReviewDialog
      workspaceId={workspaceId}
      title={`Start AI review for ${countOf(changeIds.length)}`}
      machines={machines}
      loadingMachines={machinesQuery.isPending}
      machineWarning={(machineId) => {
        const readyCount = readyCountFor(machineId);
        const missingCount = changeIds.length - readyCount;
        if (missingCount <= 0) return undefined;
        return {
          title:
            readyCount === 0
              ? 'None of the selected changes have a checkout on this machine.'
              : `${missingCount === 1 ? '1 selected change has' : `${missingCount} selected changes have`} no checkout on this machine and will be skipped.`,
          body: 'Link repository checkouts on this machine under Machines first.',
          blocks: readyCount === 0,
        };
      }}
      confirmLabel={(machineId) => `Start AI review (${readyCountFor(machineId)})`}
      pending={startBatch.isPending}
      error={startBatch.error?.message}
      onClose={onClose}
      onStart={(choice) =>
        startBatch.mutate(
          { params, body: { changeIds, ...choice } },
          {
            onSuccess: (result) => onStarted(result.started.length, result.skipped.length),
          },
        )
      }
    />
  );
}
