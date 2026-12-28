import {
  addProjectRoute,
  type ChangeListName,
  type ChangeLists,
  hideChangesRoute,
  listChangesRoute,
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
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Eye, EyeOff, RefreshCw, SquareCheck, Undo2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, slowMs, useHubMutation } from '../hub/queries';
import { setting } from '../shared/browser-memory';
import { formatAgo } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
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

const draftSetting = setting('show-draft-changes', ['yes', 'no'], 'yes');

const countOf = (ids: readonly string[]) =>
  ids.length === 1 ? '1 change' : `${ids.length} changes`;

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
  const [showDrafts, setShowDrafts] = useState(draftSetting.read);
  const [selected, setSelected] = useState<ReadonlySet<string>>();
  const lastPressed = useRef<string>(undefined);
  const [moved, setMoved] = useState<{ ids: string[]; to: 'hidden' | 'shown' }>();
  const finish = () => {
    setSelected(undefined);
    lastPressed.current = undefined;
  };
  const hide = useHubMutation(hideChangesRoute);
  const unhide = useHubMutation(unhideChangesRoute);
  const addProject = useHubMutation(addProjectRoute, undefined, slowMs);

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
        const groups =
          showDrafts === 'yes'
            ? all
            : all
                .map((group) => ({
                  ...group,
                  changes: group.changes.filter(({ draft }) => !draft),
                }))
                .filter(({ changes }) => changes.length > 0);
        const changes = allChanges(groups);
        const ids = changes.map(({ id }) => id);
        // A change can leave the list while it is selected.
        const chosen = selected && ids.filter((id) => selected.has(id));
        const drafts = allChanges(all).filter(({ draft }) => draft).length;
        const problem = hide.error ?? unhide.error ?? addProject.error;
        const target = list === 'hidden' ? 'shown' : 'hidden';

        return (
          <>
            {(sources.some((source) => source.problem) || problem) && (
              <Problems sources={sources} message={problem?.message} />
            )}
            {(changes.length > 0 || drafts > 0) && (
              <div className={styles.tools}>
                <div className={styles.controls}>
                  {drafts > 0 && (
                    <Switch
                      label={`Show drafts (${drafts})`}
                      checked={showDrafts === 'yes'}
                      onChange={(event) => {
                        const value = event.target.checked ? 'yes' : 'no';
                        draftSetting.remember(value);
                        setShowDrafts(value);
                      }}
                    />
                  )}
                </div>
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
                        setSelected(new Set());
                      }}
                    >
                      Select
                    </Button>
                  )}
                </div>
              </div>
            )}
            {changes.length === 0 ? (
              <NothingHere
                list={list}
                connected={sources.length > 0}
                onlyDrafts={drafts > 0}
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
            {!chosen && moved && (
              <ActionBar
                label="What was done"
                status={
                  moved.to === 'hidden'
                    ? `${countOf(moved.ids)} hidden, only here`
                    : `${countOf(moved.ids)} brought back`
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

/** Asks GitHub and GitLab now, instead of waiting for the next minute. */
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
  hidden: number;
}

function NothingHere({ list, connected, onlyDrafts, hidden }: NothingHereProps) {
  const { id: workspaceId } = useWorkspacePage('Reviews');
  const params = { workspaceId };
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
  if (onlyDrafts) return <EmptyState title="Only drafts, which you don't show" />;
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
