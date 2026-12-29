import { type LibraryItemDetail, sharedItemRoutes, workspaceItemRoutes } from '@eng/contracts';
import { Button, ConfirmDialog, Notice, type Opener, PageHeader, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, type NavigateOptions, useNavigate, useParams } from '@tanstack/react-router';
import { Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { FileEditor } from './file-editor';
import { FilesPanel } from './files-panel';
import { changedMeanwhile } from './go-back-dialog';
import { type ItemRoutes, useItemParams } from './item-routes';
import { kinds } from './kinds';
import styles from './library.module.css';

export function WorkspaceItemPage() {
  const { itemId } = useParams({ from: '/w/$workspaceId/data/library/$itemId' });
  return <LibraryItemPage key={itemId} itemId={itemId} isShared={false} />;
}

export function SharedItemPage() {
  const { itemId } = useParams({ from: '/w/$workspaceId/data/shared-library/$itemId' });
  return <LibraryItemPage key={itemId} itemId={itemId} isShared />;
}

function LibraryItemPage({ itemId, isShared }: { itemId: string; isShared: boolean }) {
  const { id: workspaceId } = useWorkspace();
  const routes = isShared ? sharedItemRoutes : workspaceItemRoutes;
  const search = isShared ? ({ shared: true } as const) : {};
  return (
    <ItemPage
      itemId={itemId}
      routes={routes}
      place={isShared ? ', shared' : ''}
      back={{
        label: 'Back to rules and skills',
        link: <Link to="/w/$workspaceId/library" params={{ workspaceId }} search={search} />,
      }}
      isShared={isShared}
    >
      {(item) => (
        <DeletePanel
          item={item}
          routes={routes}
          then={{ to: '/w/$workspaceId/library', params: { workspaceId }, search }}
        >
          The hub deletes it for good{isShared && ', for every workspace that switched it on'}.
          Machines keep their copy until rules and skills are sent there again.
        </DeletePanel>
      )}
    </ItemPage>
  );
}

interface ItemPageProps {
  itemId: string;
  routes: ItemRoutes;
  /** Goes behind the kind of the item, to say whose it is. */
  place: string;
  back: { label: string; link: Opener };
  isShared?: boolean;
  /** What can be done with the whole item. */
  children: (item: LibraryItemDetail) => ReactNode;
}

export function ItemPage({
  itemId,
  routes,
  place,
  back,
  isShared = false,
  children,
}: ItemPageProps) {
  const { archived } = useWorkspace();
  const query = useQuery(hubQuery(routes.read, { params: useItemParams(itemId) }));
  const item = query.data;
  const title = item?.name ?? 'Rules and skills';
  useWorkspacePage(title);

  return (
    <>
      <PageHeader title={title} detail={item && `${kinds[item.kind].name}${place}`} back={back} />
      {item ? (
        <>
          <Item item={item} routes={routes} isShared={isShared} />
          {!archived && children(item)}
        </>
      ) : (
        <Panel flush>
          <Loaded query={query} label="Loading">
            {() => null}
          </Loaded>
        </Panel>
      )}
    </>
  );
}

interface ItemProps {
  item: LibraryItemDetail;
  routes: ItemRoutes;
  isShared: boolean;
}

function Item({ item, routes, isShared }: ItemProps) {
  const [path, setPath] = useState(item.files[0]?.path);
  const file = item.files.find((candidate) => candidate.path === path) ?? item.files[0];
  const hasFiles = item.kind === 'skill';
  return (
    <div className={hasFiles ? `${styles.editor} ${styles.withFiles}` : styles.editor}>
      {hasFiles && <FilesPanel item={item} routes={routes} current={file?.path} onOpen={setPath} />}
      <div className={styles.wide}>
        {isShared && (
          <Notice kind="info" title="Every workspace that switched this on gets your changes" />
        )}
        {file && <FileEditor key={file.path} item={item} file={file} routes={routes} />}
      </div>
    </div>
  );
}

interface DeletePanelProps {
  item: LibraryItemDetail;
  routes: ItemRoutes;
  /** Where to go once it is deleted. */
  then: NavigateOptions;
  /** What it means. */
  children: ReactNode;
}

export function DeletePanel({ item, routes, then, children }: DeletePanelProps) {
  const params = useItemParams(item.id);
  const navigate = useNavigate();
  /** The `changedAt` of what the user is asked about. */
  const [basedOn, setBasedOn] = useState<string>();
  const changed = basedOn && basedOn !== item.changedAt ? changedMeanwhile : undefined;
  const remove = useHubMutation(routes.remove, () => navigate(then));
  const kind = kinds[item.kind].name.toLowerCase();

  return (
    <Panel title="Delete">
      <div className={layout.actions}>
        <Button
          variant="danger"
          icon={Trash2}
          onClick={() => {
            remove.reset();
            setBasedOn(item.changedAt);
          }}
        >
          Delete {kind}
        </Button>
      </div>
      <ConfirmDialog
        title={`Delete ${item.name}?`}
        open={basedOn !== undefined}
        onOpenChange={() => setBasedOn(undefined)}
        confirm={{ label: `Delete ${kind}`, icon: Trash2, danger: true }}
        pending={remove.isPending}
        changed={changed}
        problem={changed ? undefined : remove.error?.message}
        onConfirm={() => basedOn && remove.mutate({ params, query: { basedOn } })}
      >
        <p>{children}</p>
      </ConfirmDialog>
    </Panel>
  );
}
