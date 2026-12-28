import {
  changeReviewRulesRoute,
  type LibraryItem,
  libraryKinds,
  listLibraryRoute,
  reviewRulesName,
  type SharedLibraryItem,
  switchSharedItemRoute,
} from '@eng/contracts';
import {
  Button,
  EmptyState,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  Switch,
  Tabs,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Import, Pencil, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { CopySkillDialog } from './copy-skill-dialog';
import { kinds } from './kinds';
import styles from './library.module.css';
import { NewItemDialog } from './new-item-dialog';

export function LibraryPage() {
  const workspace = useWorkspacePage('Rules and skills');
  const params = { workspaceId: workspace.id };
  const { shared: isShared = false } = useSearch({ from: '/w/$workspaceId/data/library' });
  const navigate = useNavigate();
  const query = useQuery(hubQuery(listLibraryRoute, { params }));
  const [open, setOpen] = useState<'new' | 'copy'>();
  const dialog = { workspace, to: isShared ? 'shared' : 'workspace', onClose: close } as const;

  function close() {
    setOpen(undefined);
  }

  return (
    <>
      <PageHeader title="Rules and skills">
        {!workspace.archived && (
          <div className={layout.actions}>
            <Button icon={Import} onClick={() => setOpen('copy')}>
              Copy from a machine
            </Button>
            <Button variant="main" icon={Plus} onClick={() => setOpen('new')}>
              New
            </Button>
          </div>
        )}
      </PageHeader>
      <Tabs
        label="Libraries"
        value={isShared ? 'shared' : 'workspace'}
        onChange={(tab) =>
          navigate({
            to: '/w/$workspaceId/library',
            params,
            search: tab === 'shared' ? { shared: true } : {},
            replace: true,
          })
        }
        tabs={[
          {
            value: 'workspace',
            label: 'This workspace',
            content: (
              <Loaded query={query} label="Loading rules and skills">
                {({ items, shared }) => (
                  <div className={styles.groups}>
                    {!hasReviewRules([...items, ...shared.filter(({ on }) => on)]) && (
                      <DefaultReviewRules />
                    )}
                    <Groups
                      items={items}
                      empty={
                        <EmptyState title="Nothing here yet">
                          Rules, skills and agent profiles that only {workspace.name} uses.
                        </EmptyState>
                      }
                      row={(item) => (
                        <ListRow
                          key={item.id}
                          title={item.name}
                          opener={
                            <Link
                              to="/w/$workspaceId/library/$itemId"
                              params={{ ...params, itemId: item.id }}
                            />
                          }
                          detail={item.description}
                        />
                      )}
                    />
                  </div>
                )}
              </Loaded>
            ),
          },
          {
            value: 'shared',
            label: 'Shared',
            content: (
              <Loaded query={query} label="Loading the shared library">
                {({ shared }) => (
                  <Groups
                    items={shared}
                    empty={
                      <EmptyState title="Nothing is shared yet">
                        What you add here can be switched on in each workspace.
                      </EmptyState>
                    }
                    row={(item) => <SharedRow key={item.id} item={item} />}
                  />
                )}
              </Loaded>
            ),
          },
        ]}
      />
      {open === 'new' && <NewItemDialog {...dialog} />}
      {open === 'copy' && <CopySkillDialog {...dialog} />}
    </>
  );
}

const hasReviewRules = (items: LibraryItem[]) =>
  items.some(({ kind, name }) => kind === 'rule' && name === reviewRulesName);

/** The hub's own, which become a rule of this workspace once they are changed. */
function DefaultReviewRules() {
  const { id: workspaceId, archived } = useWorkspace();
  const navigate = useNavigate();
  const change = useHubMutation(changeReviewRulesRoute, ({ id }) =>
    navigate({ to: '/w/$workspaceId/library/$itemId', params: { workspaceId, itemId: id } }),
  );
  return (
    <Panel title="AI reviews" flush>
      <List label="AI reviews">
        <ListRow
          title="Default review rules"
          detail="What the AI looks for and how it words findings. Change them for this workspace."
          action={
            !archived && (
              <Button
                icon={Pencil}
                pending={change.isPending}
                onClick={() => change.mutate({ params: { workspaceId } })}
              >
                Change
              </Button>
            )
          }
        >
          {change.error && <Notice kind="error" title={change.error.message} />}
        </ListRow>
      </List>
    </Panel>
  );
}

/** A panel for each kind that has any. */
function Groups<Item extends LibraryItem>({
  items,
  empty,
  row,
}: {
  items: Item[];
  empty: ReactNode;
  row: (item: Item) => ReactNode;
}) {
  if (items.length === 0) return <Panel flush>{empty}</Panel>;
  return (
    <div className={styles.groups}>
      {libraryKinds.map((kind) => {
        const those = items.filter((item) => item.kind === kind);
        if (those.length === 0) return null;
        return (
          <Panel key={kind} title={kinds[kind].plural} flush>
            <List label={kinds[kind].plural}>{those.map(row)}</List>
          </Panel>
        );
      })}
    </div>
  );
}

function SharedRow({ item }: { item: SharedLibraryItem }) {
  const workspace = useWorkspace();
  const change = useHubMutation(switchSharedItemRoute);
  const { id, name, description, on, replaced } = item;
  return (
    <ListRow
      title={name}
      opener={
        <Link
          to="/w/$workspaceId/shared-library/$itemId"
          params={{ workspaceId: workspace.id, itemId: id }}
        />
      }
      detail={description}
      meta={on && replaced && "This workspace's own is used"}
      action={
        <Switch
          label={`Use ${name}`}
          hideLabel
          // Shows the choice at once, and the old state again if it fails.
          checked={change.isPending ? !on : on}
          disabled={workspace.archived || change.isPending}
          onChange={() =>
            change.mutate({ params: { workspaceId: workspace.id }, body: { itemId: id, on: !on } })
          }
        />
      }
    >
      {change.error && <Notice kind="error" title={change.error.message} />}
    </ListRow>
  );
}
