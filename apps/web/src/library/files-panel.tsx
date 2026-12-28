import { itemPathSchema, type LibraryItemDetail } from '@eng/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  IconButton,
  List,
  ListRow,
  Notice,
  Panel,
  TextField,
} from '@eng/ui';
import { FilePlus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspace } from '../shell/workspace';
import type { ItemRoutes } from './item-routes';

interface FilesPanelProps {
  item: LibraryItemDetail;
  routes: ItemRoutes;
  /** The path of the open one. */
  current: string | undefined;
  onOpen: (path: string) => void;
}

/** All files of a skill. */
export function FilesPanel({ item, routes, current, onOpen }: FilesPanelProps) {
  const { archived } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [main] = item.files;

  return (
    <Panel
      title="Files"
      flush
      action={
        !archived && (
          <Button icon={FilePlus} onClick={() => setAdding(true)}>
            Add file
          </Button>
        )
      }
    >
      <List label="Files">
        {item.files.map(({ path, size }) => (
          <ListRow
            key={path}
            title={path}
            opener={<button type="button" onClick={() => onOpen(path)} />}
            current={path === current}
            meta={formatSize(size)}
            action={
              !archived &&
              path !== main?.path && (
                <IconButton
                  label={`Delete ${path}`}
                  icon={Trash2}
                  onClick={() => setRemoving(path)}
                />
              )
            }
          />
        ))}
      </List>
      {adding && (
        <AddFileDialog
          item={item}
          routes={routes}
          onOpen={onOpen}
          onClose={() => setAdding(false)}
        />
      )}
      {removing && (
        <RemoveFileDialog
          item={item}
          routes={routes}
          path={removing}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </Panel>
  );
}

const formId = 'add-file';

interface AddFileDialogProps extends Pick<FilesPanelProps, 'item' | 'routes' | 'onOpen'> {
  onClose: () => void;
}

function AddFileDialog({ item, routes, onOpen, onClose }: AddFileDialogProps) {
  const { id: workspaceId } = useWorkspace();
  const save = useHubMutation(routes.saveFile);
  const isNew = (path: string) => !item.files.some((file) => file.path === path);
  const schema = z.object({ path: itemPathSchema.refine(isNew, 'There already is such a file.') });
  const { errors, onSubmit } = useForm(schema, ({ path }) =>
    save.mutate(
      {
        params: { workspaceId, itemId: item.id },
        body: { path, text: '', basedOn: item.changedAt },
      },
      {
        onSuccess() {
          onOpen(path);
          onClose();
        },
      },
    ),
  );
  return (
    <Dialog
      title={`Add a file to ${item.name}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={save.isPending}>
            Add file
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <TextField
          label="File name"
          name="path"
          placeholder="references/checklist.md"
          error={errors.path}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        {save.error && <Notice kind="error" title={save.error.message} />}
      </form>
    </Dialog>
  );
}

interface RemoveFileDialogProps extends Pick<FilesPanelProps, 'item' | 'routes'> {
  path: string;
  onClose: () => void;
}

function RemoveFileDialog({ item, routes, path, onClose }: RemoveFileDialogProps) {
  const { id: workspaceId } = useWorkspace();
  const remove = useHubMutation(routes.removeFile, onClose);
  return (
    <ConfirmDialog
      title={`Delete ${path}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: 'Delete file', icon: Trash2, danger: true }}
      pending={remove.isPending}
      problem={remove.error?.message}
      onConfirm={() => remove.mutate({ params: { workspaceId, itemId: item.id }, query: { path } })}
    >
      <p>The hub deletes it from {item.name} for good.</p>
    </ConfirmDialog>
  );
}

function formatSize(bytes: number): string {
  return bytes < 1_000 ? `${bytes} B` : `${Math.round(bytes / 1_000)} KB`;
}
