import { type LibraryItemDetail, sharedItemRoutes, workspaceItemRoutes } from '@eng/contracts';
import { Button, ConfirmDialog, Notice, PageHeader, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { FileEditor } from './file-editor';
import { FilesPanel } from './files-panel';
import { kinds } from './kinds';
import styles from './library.module.css';

export function WorkspaceItemPage() {
  const { itemId } = useParams({ from: '/w/$workspaceId/data/library/$itemId' });
  return <ItemPage key={itemId} itemId={itemId} isShared={false} />;
}

export function SharedItemPage() {
  const { itemId } = useParams({ from: '/w/$workspaceId/data/shared-library/$itemId' });
  return <ItemPage key={itemId} itemId={itemId} isShared />;
}

export type ItemRoutes = typeof workspaceItemRoutes | typeof sharedItemRoutes;

function ItemPage({ itemId, isShared }: { itemId: string; isShared: boolean }) {
  const { id: workspaceId } = useWorkspace();
  const routes = isShared ? sharedItemRoutes : workspaceItemRoutes;
  const query = useQuery(hubQuery(routes.read, { params: { workspaceId, itemId } }));
  const item = query.data;
  const title = item?.name ?? 'Rules and skills';
  useWorkspacePage(title);

  return (
    <>
      <PageHeader
        title={title}
        detail={item && `${kinds[item.kind].name}${isShared ? ', shared' : ''}`}
        back={{
          label: 'Back to rules and skills',
          link: (
            <Link
              to="/w/$workspaceId/library"
              params={{ workspaceId }}
              search={isShared ? { shared: true } : {}}
            />
          ),
        }}
      />
      {item ? (
        <Item item={item} routes={routes} isShared={isShared} />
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
  const { archived } = useWorkspace();
  const [path, setPath] = useState(item.files[0]?.path);
  const file = item.files.find((candidate) => candidate.path === path) ?? item.files[0];
  const hasFiles = item.kind === 'skill';
  return (
    <>
      <div className={hasFiles ? `${styles.editor} ${styles.withFiles}` : styles.editor}>
        {hasFiles && (
          <FilesPanel item={item} routes={routes} current={file?.path} onOpen={setPath} />
        )}
        <div className={styles.wide}>
          {isShared && (
            <Notice kind="info" title="Every workspace that switched this on gets your changes" />
          )}
          {file && <FileEditor key={file.path} item={item} file={file} routes={routes} />}
        </div>
      </div>
      {!archived && <RemovePanel item={item} routes={routes} isShared={isShared} />}
    </>
  );
}

function RemovePanel({ item, routes, isShared }: ItemProps) {
  const { id: workspaceId } = useWorkspace();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const remove = useHubMutation(routes.remove, () =>
    navigate({
      to: '/w/$workspaceId/library',
      params: { workspaceId },
      search: isShared ? { shared: true } : {},
    }),
  );
  const kind = kinds[item.kind].name.toLowerCase();

  return (
    <Panel title="Delete">
      <div className={layout.actions}>
        <Button
          variant="danger"
          icon={Trash2}
          onClick={() => {
            remove.reset();
            setAsking(true);
          }}
        >
          Delete {kind}
        </Button>
      </div>
      <ConfirmDialog
        title={`Delete ${item.name}?`}
        open={asking}
        onOpenChange={setAsking}
        confirm={{ label: `Delete ${kind}`, icon: Trash2, danger: true }}
        pending={remove.isPending}
        problem={remove.error?.message}
        onConfirm={() => remove.mutate({ params: { workspaceId, itemId: item.id } })}
      >
        <p>
          The hub deletes it for good{isShared && ', for every workspace that switched it on'}.
          Machines keep their copy until rules and skills are sent there again.
        </p>
      </ConfirmDialog>
    </Panel>
  );
}
