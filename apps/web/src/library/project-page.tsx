import {
  type InheritedItem,
  type LibraryKind,
  libraryKinds,
  listProjectLibraryRoute,
  listProjectsRoute,
  type ProjectChange,
  type RouteResponse,
  replaceInProjectRoute,
  sharedItemRoutes,
  switchInProjectRoute,
  workspaceItemRoutes,
} from '@eng/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  List,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  Switch,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Pencil, Plus, Undo2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { GoBackDialog, versionBefore } from './go-back-dialog';
import { defaultRuleWords, kinds } from './kinds';
import styles from './library.module.css';
import { NewItemDialog } from './new-item-dialog';
import { ReadDialog } from './read-dialog';

const from = '/w/$workspaceId/data/projects/$projectId';

/** How a project differs from its workspace in rules, skills and agent profiles. */
export function ProjectPage() {
  const params = useParams({ from });
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  const project = projects.data?.projects.find(({ id }) => id === params.projectId);
  const workspace = useWorkspacePage(project?.repository ?? 'Project');
  const library = useQuery(hubQuery(listProjectLibraryRoute, { params }));
  const [isAdding, setAdding] = useState(false);

  return (
    <>
      <PageHeader
        title={project?.repository ?? 'Project'}
        detail="Rules and skills"
        back={{
          label: 'Back to projects',
          link: <Link to="/w/$workspaceId/projects" params={params} />,
        }}
      >
        {project && !workspace.archived && (
          <Button variant="main" icon={Plus} onClick={() => setAdding(true)}>
            New
          </Button>
        )}
      </PageHeader>
      <Loaded query={library} label="Loading rules and skills">
        {(data) => (
          <div className={styles.groups}>
            <Changes changes={data.changes} />
            <Inherited {...data} />
          </div>
        )}
      </Loaded>
      {isAdding && project && (
        <NewItemDialog workspace={workspace} to={project} onClose={() => setAdding(false)} />
      )}
    </>
  );
}

function Changes({ changes }: { changes: ProjectChange[] }) {
  const { name } = useWorkspace();
  return (
    <Panel title="Changed for this project" flush>
      {changes.length === 0 ? (
        <EmptyState title="Nothing is changed">
          It follows {name} in everything below, also when that changes later.
        </EmptyState>
      ) : (
        <List label="Changed for this project">
          <ByKind items={changes} row={(item) => <ChangeRow key={item.id} item={item} />} />
        </List>
      )}
    </Panel>
  );
}

const lostNote = 'The workspace no longer has it.';

/** Whether the workspace deleted what this was a change of. */
const isLost = ({ change, insteadOf }: ProjectChange) =>
  change === 'off' ? insteadOf !== 'workspace' : change === 'replaced' && !insteadOf;

function ChangeRow({ item }: { item: ProjectChange }) {
  const params = useParams({ from });
  const { archived } = useWorkspace();
  const [isGoingBack, setGoingBack] = useState(false);
  const { id, name, description, change, insteadOf } = item;
  if (change === 'off') return <OffRow item={item} />;
  const before = versionBefore(item);
  return (
    <ListRow
      title={name}
      opener={
        <Link
          to="/w/$workspaceId/projects/$projectId/library/$itemId"
          params={{ ...params, itemId: id }}
        />
      }
      detail={isLost(item) ? lostNote : description}
      meta={insteadOf ? `Instead of ${before}` : 'Only here'}
      action={
        insteadOf &&
        !archived && (
          <Button
            icon={Undo2}
            aria-label={`Go back to ${before} ${name}`}
            onClick={() => setGoingBack(true)}
          >
            Go back
          </Button>
        )
      }
    >
      {isGoingBack && <GoBackDialog item={item} onClose={() => setGoingBack(false)} />}
    </ListRow>
  );
}

function OffRow({ item }: { item: ProjectChange }) {
  const { kind, name, description } = item;
  const { archived } = useWorkspace();
  const { isPending, error, turn } = useTurn(kind, name);
  return (
    <ListRow
      title={name}
      detail={isLost(item) ? lostNote : description}
      meta="Switched off"
      action={
        isLost(item) ? (
          !archived && (
            <Button aria-label={`Forget ${name}`} pending={isPending} onClick={() => turn(true)}>
              Forget
            </Button>
          )
        ) : (
          <Switch
            label={`Use ${name}`}
            hideLabel
            checked={isPending}
            disabled={archived || isPending}
            onChange={() => turn(true)}
          />
        )
      }
    >
      {error && <Notice kind="error" title={error.message} />}
    </ListRow>
  );
}

function useTurn(kind: LibraryKind, name: string) {
  const params = useParams({ from });
  const { mutate, isPending, error } = useHubMutation(switchInProjectRoute);
  return {
    isPending,
    error,
    turn: (on: boolean) => mutate({ params, body: { kind, name, on } }),
  };
}

type ProjectLibrary = RouteResponse<typeof listProjectLibraryRoute>;

/** What the project takes as it is. Opening something shows it, and lets the project change it. */
function Inherited({ inherited, defaults }: Pick<ProjectLibrary, 'inherited' | 'defaults'>) {
  const { read } = useSearch({ from });
  const [kind, name] = read?.split('/') ?? [];
  const item = inherited.find((each) => each.kind === kind && each.name === name);
  const rule = kind === 'default' ? defaults.find((each) => each.name === name) : undefined;
  return (
    <Panel title="From the workspace" flush>
      <List label="From the workspace">
        <ByKind
          items={inherited}
          before={{
            rule: defaults.map((each) => (
              <ListRow
                key={`default/${each.name}`}
                title={defaultRuleWords[each.name].title}
                opener={<ReadLink read={`default/${each.name}`} />}
                detail={defaultRuleWords[each.name].use}
              />
            )),
          }}
          row={(each) => <InheritedRow key={each.id} item={each} />}
        />
      </List>
      {item && <InheritedDialog item={item} />}
      {rule && (
        <ReplaceDialog
          kind="rule"
          name={rule.name}
          title={defaultRuleWords[rule.name].title}
          text={rule.text}
        />
      )}
    </Panel>
  );
}

function ReadLink({ read, children }: { read: string; children?: ReactNode }) {
  const params = useParams({ from });
  return (
    <Link to="/w/$workspaceId/projects/$projectId" params={params} search={{ read }}>
      {children}
    </Link>
  );
}

function InheritedRow({ item: { kind, name, description, shared } }: { item: InheritedItem }) {
  const { archived } = useWorkspace();
  const { isPending, error, turn } = useTurn(kind, name);
  return (
    <ListRow
      title={name}
      opener={<ReadLink read={`${kind}/${name}`} />}
      detail={description}
      meta={shared && 'Shared'}
      action={
        <Switch
          label={`Use ${name}`}
          hideLabel
          // Shows the choice at once, and the old state again if it fails.
          checked={!isPending}
          disabled={archived || isPending}
          onChange={() => turn(false)}
        />
      }
    >
      {error && <Notice kind="error" title={error.message} />}
    </ListRow>
  );
}

/** Reads its text first, which the list doesn't have. */
function InheritedDialog({ item: { id, kind, name, shared } }: { item: InheritedItem }) {
  const { workspaceId } = useParams({ from });
  const routes = shared ? sharedItemRoutes : workspaceItemRoutes;
  const query = useQuery(hubQuery(routes.read, { params: { workspaceId, itemId: id } }));
  const close = useCloseDialog();
  if (!query.data) {
    return (
      <Dialog title={name} open onOpenChange={close}>
        <Loaded query={query} label={`Loading ${name}`}>
          {() => null}
        </Loaded>
      </Dialog>
    );
  }
  const { files, description } = query.data;
  // The settings at the top are for the tools. Some have nothing else yet.
  const text = files[0]?.text?.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '').trim();
  return (
    <ReplaceDialog
      kind={kind}
      name={name}
      title={name}
      text={text || description}
      hasMoreFiles={files.length > 1}
    />
  );
}

interface ReplaceDialogProps {
  kind: LibraryKind;
  name: string;
  title: string;
  text: string;
  hasMoreFiles?: boolean;
}

function ReplaceDialog({ kind, name, title, text, hasMoreFiles }: ReplaceDialogProps) {
  const params = useParams({ from });
  const { archived } = useWorkspace();
  const navigate = useNavigate();
  const close = useCloseDialog();
  const replace = useHubMutation(replaceInProjectRoute, ({ id }) =>
    navigate({
      to: '/w/$workspaceId/projects/$projectId/library/$itemId',
      params: { ...params, itemId: id },
    }),
  );
  return (
    <ReadDialog
      title={title}
      description={`Changing it makes a copy${hasMoreFiles ? ', with its other files,' : ''} that only this project uses.`}
      text={text}
      problem={replace.error?.message}
      onClose={close}
      action={
        !archived && (
          <Button
            icon={Pencil}
            pending={replace.isPending}
            onClick={() => replace.mutate({ params, body: { kind, name } })}
          >
            Change for this project
          </Button>
        )
      }
    />
  );
}

function useCloseDialog() {
  const params = useParams({ from });
  const navigate = useNavigate();
  return () =>
    navigate({ to: '/w/$workspaceId/projects/$projectId', params, search: {}, replace: true });
}

interface ByKindProps<Item> {
  items: Item[];
  /** Rows that come first in their kind. */
  before?: Partial<Record<LibraryKind, ReactNode[]>>;
  row: (item: Item) => ReactNode;
}

function ByKind<Item extends { kind: LibraryKind }>({
  items,
  before = {},
  row,
}: ByKindProps<Item>) {
  return libraryKinds.map((kind) => {
    const rows = [...(before[kind] ?? []), ...items.filter((item) => item.kind === kind).map(row)];
    return (
      rows.length > 0 && (
        <ListGroup key={kind} title={kinds[kind].plural} count={rows.length}>
          {rows}
        </ListGroup>
      )
    );
  });
}
